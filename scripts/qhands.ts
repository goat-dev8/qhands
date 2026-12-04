/**
 * qhands CLI.
 *   qhands verify-day <YYYY-MM-DD> [--api URL] [--file bundle.json] [--chain]
 * Verifies a day bundle WITHOUT trusting Ed25519: the SLH-DSA (hash-based) root signature, the Merkle root recomputed from the sealed
 * events, every seal's ML-DSA-65 half, and the link to the previous day. With --chain it also reads the anchor tx from Concordium and
 * compares the RegisterData ("QH1R" + record hash) and the block hash named by the next day's record.
 */
import { readFileSync } from 'node:fs';
import { verifyDay, recordHash, anchorMemo, type DayBundle } from '@qhands/receipt';

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (cmd !== 'verify-day' || !args[1]) { console.error('usage: qhands verify-day <YYYY-MM-DD> [--api URL | --file bundle.json] [--chain]'); process.exit(2); }
const date = args[1]!;
let bundle: DayBundle & { historyKeySha256?: string; serviceMlDsaSha256?: string };
const file = flag('--file');
if (file) bundle = JSON.parse(readFileSync(file, 'utf8'));
else {
  const api = flag('--api') ?? process.env.QHANDS_API_URL ?? 'http://127.0.0.1:8787';
  const r = await fetch(`${api.replace(/\/$/, '')}/history/${date}`);
  if (!r.ok) { console.error(`API answered ${r.status}: ${(await r.text()).slice(0, 200)}`); process.exit(2); }
  bundle = await r.json() as typeof bundle;
}
// the bundle's own key hashes are only informational; pin them with --history-key / --service-key to enforce
const v = verifyDay(bundle, { pinnedHistoryKeySha256: flag('--history-key'), pinnedServiceMldsaSha256: flag('--service-key') });
const extra: { name: string; ok: boolean; detail?: string }[] = [];
if (args.includes('--chain')) {
  const { readAnchor } = await import('@qhands/chain');
  if (!bundle.anchor?.txHash) extra.push({ name: 'day root is anchored on chain', ok: false, detail: 'no anchor in the bundle' });
  else {
    const want = Buffer.from(anchorMemo(bundle.signed)).toString('hex');
    const rb = await readAnchor(bundle.anchor.txHash, want);
    extra.push({ name: 'chain: RegisterData of the anchor tx equals "QH1R" + record hash', ok: rb.found && rb.matches, detail: bundle.anchor.txHash });
    extra.push({ name: 'chain: anchor block hash equals the bundle', ok: !bundle.anchor.blockHash || rb.blockHash === bundle.anchor.blockHash, detail: rb.blockHash });
  }
}
const all = [...v.checks, ...extra];
for (const c of all) console.log(`${c.ok ? 'OK  ' : 'FAIL'} ${c.name}${c.detail ? '  (' + c.detail + ')' : ''}`);
console.log(`record hash ${recordHash(bundle.signed)}  date ${bundle.signed.record.date}  seals ${bundle.signed.record.count}  alg ${bundle.signed.record.alg}`);
console.log(all.every(c => c.ok) ? 'DAY VERIFIED (no Ed25519 trusted)' : 'VERIFICATION FAILED');
process.exit(all.every(c => c.ok) ? 0 : 1);
