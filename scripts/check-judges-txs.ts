/**
 * Checks every transaction hash linked in JUDGES.md against the public Concordium testnet wallet-proxy (read only, no key, no transaction).
 *   pnpm exec tsx scripts/check-judges-txs.ts [file]
 * A hash counts as FOUND when the proxy answers status "finalized". Its outcome is reported separately: JUDGES.md also links transactions that are
 * REFUSED on chain on purpose (contract refusals, a duplicate nonce), so "success" is required only for hashes whose line does not say refused/rejected.
 * A bogus-hash control must come back "absent", otherwise the checker is not discriminating and the run fails.
 * Endpoint: GET https://wallet-proxy.testnet.concordium.com/v0/submissionStatus/<hash> (the /v0/transactionStatus path does not exist on this proxy).
 * Exit code 0 only when every hash is found, finalized and its outcome is as the line says, and the control is absent.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from '@qhands/chain';

const PROXY = 'https://wallet-proxy.testnet.concordium.com/v0/submissionStatus/';
const file = resolve(process.argv[2] ?? resolve(REPO_ROOT, 'JUDGES.md'));
const lines = readFileSync(file, 'utf8').split('\n');
const seen = new Map<string, { line: number; expectReject: boolean }>();
lines.forEach((l, i) => { for (const m of l.matchAll(/[0-9a-f]{64}/g)) if (!seen.has(m[0])) seen.set(m[0], { line: i + 1, expectReject: /refus|reject|duplicate nonce/i.test(l) }); });

type St = { status?: string; outcome?: string };
async function status(h: string): Promise<St> {
  for (let a = 0; a < 3; a++) { try { const r = await fetch(PROXY + h); if (r.ok) return await r.json() as St; } catch { /* retry */ } await new Promise(r => setTimeout(r, 800 * (a + 1))); }
  return { status: 'unreachable' };
}
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { for (;;) { const k = i++; if (k >= items.length) return; out[k] = await fn(items[k]!); } }));
  return out;
}

const control = await status('ab'.repeat(32));
const controlOk = control.status === 'absent';
const hashes = [...seen.keys()];
const res = await pool(hashes, 6, async h => ({ h, s: await status(h) }));
let found = 0, notFound = 0, bad = 0;
for (const { h, s } of res) {
  const meta = seen.get(h)!;
  const finalized = s.status === 'finalized';
  if (finalized) found++; else notFound++;
  const outcomeOk = finalized && (meta.expectReject ? true : s.outcome === 'success');
  if (finalized && !outcomeOk) bad++;
  if (!finalized || !outcomeOk) console.log(`PROBLEM line ${meta.line} ${h} status=${s.status} outcome=${s.outcome ?? '-'}`);
}
const rejectedExpected = res.filter(r => r.s.status === 'finalized' && r.s.outcome !== 'success' && seen.get(r.h)!.expectReject).length;
console.log(`file ${file}`);
console.log(`unique 64-hex hashes: ${hashes.length}`);
console.log(`found (finalized): ${found}; not found: ${notFound}; finalized with an unexpected outcome: ${bad}; finalized and refused on chain as the line says: ${rejectedExpected}`);
console.log(`control (bogus hash): status=${control.status} -> ${controlOk ? 'absent, as it must be' : 'NOT absent: the checker is not discriminating'}`);
process.exit(controlOk && notFound === 0 && bad === 0 ? 0 : 1);
