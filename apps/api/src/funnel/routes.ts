import type { Hono } from 'hono';
import { z } from 'zod';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, EXPLORER_TX, safeErr, policyCall, policyParams, withPolicyInstance, viewWorker, DEMO_VAA, tokenAddress, tokenFromAddress } from '@qhands/chain';
import { HandsError } from '../errors.js';
import type { Hands } from '../service.js';
import { verdictFor, realGatherDeps, type GatherDeps } from './gather.js';
import { buildVerdict, officialBadgeUrl, NETWORK_CONTRACTS, type OfficialBadgeAnswer, type Verdict } from './verdict.js';
import { RateLimiter, clientOf } from './ratelimit.js';
import { ATTACK_CASES } from '../demo/attack.js';
import { buildAudit, type AuditReport } from './ledger.js';
import { decisionOverdue, type OverdueRow } from './watcher.js';

export interface FunnelDeps {
  gather?: GatherDeps; evidenceDir?: string; audit?: () => Promise<AuditReport>;
  /** official check-badge answer for a mainnet query (injected in tests) */
  officialMainnet?: (addr: string) => Promise<OfficialBadgeAnswer>;
  now?: () => number;
}

/** The /audit ledger is cached for 20 minutes; an older copy is still served at once (marked stale) while a fresh one is read in the background. */
export const AUDIT_FRESH_MS = 20 * 60_000;
export const AUDIT_STALE_MAX_MS = 24 * 3600_000;

const mainnetCache = new Map<string, { at: number; a: OfficialBadgeAnswer }>();
async function fetchOfficialMainnet(addr: string): Promise<OfficialBadgeAnswer> {
  const c = mainnetCache.get(addr); if (c && Date.now() - c.at < 60_000) return c.a;
  try {
    const r = await fetch(officialBadgeUrl(addr, 'mainnet'), { signal: AbortSignal.timeout(12_000), headers: { accept: 'application/json' } });
    let json: any; try { json = await r.json(); } catch { json = undefined; }
    const a: OfficialBadgeAnswer = { status: r.status, json };
    if (r.status === 200 || r.status === 404) mainnetCache.set(addr, { at: Date.now(), a });
    return a;
  } catch (e) { return { error: safeErr(e) }; }
}

/**
 * Mainnet verdict (read-only): the official check-badge endpoint is asked with network=mainnet against the mainnet registry <10082,0> (badges CIS-8 <10081,0>).
 * This API reads only the testnet chain itself, so the card hash and payee checks are "not checked" and the verdict is at best HOLD. A testnet badge asked about mainnet is a FAIL (network_mismatch).
 */
export async function mainnetVerdict(agent: string, official: (addr: string) => Promise<OfficialBadgeAnswer>, nowMs: number): Promise<Verdict> {
  const M = NETWORK_CONTRACTS.mainnet, T = NETWORK_CONTRACTS.testnet;
  let token: string | null; let addr: string;
  if (/^\d{1,18}$/.test(agent)) { token = agent; addr = tokenAddress(agent, M.registryIndex); }
  else { addr = agent; token = tokenFromAddress(agent, M.registryIndex) ?? tokenFromAddress(agent, T.registryIndex); }
  if (!token) throw new HandsError('bad_request', 400, 'Use the decimal registry token id (for example 1716) or a badge address.');
  const why = `this API reads only the testnet chain; on mainnet the registry ${M.registry} is read by the official endpoint, not by us`;
  return buildVerdict({
    token, badgeAddress: addr, official: await official(addr), network: 'mainnet', nowMs, ownerProof: null,
    agent: { state: 'unknown', reason: why, registered: false, active: false, hashMatchesChain: null, registryWallet: null, cardPayTo: null, owner: null },
  });
}

/** Judge-funnel routes: free hire verdict, wage ledger and watcher, recorded live demos. Read-only except the rate-limited anchor of a watcher report. */
export function mountFunnelRoutes(app: Hono, h: Hands, d: FunnelDeps = {}) {
  const gather = d.gather ?? realGatherDeps(h);
  const evDir = d.evidenceDir ?? resolve(REPO_ROOT, 'evidence');
  const limiter = new RateLimiter(20, 60_000, 400);
  const limited = (c: { req: { header(n: string): string | undefined } }) => { if (!limiter.take(clientOf(n => c.req.header(n)))) throw new HandsError('rate_limited', 429, 'The free verdict is limited to 20 requests a minute per client. Try again in a minute.'); };

  // ---------------- free hire verdict (no wallet)
  app.get('/verdict', async c => {
    limited(c);
    const q = z.object({ agent: z.string().max(80).optional(), task: z.string().max(40).optional(), network: z.enum(['testnet', 'mainnet']).optional() }).parse({ agent: c.req.query('agent'), task: c.req.query('task'), network: c.req.query('network') || undefined });
    if (q.network === 'mainnet') {
      // QHands runs on testnet only. Until mainnet support is proven end to end, a mainnet question is refused instead of answered with testnet data.
      if (!d.officialMainnet && process.env.QHANDS_MAINNET_VERDICT !== '1') throw new HandsError('unsupported_network', 400, 'unsupported network: QHands runs on Concordium testnet only. Mainnet verdicts are not supported yet; nothing was decided for mainnet.');
      if (q.task) throw new HandsError('bad_request', 400, 'Tasks run on testnet only. On mainnet, ask about an agent: ?agent=<token id or badge address>&network=mainnet.');
      if (!q.agent) throw new HandsError('bad_request', 400, 'Give ?agent=<token id or badge address>&network=mainnet.');
      return c.json(await mainnetVerdict(q.agent, d.officialMainnet ?? fetchOfficialMainnet, (d.now ?? Date.now)()));
    }
    try { return c.json(await verdictFor(h, gather, { agent: q.agent, task: q.task })); } catch (e) { if (e instanceof HandsError || e instanceof z.ZodError) throw e; throw new HandsError('verdict_unavailable', 503, 'The verdict could not be built (' + safeErr(e).slice(0, 120) + '). Nothing was decided: hold the payment.', { verdict: 'HOLD' }); }
  });

  // ---------------- recorded live demos (evidence files written by scripts/funnel-live.ts)
  const latest = (kind: string) => { try { const f = readdirSync(evDir).filter(x => x.startsWith(`funnel-${kind}-`) && x.endsWith('.json')).sort().pop(); return f ? { file: f, ...JSON.parse(readFileSync(resolve(evDir, f), 'utf8')) } : null; } catch { return null; } };
  const withLinks = (e: any) => e && { ...e, txs: (e.txs ?? []).map((t: any) => ({ ...t, explorer: EXPLORER_TX(t.hash) })) };
  app.get('/funnel/impostor', c => { const e = withLinks(latest('impostor')); if (!e) throw new HandsError('no_evidence', 404, 'The impostor run has not been recorded on this instance.'); return c.json(e); });
  // live: the contract itself answers for the look-alike (a dry-run of accept, no transaction) and the honest worker's record is read
  app.get('/funnel/impostor/live', async c => {
    limited(c);
    const e = latest('impostor'); if (!e) throw new HandsError('no_evidence', 404, 'The impostor run has not been recorded on this instance.');
    const inst: string = e.policy ?? '<13232,0>';
    try {
      const r = await withPolicyInstance(inst, async () => ({
        look: await policyCall.dryRun('accept', policyParams.taskId(e.taskId), e.lookAlike.account),
        lookRec: await viewWorker(e.lookAlike.account), honestRec: await viewWorker(e.honest.account),
      }));
      const rec = (w: typeof r.lookRec) => (w.ok ? { residence: w.value.residence, validUntil: new Date(w.value.expiresMs).toISOString(), vaaTx: w.value.vaaTx, teamDemoRecord: w.value.vaaTx === DEMO_VAA } : null);
      return c.json({ taskId: e.taskId, country: e.country, contract: inst, displayName: e.displayNameShownToTheAgent, readAt: new Date().toISOString(), source: 'LIVE dry-run of accept on qhands_policy (no transaction) and view_worker',
        lookAlike: { account: e.lookAlike.account, contractAnswer: r.look.ok ? 'accepted (unexpected)' : r.look.reject, refused: !r.look.ok && r.look.reject === 'WrongResidence', record: rec(r.lookRec) },
        honest: { account: e.honest.account, record: rec(r.honestRec), recordFitsTask: r.honestRec.ok && r.honestRec.value.expiresMs > Date.now() && r.honestRec.value.residence === e.country } });
    } catch (err) { throw new HandsError('node_unavailable', 503, 'The node did not answer (' + safeErr(err).slice(0, 100) + '). Nothing was checked; this is not a pass.'); }
  });
  app.get('/funnel/revoke', c => { const e = withLinks(latest('revoke')); if (!e) throw new HandsError('no_evidence', 404, 'The revoke run has not been recorded on this instance.'); return c.json(e); });

  // ---------------- wage ledger and watcher (chain reads, cached)
  let cache: { at: number; report: AuditReport } | null = null; let inflight: Promise<AuditReport> | null = null;
  const build = d.audit ?? (() => buildAudit(h, { evidenceDir: evDir }));
  const refresh = () => (inflight ??= build().then(r => { cache = { at: (d.now ?? Date.now)(), report: r }; return r; }).finally(() => { inflight = null; }));
  // silence watcher: tasks with a submitted proof and no decision after deadline + 24 h, read fresh from the task book on every request
  let verifierAcct: string | null = null;
  const overdue = async (): Promise<OverdueRow[]> => {
    if (!verifierAcct) { try { verifierAcct = h.policy ? await h.policy.verifierAccount() : 'no policy contract'; } catch { verifierAcct = null; } }
    const tasks = (h.book?.listTasks() ?? []).map(t => ({ id: t.id, status: t.status, deadline: t.deadline, proofSubmittedAt: t.proofSubmittedAt, policyTaskId: t.policyTaskId, verdict: t.verdict }));
    return decisionOverdue(tasks, { nowMs: Date.now(), verifierAccount: verifierAcct ?? 'unreadable right now' });
  };
  app.get('/audit', async c => {
    limited(c);
    const now = (d.now ?? Date.now)();
    if (cache && now - cache.at < AUDIT_FRESH_MS) return c.json({ ...cache.report, cachedForSec: Math.round((now - cache.at) / 1000), stale: false, decisionOverdue: await overdue() });
    if (cache && now - cache.at < AUDIT_STALE_MAX_MS) {
      // stale-while-revalidate: answer at once with the last report, read a fresh one in the background
      const refreshing = !!inflight; if (!refreshing) refresh().catch(() => { /* the stale copy stays until a read succeeds */ });
      return c.json({ ...cache.report, cachedForSec: Math.round((now - cache.at) / 1000), stale: true, refreshing: true, decisionOverdue: await overdue() });
    }
    const p = refresh();
    const r = await Promise.race([p, new Promise<null>(res => setTimeout(() => res(null), 22_000))]);
    if (!r) return c.json({ computing: true, message: 'The ledger is being read from the chain (about 30 to 60 seconds the first time). Try again shortly.' }, 202);
    return c.json({ ...r, decisionOverdue: await overdue() });
  });
  // optional: anchor the hash of the current watcher report with RegisterData (anchor account pays); at most one per 6 hours
  let lastAnchor: { at: number; sha: string; tx: string } | null = null;
  app.post('/audit/anchor', async c => {
    limited(c);
    if (!cache) throw new HandsError('no_report', 409, 'Open /audit first so a report exists.');
    if (lastAnchor && Date.now() - lastAnchor.at < 6 * 3600_000) return c.json({ anchored: lastAnchor.sha, tx: lastAnchor.tx, explorer: EXPLORER_TX(lastAnchor.tx), note: 'An anchor was made in the last 6 hours; shown again.' });
    const sha = cache.report.watcher.reportSha256;
    const a = await h.chain.anchor(sha, { agentId: 'qhands-watcher' } as never);
    if (!a.tx.ok) throw new HandsError('anchor_failed', 502, 'The anchor transaction failed: ' + (a.tx.rejectReason ?? a.tx.status));
    lastAnchor = { at: Date.now(), sha, tx: a.tx.hash };
    return c.json({ anchored: sha, tx: a.tx.hash, explorer: EXPLORER_TX(a.tx.hash) });
  });

  // ---------------- live numbers for the landing page: one source of truth for every count
  app.get('/funnel/live', c => {
    const tasks = h.book.listTasks();
    const released = tasks.filter(t => t.status === 'released');
    const newest = [...released].reverse().find(t => t.fundTx && t.releaseTx && t.anchorTx && t.receiptHash) ?? null;
    let attacks: { run: number; passed: number; movedFunds: number; newestAt: string | null; liveCases: number; nodeRefusals: number; apiChecks: number } | null = null;
    try {
      const rows = h.book.db.prepare('SELECT case_id, pass, moved, at FROM attack_runs').all() as { case_id: string; pass: number; moved: number; at: string }[];
      // how each stored result was checked: a node dry run (network) or API code on a synthetic input (local)
      const mech = new Map(ATTACK_CASES.map(x => [x.id, x.mechanism]));
      const passedOf = (m: string) => rows.filter(r => r.pass && mech.get(r.case_id) === m).length;
      attacks = { run: rows.length, passed: rows.filter(r => r.pass).length, movedFunds: rows.filter(r => r.moved).length, newestAt: rows.map(r => r.at).sort().pop() ?? null, liveCases: ATTACK_CASES.filter(x => x.kind === 'live check').length, nodeRefusals: passedOf('network'), apiChecks: passedOf('local') };
    } catch { /* attack table not present */ }
    return c.json({
      tasks: tasks.length, released: released.length, newestReleased: newest ? { id: newest.id, wage: h.view(newest).wage, releaseTx: newest.releaseTx, fundTx: newest.fundTx, anchorTx: newest.anchorTx } : null,
      attacks, readAt: new Date().toISOString(), source: 'LIVE: this API\'s task book and stored attack results',
    });
  });
}
