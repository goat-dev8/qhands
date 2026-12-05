#!/usr/bin/env -S npx tsx
/**
 * qhands-verify: anyone can re-check QHands claims. No keys, no account, no trust in the QHands API.
 *   qhands-verify day <YYYY-MM-DD> [--api URL | --file bundle.json] [--chain] [--history-key SHA256] [--service-key SHA256]
 *   qhands-verify receipt <receipt-envelope.json> [--chain TXHASH] [--ed25519-pk HEX] [--mldsa-sha256 HEX]
 *   qhands-verify escrow <account> --agent HEX --worker HEX --verifier-a HEX --verifier-b HEX
 * Exit code 0 only when every check passes.
 */
import { readFileSync } from 'node:fs';
import { verifyDay, recordHash, anchorMemo, hybridVerifyDetailed, envelopeHash, receiptSha256, type DayBundle } from '@qhands/receipt';

const args = process.argv.slice(2); const cmd = args[0];
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
type Check = { name: string; ok: boolean; detail?: string };
const report = (checks: Check[], okText: string): never => {
  for (const c of checks) console.log(`${c.ok ? 'OK  ' : 'FAIL'} ${c.name}${c.detail ? '  (' + c.detail + ')' : ''}`);
  const ok = checks.every(c => c.ok); console.log(ok ? okText : 'VERIFICATION FAILED'); process.exit(ok ? 0 : 1);
};
const usage = () => { console.error('usage:\n  qhands-verify day <YYYY-MM-DD> [--api URL | --file bundle.json] [--chain]\n  qhands-verify receipt <file.json> [--chain TXHASH]\n  qhands-verify escrow <account> --agent HEX --worker HEX --verifier-a HEX --verifier-b HEX'); process.exit(2); };

if (cmd === 'day' && args[1]) {
  let bundle: DayBundle;
  const file = flag('--file');
  if (file) bundle = JSON.parse(readFileSync(file, 'utf8'));
  else {
    const api = (flag('--api') ?? process.env.QHANDS_API_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
    const r = await fetch(`${api}/history/${args[1]}`); if (!r.ok) { console.error(`API answered ${r.status}`); process.exit(2); }
    bundle = await r.json() as DayBundle;
  }
  const v = verifyDay(bundle, { pinnedHistoryKeySha256: flag('--history-key'), pinnedServiceMldsaSha256: flag('--service-key') });
  const extra: Check[] = [];
  if (args.includes('--chain')) {
    const { readAnchor } = await import('@qhands/chain');
    if (!bundle.anchor?.txHash) extra.push({ name: 'day root is anchored on chain', ok: false, detail: 'no anchor in the bundle' });
    else {
      const rb = await readAnchor(bundle.anchor.txHash, Buffer.from(anchorMemo(bundle.signed)).toString('hex'));
      extra.push({ name: 'chain: RegisterData equals "QH1R" + record hash', ok: rb.found && rb.matches, detail: bundle.anchor.txHash });
      extra.push({ name: 'chain: anchor block hash equals the bundle', ok: !bundle.anchor.blockHash || rb.blockHash === bundle.anchor.blockHash });
    }
  }
  console.log(`record hash ${recordHash(bundle.signed)}`);
  report([...v.checks, ...extra], 'DAY VERIFIED (no Ed25519 trusted)');
} else if (cmd === 'receipt' && args[1]) {
  const env = JSON.parse(readFileSync(args[1], 'utf8'));
  const v = hybridVerifyDetailed(env, { ed25519Pk: flag('--ed25519-pk'), mldsa65PkSha256: flag('--mldsa-sha256') });
  const checks: Check[] = [{ name: 'Ed25519 signature', ok: v.ed25519 }, { name: 'ML-DSA-65 signature', ok: v.mldsa65 }];
  const hash = receiptSha256(env.receipt ?? env.payload ?? env); console.log(`receipt sha256 ${hash}\nenvelope sha256 ${envelopeHash(env)}`);
  const tx = flag('--chain');
  if (tx) { const { readAnchor } = await import('@qhands/chain'); const rb = await readAnchor(tx, Buffer.from('HND1' + hash, 'utf8').toString('hex')); checks.push({ name: 'chain: anchor RegisterData equals "HND1" + receipt hash', ok: rb.found && rb.matches, detail: tx }); }
  report(checks, 'RECEIPT VERIFIED');
} else if (cmd === 'escrow' && args[1]) {
  const { verifyEscrowStructure } = await import('@qhands/chain');
  const need = (n: string) => flag(n) ?? (usage() as never);
  const r = await verifyEscrowStructure(args[1], { agent: need('--agent'), worker: need('--worker'), verifierA: need('--verifier-a'), verifierB: need('--verifier-b'), ...(flag('--worker-b') ? { workerB: flag('--worker-b') as string } : {}) });
  report([{ name: `account threshold 1, credential threshold ${flag('--worker-b') ? '4, 5' : '3, 4'} keys, key at each index equals the expected key`, ok: r.matchesDesign, detail: `credential threshold ${r.credentialThreshold}, keys ${r.keyIndexes.join(',')}` }], 'ESCROW STRUCTURE VERIFIED (any valid 3-key set contains a verifier key)');
} else usage();
