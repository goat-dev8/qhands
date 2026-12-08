import type { Hono } from 'hono';
import { z } from 'zod';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, EXPLORER_TX, safeErr, policyCall, policyParams, withPolicyInstance, viewWorker, DEMO_VAA } from '@qhands/chain';
import { HandsError } from '../errors.js';
import type { Hands } from '../service.js';
import { verdictFor, realGatherDeps, type GatherDeps } from './gather.js';
import { RateLimiter, clientOf } from './ratelimit.js';
import { ATTACK_CASES } from '../demo/attack.js';
import { buildAudit, type AuditReport } from './ledger.js';
import { decisionOverdue, type OverdueRow } from './watcher.js';

export interface FunnelDeps { gather?: GatherDeps; evidenceDir?: string; audit?: () => Promise<AuditReport> }

/** Judge-funnel routes: free hire verdict, wage ledger and watcher, recorded live demos. Read-only except the rate-limited anchor of a watcher report. */
export function mountFunnelRoutes(app: Hono, h: Hands, d: FunnelDeps = {}) {
  const gather = d.gather ?? realGatherDeps(h);
  const evDir = d.evidenceDir ?? resolve(REPO_ROOT, 'evidence');
  const limiter = new RateLimiter(20, 60_000, 400);
  const limited = (c: { req: { header(n: string): string | undefined } }) => { if (!limiter.take(clientOf(n => c.req.header(n)))) throw new HandsError('rate_limited', 429, 'The free verdict is limited to 20 requests a minute per client. Try again in a minute.'); };

  // ---------------- free hire verdict (no wallet)
  app.get('/verdict', async c => {
    limited(c);
    const q = z.object({ agent: z.string().max(80).optional(), task: z.string().max(40).optional() }).parse({ agent: c.req.query('agent'), task: c.req.query('task') });
    try { return c.json(await verdictFor(h, gather, q)); } catch (e) { if (e instanceof HandsError || e instanceof z.ZodError) throw e; throw new HandsError('verdict_unavailable', 503, 'The verdict could not be built (' + safeErr(e).slice(0, 120) + '). Nothing was decided: hold the payment.', { verdict: 'HOLD' }); }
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
  const refresh = () => (inflight ??= build().then(r => { cache = { at: Date.now(), report: r }; return r; }).finally(() => { inflight = null; }));
  // silence watcher: tasks with a submitted proof and no decision after deadline + 24 h, read fresh from the task book on every request
  let verifierAcct: string | null = null;
  const overdue = async (): Promise<OverdueRow[]> => {
    if (!verifierAcct) { try { verifierAcct = h.policy ? await h.policy.verifierAccount() : 'no policy contract'; } catch { verifierAcct = null; } }
    const tasks = h.book.listTasks().map(t => ({ id: t.id, status: t.status, deadline: t.deadline, proofSubmittedAt: t.proofSubmittedAt, policyTaskId: t.policyTaskId, verdict: t.verdict }));
    return decisionOverdue(tasks, { nowMs: Date.now(), verifierAccount: verifierAcct ?? 'unreadable right now' });
  };
  app.get('/audit', async c => {
    limited(c);
    if (cache && Date.now() - cache.at < 5 * 60_000) return c.json({ ...cache.report, decisionOverdue: await overdue(), cachedForSec: Math.round((Date.now() - cache.at) / 1000) });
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
    let attacks: { run: number; passed: number; movedFunds: number; newestAt: string | null; liveCases: number } | null = null;
    try {
      const rows = h.book.db.prepare('SELECT pass, moved, at FROM attack_runs').all() as { pass: number; moved: number; at: string }[];
      attacks = { run: rows.length, passed: rows.filter(r => r.pass).length, movedFunds: rows.filter(r => r.moved).length, newestAt: rows.map(r => r.at).sort().pop() ?? null, liveCases: ATTACK_CASES.filter(x => x.kind === 'live check').length };
    } catch { /* attack table not present */ }
    return c.json({
      tasks: tasks.length, released: released.length, newestReleased: newest ? { id: newest.id, wage: h.view(newest).wage, releaseTx: newest.releaseTx, fundTx: newest.fundTx, anchorTx: newest.anchorTx } : null,
      attacks, readAt: new Date().toISOString(), source: 'LIVE: this API\'s task book and stored attack results',
    });
  });
}
