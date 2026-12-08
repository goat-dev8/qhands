import type { Hono } from 'hono';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { formatEUDemo, safeErr, EXPLORER_TX, DEMO_VAA, tokenFromAddress } from '@qhands/chain';
import { HandsError } from '../errors.js';
import type { Hands } from '../service.js';
import type { DemoService } from './demo.js';
import { mountPhoneRoutes } from './phone.js';
import { mountBusinessProof } from './business-proof.js';
import { ATTACK_CASES, runAttack, type AttackChainPort, type Mechanism } from './attack.js';
import type { EvidenceStore } from './evidence.js';

export interface DemoRouteDeps {
  demo?: DemoService; attackChain?: AttackChainPort; evidence: EvidenceStore;
  /** Read-only node reads. Absent on the in-memory fake chain used by unit tests. */
  accountState?: (address: string) => Promise<{ exists: boolean; ccdMicro: bigint; eudemoMicro: bigint; allowListed: boolean }>;
}

const fail = (e: unknown): never => {
  if (e instanceof HandsError || e instanceof z.ZodError) throw e;
  const x = e as { code?: string; http?: number; message?: string; jobId?: string };
  throw new HandsError(x.code ?? 'error', x.http ?? 500, x.http ? (x.message ?? 'error') : safeErr(e), x.jobId ? { jobId: x.jobId } : {});
};

/** Demo (no wallet) and read-only endpoints used by the web app. None of the read-only ones spends anything. */
export function mountDemoRoutes(app: Hono, h: Hands, d: DemoRouteDeps) {
  let businessProofOf: (token: string) => unknown = () => null;
  /** The worker level from LIVE contract state when a policy contract is wired: V1 = a record whose VAA is a real audit anchor; DEV_DEMO = the labelled team value. */
  const workerLevel = async (a: string): Promise<{ ok: boolean; level: string; label: string; reason?: string; record?: { vaaTx: string; expiresMs: number; residence: string; vaaExplorer: string } ; source: string }> => {
    if (h.policy) {
      const w = await h.policy.viewWorker(a);
      if (w.ok) {
        const rec = { vaaTx: w.value.vaaTx, expiresMs: w.value.expiresMs, residence: w.value.residence, vaaExplorer: EXPLORER_TX(w.value.vaaTx) };
        const until = new Date(w.value.expiresMs).toISOString().slice(0, 10);
        const live = w.value.expiresMs > h.now().getTime();
        if (w.value.vaaTx === DEMO_VAA) return { ok: live, level: 'DEV_DEMO', label: `TEAM DEMO worker record until ${until} (labelled demo value, not a verified identity)`, reason: live ? undefined : 'record expired', record: rec, source: 'LIVE read of view_worker on qhands_policy' };
        return { ok: live, level: live ? 'V1' : 'V1_EXPIRED', label: `V1 record until ${until}, residence ${w.value.residence}`, reason: live ? undefined : 'record expired: verify again', record: rec, source: 'LIVE read of view_worker on qhands_policy' };
      }
      if (w.reject !== 'WorkerNotFound') { const dev = await h.workers.verify(a); return { ...dev, source: 'policy contract unreadable right now; TEAM DEMO account list shown' }; }
    }
    const dev = await h.workers.verify(a);
    return { ...dev, source: h.policy ? 'no record on qhands_policy yet; TEAM DEMO account (gets a labelled demo record at its first accept)' : 'TEAM DEMO account list (no policy contract wired)' };
  };

  // ---------------- read-only
  app.get('/tasks', c => {
    const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') ?? 20)));
    const tasks = h.book.listTasks().reverse().slice(0, limit).map(t => h.view(t));
    return c.json({ tasks });
  });
  app.get('/tasks/:id/escrow', async c => {
    const t = h.taskRow(c.req.param('id'));
    if (!t.escrowAccount) return c.json({ account: null, note: 'The escrow is created when a worker accepts.' });
    if (!d.accountState) throw new HandsError('no_node', 501, 'This API instance has no node reader wired.');
    const s = await d.accountState(t.escrowAccount);
    return c.json({ account: t.escrowAccount, exists: s.exists, ccd: (Number(s.ccdMicro) / 1e6).toFixed(6), eudemo: formatEUDemo(s.eudemoMicro), eudemoMicro: s.eudemoMicro.toString(), wageMicro: t.wageMicro, source: 'LIVE read from a testnet node', readAt: new Date().toISOString(), note: 'The testnet faucet credits 100 EUDemo when an account is allow-listed, so the escrow balance is wage + 100 (a testnet artifact).' });
  });
  app.get('/agents/:token', c => {
    const raw = c.req.param('token');
    // the decimal registry token id, or the badge address (base58) that Concordium shows for it
    const token = /^\d{1,18}$/.test(raw) ? raw : tokenFromAddress(raw);
    if (!token) throw new HandsError('bad_request', 400, 'Use the decimal registry token id (for example 1716) or the badge address of a token in the registry <12802,0>.');
    const tasks = h.book.listTasks({ agentToken: token }).reverse().map(t => ({ ...h.view(t), ...(t.status === 'posted' && Date.parse(t.deadline) <= Date.now() ? { displayStatus: 'expired, never accepted (not open any more)' } : {}) }));
    return c.json({ agentToken: token, ownerProof: ownerProofView(ownerProofRow(token)), businessProof: businessProofOf(token), tasks, note: 'Public view of this agent\'s task records. No counts or ratings are shown: QHands shows identity facts, not reputation. The sealed photos are readable only with the owner key file.' });
  });
  app.get('/worker/:account', async c => {
    const a = c.req.param('account');
    if (a.length !== 50) throw new HandsError('bad_request', 400, 'A Concordium account address has 50 characters.');
    const v = await workerLevel(a);
    let bal: { exists: boolean; ccd: string; eudemo: string; allowListed: boolean } | null = null;
    if (d.accountState) { const s = await d.accountState(a); bal = { exists: s.exists, ccd: (Number(s.ccdMicro) / 1e6).toFixed(6), eudemo: formatEUDemo(s.eudemoMicro), allowListed: s.allowListed }; }
    const tasks = h.book.listTasks().filter(t => t.workerAccount === a).reverse().map(t => ({ ...h.view(t), receipt: t.receiptJson ? JSON.parse(t.receiptJson) : null }));
    return c.json({ account: a, verification: { level: v.level, ok: v.ok, label: v.label, reason: v.reason ?? null, record: v.record ?? null, source: v.source }, balance: bal, balanceSource: bal ? 'LIVE read from a testnet node' : null, tasks });
  });
  // ---------------- worker identity: Concordium Verify & Access V1 (18+, country of residence; nothing else revealed)
  // Every request spends testnet CCD from the policy verifier account (VRA anchor), so it is rate limited: 3 per account and 30 in total per UTC day.
  const V1_PER_ACCOUNT = Number(process.env.QHANDS_V1_PER_ACCOUNT_DAY ?? 3), V1_GLOBAL = Number(process.env.QHANDS_V1_GLOBAL_DAY ?? 30);
  h.book.db.exec('CREATE TABLE IF NOT EXISTS v1_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, account TEXT NOT NULL, at TEXT NOT NULL)');
  const v1Day = () => h.now().toISOString().slice(0, 10);
  const v1Count = (account?: string) => (account
    ? h.book.db.prepare('SELECT COUNT(*) AS n FROM v1_requests WHERE day = ? AND account = ?').get(v1Day(), account)
    : h.book.db.prepare('SELECT COUNT(*) AS n FROM v1_requests WHERE day = ?').get(v1Day())) as { n: number };
  const v1Port = () => {
    if (!h.verifier.createV1Request || !h.verifier.recordFromPresentation) throw new HandsError('v1_unavailable', 501, 'This API instance has no Verify & Access V1 verifier wired.');
    return h.verifier as Required<Pick<typeof h.verifier, 'createV1Request' | 'recordFromPresentation'>>;
  };
  const refusal = (e: unknown): never => {
    const x = e as { name?: string; code?: string; message?: string };
    if (x?.name === 'VerifierRefusal') {
      const http = x.code === 'request_replayed' ? 409 : x.code === 'request_expired' ? 410 : x.code === 'v1_unavailable' ? 501 : 403;
      throw new HandsError(x.code ?? 'refused', http, x.message ?? 'refused', { refused: true, chainTxSent: false });
    }
    return fail(e);
  };
  const tx = (hash: string) => ({ hash, explorer: EXPLORER_TX(hash) });
  /** QHT1: a verification request bound to one task (the hire must be on qhands_policy; the account must be the task's worker or the task still open). */
  const taskBinding = (id: string, account: string) => {
    const t = h.taskRow(id);
    if (!t.policyTaskId) throw new HandsError('bad_request', 400, 'This task is not on the policy contract yet, so a task-bound verification cannot name it.');
    if (t.workerAccount && t.workerAccount !== account) throw new HandsError('not_worker', 403, 'Only the worker of this task can make its task-bound verification.');
    return { id: t.id, policyTaskId: String(t.policyTaskId) };
  };
  app.post('/worker/verification/request', async c => {
    const b = z.object({ account: z.string().length(50), taskId: z.string().max(40).optional() }).parse(await c.req.json().catch(() => ({})));
    const v = v1Port();
    const bound = b.taskId ? taskBinding(b.taskId, b.account) : null;
    if (v1Count(b.account).n >= V1_PER_ACCOUNT) throw new HandsError('rate_limited', 429, `This account already asked for ${V1_PER_ACCOUNT} verification requests today (UTC). Try again tomorrow.`);
    if (v1Count().n >= V1_GLOBAL) throw new HandsError('rate_limited', 429, `The daily limit of ${V1_GLOBAL} verification requests is used up (resets 00:00 UTC).`);
    h.book.db.prepare('INSERT INTO v1_requests (day, account, at) VALUES (?,?,?)').run(v1Day(), b.account, h.now().toISOString());
    try {
      const r = await v.createV1Request({ workerAccount: b.account, ...(bound ? { taskId: bound.policyTaskId } : {}) });
      if (bound) h.logEvent(bound.id, 'identity_request', { account: b.account, policyTaskId: bound.policyTaskId, vraTx: r.vraTx, tag: `QHT1:${bound.policyTaskId}` });
      return c.json({ status: 'ready', request: r.requestJson, requestMac: r.requestMac, expiresAtMs: r.expiresAtMs, vraTx: tx(r.vraTx), ...(bound ? { boundTo: { task: bound.id, policyTaskId: bound.policyTaskId, tag: `QHT1:${bound.policyTaskId}` } } : {}), asks: '18 or older, and your country of residence (revealed). Nothing else.' });
    } catch (e) { return refusal(e); }
  });
  app.post('/worker/verification/present', async c => {
    const b = z.object({ account: z.string().length(50), request: z.unknown(), requestMac: z.string().max(200), presentation: z.unknown(), taskId: z.string().max(40).optional() }).parse(await c.req.json().catch(() => ({})));
    const v = v1Port();
    const bound = b.taskId ? taskBinding(b.taskId, b.account) : null;
    try {
      const r = await v.recordFromPresentation({ workerAccount: b.account, requestJson: b.request, requestMac: b.requestMac, presentationJson: b.presentation, ...(bound ? { taskId: bound.policyTaskId } : {}) });
      if (bound) h.logEvent(bound.id, 'identity_for_task', { account: b.account, policyTaskId: bound.policyTaskId, tag: `QHT1:${bound.policyTaskId}`, vraTx: r.vraTx, vaaTx: r.vaaTx, recordTx: r.recordTx, residence: r.residence });
      return c.json({ ...(bound ? { boundTo: { task: bound.id, policyTaskId: bound.policyTaskId, tag: `QHT1:${bound.policyTaskId}` } } : {}), status: 'recorded', mode: r.mode, residence: r.residence, expiresMs: r.expiresMs, recordTx: tx(r.recordTx), vraTx: tx(r.vraTx), vaaTx: tx(r.vaaTx) });
    } catch (e) { return refusal(e); }
  });


  // ---------------- agent owner identity proof: the owner account of an agent proves, with a Verify & Access presentation from its wallet, that a verified adult controls it
  // Same request limits as worker verification (3 per account per UTC day). No worker record is written; the audit anchor (VAA) is bound to the agent token by a second anchor.
  h.book.db.exec('CREATE TABLE IF NOT EXISTS owner_proofs (token TEXT NOT NULL, owner TEXT NOT NULL, vra_tx TEXT NOT NULL, vaa_tx TEXT NOT NULL, expires_ms INTEGER NOT NULL, binding_hash TEXT NOT NULL, bind_tx TEXT, at TEXT NOT NULL, PRIMARY KEY (token, owner))');
  const tokOf = (raw: string) => { const t = /^\d{1,18}$/.test(raw) ? raw : tokenFromAddress(raw); if (!t) throw new HandsError('bad_request', 400, 'Use the decimal registry token id or the badge address.'); return t; };
  const ownerOf = async (token: string) => { const b = await h.registry.checkBadge(token); const o = b.agent?.ownerAccount; if (!o) throw new HandsError('unknown_agent', 404, `Token ${token} is not registered in the agent registry.`); return o; };
  const ownerProofRow = (token: string) => h.book.db.prepare('SELECT * FROM owner_proofs WHERE token = ? ORDER BY at DESC LIMIT 1').get(token) as { token: string; owner: string; vra_tx: string; vaa_tx: string; expires_ms: number; binding_hash: string; bind_tx: string | null; at: string } | undefined;
  const ownerProofView = (r: ReturnType<typeof ownerProofRow>) => (r ? { token: r.token, owner: r.owner, vraTx: tx(r.vra_tx), vaaTx: tx(r.vaa_tx), bindingTx: r.bind_tx ? tx(r.bind_tx) : null, bindingHash: r.binding_hash, validUntil: new Date(r.expires_ms).toISOString(), expired: r.expires_ms <= h.now().getTime(), at: r.at, what: 'A Concordium Verify & Access V1 presentation from the owner account of this agent was checked server-side and anchored (request VRA, audit VAA). It proves a verified adult controls the owner account; it does not reveal who. The binding anchor ties that audit to this agent token.' } : null);
  app.get('/agents/:token/owner-proof', async c => { const raw = c.req.param('token'); const token = /^\d{1,18}$/.test(raw) ? raw : tokenFromAddress(raw); if (!token) throw new HandsError('bad_request', 400, 'Use the decimal registry token id or the badge address.'); return c.json({ token, registryOwner: await ownerOf(token).catch(() => null), perAccountPerDay: V1_PER_ACCOUNT, ownerProof: ownerProofView(ownerProofRow(token)), businessProof: businessProofOf(token) }); });
  app.post('/agents/:token/owner-proof/request', async c => {
    const token = tokOf(c.req.param('token'));
    const b = z.object({ account: z.string().length(50) }).parse(await c.req.json().catch(() => ({})));
    const owner = await ownerOf(token);
    if (b.account !== owner) throw new HandsError('not_owner', 403, `Only the registry owner account of token ${token} (${owner.slice(0, 8)}…${owner.slice(-6)}) can prove ownership. Pick that account in the wallet.`);
    const v = v1Port();
    if (v1Count(b.account).n >= V1_PER_ACCOUNT) throw new HandsError('rate_limited', 429, `This account already asked for ${V1_PER_ACCOUNT} verification requests today (UTC). Try again tomorrow.`);
    if (v1Count().n >= V1_GLOBAL) throw new HandsError('rate_limited', 429, `The daily limit of ${V1_GLOBAL} verification requests is used up (resets 00:00 UTC).`);
    h.book.db.prepare('INSERT INTO v1_requests (day, account, at) VALUES (?,?,?)').run(v1Day(), b.account, h.now().toISOString());
    try { const r = await v.createV1Request({ workerAccount: b.account }); return c.json({ status: 'ready', request: r.requestJson, requestMac: r.requestMac, expiresAtMs: r.expiresAtMs, vraTx: tx(r.vraTx), asks: '18 or older, and your country of residence (revealed). Nothing else.' }); } catch (e) { return refusal(e); }
  });
  app.post('/agents/:token/owner-proof/present', async c => {
    const token = tokOf(c.req.param('token'));
    const b = z.object({ account: z.string().length(50), request: z.unknown(), requestMac: z.string().max(200), presentation: z.unknown() }).parse(await c.req.json().catch(() => ({})));
    const owner = await ownerOf(token);
    if (b.account !== owner) throw new HandsError('not_owner', 403, `Only the registry owner account of token ${token} can prove ownership.`);
    if (!h.verifier.auditPresentation) throw new HandsError('v1_unavailable', 501, 'This verifier cannot audit presentations.');
    let r; try { r = await h.verifier.auditPresentation({ workerAccount: b.account, requestJson: b.request, requestMac: b.requestMac, presentationJson: b.presentation, auditOnly: true }); } catch (e) { return refusal(e); }
    const bindingHash = createHash('sha256').update(`qhands-owner-binding/v1|${token}|${owner}|${r.vaaTx}`).digest('hex');
    let bindTx: string | null = null;
    if (h.chain.anchorRaw) { const a = await h.chain.anchorRaw(Buffer.from('QHO1').toString('hex') + bindingHash, {}); if (!a.tx.ok) throw new HandsError('anchor_failed', 502, 'The identity audit is anchored, but the binding anchor failed: ' + (a.tx.rejectReason ?? a.tx.status)); bindTx = a.tx.hash; }
    h.book.db.prepare('INSERT OR REPLACE INTO owner_proofs (token, owner, vra_tx, vaa_tx, expires_ms, binding_hash, bind_tx, at) VALUES (?,?,?,?,?,?,?,?)').run(token, owner, r.vraTx, r.vaaTx, r.expiresMs, bindingHash, bindTx, h.now().toISOString());
    return c.json({ status: 'recorded', residence: r.residence, ownerProof: ownerProofView(ownerProofRow(token)) });
  });

  // ---------------- business owner proof: the registry owner designates a business account; that account reveals its business identity's legal name (V&A V1)
  const spendV1Request = (account: string) => {
    if (v1Count(account).n >= V1_PER_ACCOUNT) throw new HandsError('rate_limited', 429, `This account already asked for ${V1_PER_ACCOUNT} verification requests today (UTC). Try again tomorrow.`);
    if (v1Count().n >= V1_GLOBAL) throw new HandsError('rate_limited', 429, `The daily limit of ${V1_GLOBAL} verification requests is used up (resets 00:00 UTC).`);
    h.book.db.prepare('INSERT INTO v1_requests (day, account, at) VALUES (?,?,?)').run(v1Day(), account, h.now().toISOString());
  };
  const biz = mountBusinessProof(app, h, { tokOf, ownerOf, spendV1Request, perAccountPerDay: V1_PER_ACCOUNT, refusal });
  businessProofOf = biz.businessProofOf;

  mountPhoneRoutes(app, h, d.demo);

  // ---------------- evidence
  app.get('/evidence/latest', c => c.json({ ...d.evidence.summary(), readmeProven: d.evidence.readmeProven() }));

  // ---------------- attack (dry-runs, never moves funds)
  /** The newest live result of every live check, from whoever ran it (a visitor on /attack or the API), kept with the API state. */
  /** The newest stored live result of every live check, from whoever ran it (a visitor on /attack or the API). Counted per mechanism: network (a transaction the node refuses) and local (API code or a registry read). */
  const liveRuns = () => {
    const live = ATTACK_CASES.filter(x => x.kind === 'live check');
    const ids = new Set(live.map(x => x.id));
    const rows = (h.book.db.prepare('SELECT case_id, pass, moved, verdict, at FROM attack_runs').all() as { case_id: string; pass: number; moved: number; verdict: string; at: string }[]).filter(r => ids.has(r.case_id));
    const ats = rows.map(r => r.at).sort();
    const of = (m: Mechanism) => {
      const cs = new Set(live.filter(x => x.mechanism === m).map(x => x.id)); const rs = rows.filter(r => cs.has(r.case_id));
      return { cases: cs.size, run: rs.length, passed: rs.filter(r => r.pass).length, movedFunds: rs.filter(r => r.moved).length };
    };
    return { liveCases: ids.size, run: rows.length, passed: rows.filter(r => r.pass).length, movedFunds: rows.filter(r => r.moved).length, oldestAt: ats[0] ?? null, newestAt: ats[ats.length - 1] ?? null,
      /** set only when every live check has a stored result; the time is the newest of them (the end of the latest complete set) */
      lastFullRunAt: rows.length === ids.size ? ats[ats.length - 1] : null,
      byMechanism: { network: of('network'), local: of('local') },
      cases: Object.fromEntries(rows.map(r => [r.case_id, { pass: !!r.pass, movedFunds: !!r.moved, verdict: r.verdict, at: r.at }])) };
  };
  const split = () => ({ network: ATTACK_CASES.filter(x => x.mechanism === 'network').length, local: ATTACK_CASES.filter(x => x.mechanism === 'local').length, recorded: ATTACK_CASES.filter(x => x.mechanism === 'recorded').length, liveCases: ATTACK_CASES.filter(x => x.kind === 'live check').length });
  app.get('/demo/attacks', c => c.json({ cases: ATTACK_CASES, split: split(), evidence: d.evidence.summary().file, note: `${split().liveCases} live checks are dry runs and move no funds: ${split().network} network checks offer a signed transaction to the Concordium node, which refuses it before broadcast; ${split().local} local checks run API code or read the registry and build no transaction. ${split().recorded} recorded transactions are linked from an earlier run, not re-run.`, liveRuns: liveRuns() }));
  app.get('/demo/attacks/live', c => c.json(liveRuns()));
  app.post('/demo/attack/:case', async c => {
    const r = await runAttack(c.req.param('case'), { hands: h, chain: d.attackChain, evidence: d.evidence });
    // only a real answer is stored: a node that did not answer, or an error of ours, is not a refusal and not a pass
    if (r.kind === 'live check' && !['unavailable', 'error', 'local_error', 'node_unavailable'].includes(r.verdict)) h.book.db.prepare('INSERT OR REPLACE INTO attack_runs (case_id, pass, moved, verdict, at) VALUES (?,?,?,?,?)').run(r.case, r.pass ? 1 : 0, r.movedFunds ? 1 : 0, r.verdict, r.at);
    return c.json(r);
  });

  // ---------------- run
  const need = () => { if (!d.demo) throw new HandsError('demo_off', 501, 'The no-wallet demo is not enabled on this API instance.'); return d.demo; };
  app.get('/demo/status', c => c.json(need().status()));
  app.post('/demo/run', c => { try { const { job } = need().start(); return c.json({ jobId: job.id, job }, 202); } catch (e) { return fail(e); } });
  app.get('/demo/run/:id', c => { const j = need().getJob(c.req.param('id')); if (!j) throw new HandsError('job_not_found', 404, 'No such demo run (runs are kept until the API restarts; finished runs are listed under /demo/status).'); return c.json({ job: j }); });
  app.post('/demo/task', async c => {
    const b = z.object({ lat: z.number(), lon: z.number() }).parse(await c.req.json().catch(() => ({})));
    try { return c.json(await need().postWorkerTask(b.lat, b.lon), 201); } catch (e) { return fail(e); }
  });
}
