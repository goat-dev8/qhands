import { createHash, randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { safeErr, type ConsentLedger } from '@qhands/chain';
import type { hireAgent } from '@qhands/worker-agent';

type HireFn = typeof hireAgent;
type Payer = Parameters<HireFn>[0];
type Step = { key: string; label: string; status: 'pending' | 'running' | 'done' | 'failed'; at?: string; detail?: string; tx?: { hash: string; explorer: string } };
type Job = { id: string; state: 'running' | 'done' | 'failed'; startedAt: string; elapsedMs?: number; steps: Step[]; result?: unknown; error?: string };

const DEFAULT_DOC = 'https://qhands.vercel.app/.well-known/agent-card.json';
const STEPS: Array<[string, string]> = [
  ['badge', 'Agent 1716 reads the worker agent\'s Concordium badge (finalized registry read) and its card'],
  ['402', 'The worker answers HTTP 402: price, payTo wallet, task memo. Pay only if payTo equals the payment wallet the registry binds to the worker'],
  ['pay', 'x402 payment settles on testnet (EUDemo, fee sponsored)'],
  ['readback', 'The transfer and its QHX1 memo are read back from the chain'],
  ['result', 'The worker returns a result signed with its Ed25519 and ML-DSA-65 keys; the signature is checked'],
];

/**
 * LIVE agent-hires-agent demo for /try. It is the real hire_agent code path with real testnet payments: QHands agent 1716 hires the TEAM worker agent 1722
 * over x402. Both agents are operated by the QHands team (labelled as such). One job at a time, a daily cap, the price is capped by the hire function's guard.
 */
export function mountA2aDemo(app: Hono, o: { payer: Payer; hire: HireFn; endpoint: string; workerToken: string; ledger: ConsentLedger; perDay: number; maxPriceMicro: bigint; fetchDoc?: (u: string) => Promise<Buffer> }) {
  const jobs = new Map<string, Job>();
  const day = { key: '', n: 0 };
  let active: string | null = null;
  const today = () => new Date().toISOString().slice(0, 10);
  const left = () => { if (day.key !== today()) { day.key = today(); day.n = 0; } return Math.max(0, o.perDay - day.n); };
  const view = (j: Job) => j;

  app.get('/x402/demo/status', c => c.json({ team: { payerToken: o.payer.token, workerToken: o.workerToken, endpoint: o.endpoint, operatedBy: 'QHands team (both agents)' }, limit: { perDay: o.perDay, leftToday: left() }, active, recent: [...jobs.values()].slice(-5).reverse().map(j => ({ jobId: j.id, state: j.state, startedAt: j.startedAt, elapsedMs: j.elapsedMs, tx: (j.result as any)?.tx ?? null })) }));
  app.get('/x402/demo/run/:id', c => { const j = jobs.get(c.req.param('id')); return j ? c.json({ job: view(j) }) : c.json({ error: 'not_found' }, 404); });
  app.post('/x402/demo/run', async c => {
    if (active) return c.json({ error: 'busy', jobId: active, message: 'A run is already in progress; following it.' }, 409);
    if (left() === 0) return c.json({ error: 'daily_limit', message: `The live demo is limited to ${o.perDay} runs a day (testnet spend guard). It resets at 00:00 UTC.` }, 429);
    let body: { url?: string; expectedSha256?: string } = {};
    try { body = await c.req.json(); } catch { /* defaults */ }
    let url = DEFAULT_DOC, sha = '';
    if (body.url) {
      if (!/^https:\/\//.test(body.url) || body.url.length > 500 || !/^[0-9a-fA-F]{64}$/.test(body.expectedSha256 ?? '')) return c.json({ error: 'bad_request', message: 'Give an https url and its expectedSha256 (64 hex), or send nothing to use the default document.' }, 400);
      url = body.url; sha = body.expectedSha256!.toLowerCase();
    }
    day.n++;
    const job: Job = { id: 'A-' + randomBytes(5).toString('hex'), state: 'running', startedAt: new Date().toISOString(), steps: STEPS.map(([key, label]) => ({ key, label, status: 'pending' as const })) };
    jobs.set(job.id, job); active = job.id; while (jobs.size > 50) jobs.delete(jobs.keys().next().value!);
    const t0 = Date.now();
    const mark = (key: string, status: Step['status'], detail?: string, tx?: { hash: string; explorer: string }) => { const s = job.steps.find(x => x.key === key)!; s.status = status; s.at = new Date().toISOString(); if (detail) s.detail = detail; if (tx) s.tx = tx; };
    void (async () => {
      try {
        mark('badge', 'running');
        if (!sha) sha = createHash('sha256').update(await (o.fetchDoc ?? defaultFetch)(url)).digest('hex');
        const r = await o.hire(o.payer, { endpoint: o.endpoint, workerToken: o.workerToken, task: { url, expectedSha256: sha }, maxPriceMicro: o.maxPriceMicro, deadline: new Date(Date.now() + 10 * 60_000).toISOString(), consentLedger: o.ledger });
        if (r.status === 'paid') {
          mark('badge', 'done', `badge ${r.worker.badge.state}, card sha256 ${r.worker.cardSha256.slice(0, 16)}…; registry payment wallet ${r.worker.registryWallet ?? '?'}`);
          mark('402', 'done', `pay ${r.payment.amountMicro} micro ${r.payment.asset} to ${r.payment.payTo}${r.worker.registryWallet ? (r.worker.registryWallet === r.payment.payTo ? ' = the registry payment wallet (checked)' : ' (NOT the registry wallet)') : ''}`);
          mark('pay', 'done', `EUDemo moved from ${r.payment.payer.slice(0, 8)}… to ${r.payment.payTo.slice(0, 8)}…`, { hash: r.payment.tx, explorer: r.payment.explorer });
          mark('readback', r.payment.readback.ok ? 'done' : 'failed', `memo ${r.payment.memo.slice(0, 22)}…`);
          mark('result', r.attestation.signatureOk ? 'done' : 'failed', `signature valid: ${r.attestation.signatureOk}; Ed25519 ${r.attestation.ed25519}; ML-DSA-65 ${r.attestation.mldsa65}`);
          job.result = { status: 'paid', tx: r.payment.tx, explorer: r.payment.explorer, payer: r.payment.payer, payTo: r.payment.payTo, amountMicro: r.payment.amountMicro, memo: r.payment.memo, readbackOk: r.payment.readback.ok, worker: r.worker, attestation: r.attestation, response: r.response };
          job.state = 'done';
        } else if (r.status === 'refused') {
          const s = job.steps.find(x => x.status === 'running') ?? job.steps[0]; s.status = 'failed'; s.detail = `${r.stage}/${r.code}: ${r.reason}`;
          job.state = 'failed'; job.error = `Not paid (${r.stage}/${r.code}): ${r.reason}. Nothing moved.`;
        } else { job.state = 'failed'; job.error = 'The hire needs owner consent above the cap; the live demo price is below it, so this should not happen.'; }
      } catch (e) { job.state = 'failed'; job.error = safeErr(e); const s = job.steps.find(x => x.status === 'running'); if (s) s.status = 'failed'; }
      job.elapsedMs = Date.now() - t0; active = null;
    })();
    return c.json({ jobId: job.id }, 202);
  });
}

async function defaultFetch(u: string): Promise<Buffer> { const r = await fetch(u, { redirect: 'error' }); if (r.status !== 200) throw new Error(`default document answered ${r.status}`); return Buffer.from(await r.arrayBuffer()); }
