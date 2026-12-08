/**
 * Deploy window check: is what is live the code on main, and does the live record still add up?
 *
 *   pnpm window:check -- --deploy-log <file> [--repo .] [--web https://qhands.vercel.app] [--api https://qhands-api.onrender.com]
 *
 * 1. site: the footer build sha in the live bundle equals the logged web sha, and the last commit touching apps/web or packages is an
 *    ancestor of it (the live site includes the newest web code); api: /health build.commit equals the logged api sha.
 * 2. the 1716 agent card bytes hash to the sha256 recorded on chain.
 * 3. the official check-badge service answers badge_valid true, 15 checks, no issues.
 * 4. /audit: unexplainedMicro is "0", reconciles is true, and the refunded task's watcher row is "matched".
 *
 * Prints one JSON object and exits 1 if any check fails. Nothing here reads or prints environment values.
 * Deploy log: lines "web <sha>" and "api <sha>" (also "web=<sha>"), or JSON {"web": "<sha>", "api": "<sha>"}; the last line of each wins.
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CARD_URL = 'https://qhands.vercel.app/agents/1716/agent-card-v4.json';
export const CARD_SHA256 = 'c42f4c2514e6ed7480f406524273c3dffa739c323e5975ced31dac8605eaf7f6';
export const BADGE_URL = 'https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9XHSN14FyNf5JMmunJ?network=testnet';
export const BADGE_CHECKS = 15;
export const REFUNDED_TASK = 'T-a3509b4611';

export interface Check { id: string; ok: boolean | null; detail: string }
const SHA = /^[0-9a-f]{7,40}$/;

export function parseDeployLog(text: string): { web?: string; api?: string } {
  const t = text.trim();
  if (t.startsWith('{')) { try { const j = JSON.parse(t); return { web: SHA.test(j.web ?? '') ? j.web : undefined, api: SHA.test(j.api ?? '') ? j.api : undefined }; } catch { return {}; } }
  const out: { web?: string; api?: string } = {};
  for (const line of t.split(/\r?\n/)) { const m = /^\s*(web|api)\s*[=: ]\s*([0-9a-f]{7,40})\s*$/i.exec(line); if (m) out[m[1]!.toLowerCase() as 'web' | 'api'] = m[2]!.toLowerCase(); }
  return out;
}
/** The site build stamp the web bundle carries: {sha:"…",at:"…"}. */
export function extractSiteBuild(bundle: string): { sha: string; at?: string } | null {
  const m = /\{sha:"([0-9a-f]{7,40})",at:"([^"]*)"\}/.exec(bundle) ?? /sha:"([0-9a-f]{40})"/.exec(bundle);
  return m ? { sha: m[1]!, at: m[2] } : null;
}
export const sameSha = (a?: string, b?: string) => !!a && !!b && a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
const git = (repo: string, args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
/** The newest commit on HEAD that touches apps/web or packages (the code the site is built from). */
export const lastWebCommit = (repo: string, ref = 'HEAD') => git(repo, ['log', '-1', '--format=%H', ref, '--', 'apps/web', 'packages']);
/** true: ancestor; false: not; null: a commit is not in this clone (fetch first). */
export function isAncestor(repo: string, ancestor: string, descendant: string): boolean | null {
  try { git(repo, ['cat-file', '-e', `${ancestor}^{commit}`]); git(repo, ['cat-file', '-e', `${descendant}^{commit}`]); } catch { return null; }
  try { execFileSync('git', ['-C', repo, 'merge-base', '--is-ancestor', ancestor, descendant], { stdio: 'ignore' }); return true; } catch { return false; }
}
export function siteCheck(repo: string, footer: string | undefined, logged: string | undefined, ref = 'HEAD'): Check {
  if (!footer) return { id: 'site.build', ok: false, detail: 'no site build stamp in the live bundle' };
  if (!logged) return { id: 'site.build', ok: false, detail: 'deploy log has no web sha' };
  if (!sameSha(footer, logged)) return { id: 'site.build', ok: false, detail: `live footer ${footer.slice(0, 12)} is not the logged web deploy ${logged.slice(0, 12)}` };
  let last: string; try { last = lastWebCommit(repo, ref); } catch { return { id: 'site.build', ok: false, detail: 'cannot read git history' }; }
  const anc = isAncestor(repo, last, footer);
  if (anc === null) return { id: 'site.build', ok: false, detail: `live footer ${footer.slice(0, 12)} is not in this clone; run git fetch` };
  return { id: 'site.build', ok: anc, detail: anc ? `live site ${footer.slice(0, 12)} includes the newest web commit ${last.slice(0, 12)}` : `live site ${footer.slice(0, 12)} predates the newest web commit ${last.slice(0, 12)}` };
}
export function apiCheck(health: any, logged?: string): Check {
  const c = health?.build?.commit as string | undefined;
  if (!c) return { id: 'api.build', ok: false, detail: '/health has no build.commit' };
  if (!logged) return { id: 'api.build', ok: false, detail: 'deploy log has no api sha' };
  return { id: 'api.build', ok: sameSha(c, logged), detail: sameSha(c, logged) ? `/health runs ${c.slice(0, 12)}, as logged` : `/health runs ${c.slice(0, 12)}, the log says ${logged.slice(0, 12)}` };
}
export function cardCheck(bytes: Buffer | null): Check {
  if (!bytes) return { id: 'card.hash', ok: false, detail: 'card not fetched' };
  const h = createHash('sha256').update(bytes).digest('hex');
  return { id: 'card.hash', ok: h === CARD_SHA256, detail: h === CARD_SHA256 ? 'card bytes match the on-chain hash' : `card sha256 ${h.slice(0, 16)}… is not the on-chain ${CARD_SHA256.slice(0, 16)}…` };
}
export function badgeCheck(j: any): Check {
  if (!j || typeof j !== 'object') return { id: 'badge.official', ok: false, detail: 'no answer from the check-badge service' };
  const n = j.checks && typeof j.checks === 'object' ? Object.keys(j.checks).length : 0;
  const issues = Array.isArray(j.issues) ? j.issues.length : 0;
  const ok = j.badge_valid === true && n === BADGE_CHECKS && issues === 0;
  return { id: 'badge.official', ok, detail: `badge_valid ${j.badge_valid}, ${n} checks, ${issues} issue(s)` };
}
export function auditCheck(j: any): Check {
  if (!j?.totals) return { id: 'audit.reconcile', ok: false, detail: '/audit has no totals' };
  const row = (j.rows ?? []).find((r: any) => r.task === REFUNDED_TASK);
  const ok = String(j.totals.unexplainedMicro) === '0' && j.totals.reconciles === true && row?.watcher === 'matched';
  return { id: 'audit.reconcile', ok, detail: `unexplainedMicro ${j.totals.unexplainedMicro}, reconciles ${j.totals.reconciles}, ${REFUNDED_TASK} watcher ${row?.watcher ?? 'missing'}` };
}

export interface WindowOpts { deployLog: string; repo: string; web: string; api: string; fetch?: typeof fetch }
export async function runWindow(o: WindowOpts): Promise<{ ok: boolean; checks: Check[] }> {
  const f = o.fetch ?? fetch; const T = (ms: number) => ({ signal: AbortSignal.timeout(ms) });
  const get = async (u: string, ms = 30_000) => { try { const r = await f(u, T(ms)); return r.ok ? r : null; } catch { return null; } };
  const log = parseDeployLog(o.deployLog);
  let footer: string | undefined;
  const html = await (await get(o.web + '/'))?.text();
  for (const m of html?.matchAll(/<script[^>]+src="([^"]+\.js)"/g) ?? []) { const b = await (await get(new URL(m[1]!, o.web).href))?.text(); const s = b && extractSiteBuild(b); if (s) { footer = s.sha; break; } }
  const health = await (await get(o.api + '/health', 90_000))?.json().catch(() => null);
  const card = await get(CARD_URL); const cardBytes = card ? Buffer.from(await card.arrayBuffer()) : null;
  const badge = await (await get(BADGE_URL, 60_000))?.json().catch(() => null);
  const audit = await (await get(o.api + '/audit', 90_000))?.json().catch(() => null);
  const checks = [siteCheck(o.repo, footer, log.web), apiCheck(health, log.api), cardCheck(cardBytes), badgeCheck(badge), auditCheck(audit)];
  return { ok: checks.every(c => c.ok === true), checks };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2); const flag = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const file = flag('--deploy-log');
  if (!file) { console.error('usage: window-check --deploy-log <file> [--repo .] [--web URL] [--api URL]'); process.exit(2); }
  const r = await runWindow({ deployLog: readFileSync(file, 'utf8'), repo: resolve(flag('--repo') ?? '.'), web: flag('--web') ?? 'https://qhands.vercel.app', api: flag('--api') ?? 'https://qhands-api.onrender.com' });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}
