/**
 * Box monitor for the self-custody custody v2 run (testnet): the OWNER is the worker, in his own browser, holding both worker escrow keys.
 * Read-only: public API views and chain reads, no key, no secret, no transaction. Runs next to scripts/phone-task-driver.ts (the hirer side).
 *   source /workspace/qhands/.tools/box-env.sh && pnpm tsx scripts/self-custody-watch.ts <taskId>
 * Logs every status change to SELF_CUSTODY_LOG (default /workspace/qhands/box-runs/self-custody-watch.log); once the task is released
 * (or refunded) it writes evidence/self-custody-v2-<taskId>.json with the chain checks below and exits 0 when all pass.
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readKeyStructure, verifyKeySig, safeErr } from '@qhands/chain';

const API = process.env.QHANDS_API ?? 'https://qhands-api.onrender.com';
const LOG = process.env.SELF_CUSTODY_LOG ?? '/workspace/qhands/box-runs/self-custody-watch.log';
const id = process.argv[2] ?? '';
if (!/^T-[0-9a-f]{6,}$/.test(id)) { console.error('usage: self-custody-watch.ts <taskId>'); process.exit(2); }
const log = (m: string) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); try { appendFileSync(LOG, l + '\n'); } catch { /* ok */ } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const get = async (p: string): Promise<any> => { const r = await fetch(API + p); if (!r.ok) throw new Error(`${p} -> ${r.status}`); return r.json(); };
const short = (h?: string | null) => (h ? h.slice(0, 10) + '…' : '-');

let last = ''; let t: any;
log(`watching ${id} (custody v2 self-custody run)`);
for (;;) {
  try {
    t = (await get(`/tasks/${id}`)).task; const cap = await get(`/tasks/${id}/capture-info`).catch(() => ({}));
    const st = [t.status, t.custody?.version === 2 ? 'v2' : `v${t.custody?.version ?? '?'}`, t.escrowAccount ? 'escrow ' + t.escrowAccount.slice(0, 8) : '', cap.acceptTx ? 'accept ' + short(cap.acceptTx.hash) : '', cap.handOver ? 'hand-over signed' : '', cap.photo ? 'photo taken' : '', cap.photoCheck?.tx ? '1722 ' + short(cap.photoCheck.tx.hash) : '',
      ...Object.entries(t.txs ?? {}).filter(([, v]: any) => v?.hash).map(([k, v]: any) => `${k} ${short(v.hash)}`)].filter(Boolean).join(' | ');
    if (st !== last) { log(st); last = st; }
    if (['released', 'refunded', 'cancelled', 'disputed'].includes(t.status)) break;
  } catch (e) { log('tick: ' + safeErr(e).slice(0, 160)); }
  await sleep(10_000);
}

// final checks, all from public views and the chain
const proof = await get(`/proof/${id}`).catch(() => null); const cap = await get(`/tasks/${id}/capture-info`).catch(() => null);
const esc = t.escrowAccount ? await readKeyStructure(t.escrowAccount).catch(e => ({ error: safeErr(e) }) as any) : null;
const ho = cap?.handOver;
const handOverByKey1 = !!(ho && esc?.keys?.[1] && verifyKeySig(ho.digest, ho.signature, esc.keys[1]));
const checks = {
  custodyV2: t.custody?.version === 2,
  escrowFiveKeysThresholdFour: !!esc && esc.keyIndexes?.length === 5 && esc.credentialThreshold === 4,
  workerKeysDistinct: !!esc?.keys && new Set(Object.values(esc.keys)).size === 5,
  handOverSignedByWorkerKey1: handOverByKey1,
  released: t.status === 'released',
  releaseSignedByKeys1234: JSON.stringify(proof?.chain?.releaseSignerSet?.senderKeyIndexes ?? null) === '[1,2,3,4]',
  paidToWorker: t.status === 'released' && proof?.worker === t.worker,
};
const ev = {
  what: 'Self-custody custody v2 run: the worker account (the team\'s V&A-recorded account, 0 CCD, fees sponsored) accepted in the Concordium Browser Wallet of the team box browser; that browser generated both worker escrow keys (index 1 and index 4) and only their public keys reached QHands. The photo step was handed to the owner\'s phone through the one-time capture link. The team holds 3 of 5 keys, below the threshold of 4.',
  network: 'concordium-testnet', taskId: id, worker: t.worker, escrow: t.escrowAccount, custody: t.custody ?? null,
  escrowKeysOnChain: esc?.keys ? { threshold: esc.credentialThreshold, keys: esc.keys, roles: { 0: 'agent', 1: 'worker key 1 (worker browser)', 2: 'verifier A', 3: 'verifier B', 4: 'worker key B (worker browser)' } } : esc,
  handOver: ho ? { digest: ho.digest, signature: ho.signature, verifiesWithEscrowKey1: handOverByKey1 } : null,
  txs: Object.fromEntries(Object.entries(t.txs ?? {}).map(([k, v]: any) => [k, v?.hash ?? null])), policyTxs: t.policy?.txs ?? null,
  acceptTx: cap?.acceptTx?.hash ?? null, photo: cap?.photo ? { plaintextSha256: cap.photo.plaintextSha256, takenAt: cap.photo.takenAt } : null, photoCheck1722: cap?.photoCheck?.tx?.hash ?? null,
  releaseSignerSet: proof?.chain?.releaseSignerSet ?? null, checks, allPass: Object.values(checks).every(Boolean), recordedAt: new Date().toISOString(),
  digest: '',
};
ev.digest = createHash('sha256').update(JSON.stringify({ ...ev, digest: '' })).digest('hex');
const f = `evidence/self-custody-v2-${id}.json`; writeFileSync(f, JSON.stringify(ev, null, 1));
log(`final ${t.status}; checks ${JSON.stringify(checks)}; evidence ${f}`);
process.exit(ev.allPass ? 0 : 1);
