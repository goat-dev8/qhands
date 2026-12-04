/**
 * Q3 live check on testnet: builds two consecutive day roots over LABELLED SELF-TEST seals (actor "selftest"; these are not marketplace events),
 * signs them with SLH-DSA, anchors both with RegisterData "QH1R" + record hash from the gowe anchor account, and writes the bundles for
 * `qhands verify-day --chain`. The anchors and the chain link (day 2 names day 1's anchor tx and block hash) are real; the sealed events are test data.
 */
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { REPO_ROOT, safeErr } from '@qhands/chain';
import { makeQSeal, dataHashOf, sealId } from '@qhands/receipt';
import { createRuntime } from '../apps/api/src/runtime.js';

try {
  const dir = resolve(REPO_ROOT, 'data/gowe/q3-selftest-' + Date.now()); mkdirSync(dir, { recursive: true });
  const rt = createRuntime({ dataDir: dir, dbFile: resolve(dir, 'q3.db') });
  const h = rt.hands; const today = new Date(); const d1 = new Date(today.getTime() - 86400_000).toISOString().slice(0, 10), d2 = today.toISOString().slice(0, 10);
  for (const [day, n] of [[d1, 5], [d2, 4]] as const) for (let i = 0; i < n; i++) {
    const kinds = ['post', 'accept', 'proof', 'attest', 'release'] as const;
    const s = makeQSeal({ kind: kinds[i % 5]!, taskId: `SELFTEST-${day}-${i}`, at: `${day}T12:00:${String(10 + i).padStart(2, '0')}.000Z`, actor: 'selftest', dataHash: dataHashOf({ selftest: day, i }), refs: { selftest: 'true' } }, h.keys);
    rt.book.addSeal(sealId(s), s.receipt.taskId, s.receipt.kind, s.receipt.at, JSON.stringify(s));
  }
  const b1 = await h.closeDay(d1); console.log('day 1', d1, 'anchor', b1.anchor?.txHash, 'block', b1.anchor?.blockHash);
  const b2 = await h.closeDay(d2); console.log('day 2', d2, 'anchor', b2.anchor?.txHash, 'links prev', b2.signed.record.prevAnchor?.txHash === b1.anchor?.txHash);
  writeFileSync(resolve(dir, `day-${d1}.json`), JSON.stringify(h.dayBundle(d1))); writeFileSync(resolve(dir, `day-${d2}.json`), JSON.stringify(h.dayBundle(d2)));
  console.log('bundles in', dir);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
