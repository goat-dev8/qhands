/**
 * LOCAL TEST SEED ONLY. Copies the PUBLIC task list and the stored attack results of a running QHands API into a local task book, so the funnel pages
 * can be developed and screenshotted against real task ids, real escrow accounts and real transaction hashes. Secrets and sealed data are not copied
 * (they are not public); every secret column gets a placeholder. Never used on the hosted service.
 *   npx tsx scripts/funnel-seed-local.ts <dataDir> [apiBase]
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { TaskBook } from '../apps/api/src/db.js';

const dir = resolve(process.argv[2] ?? 'data/funnel-local'); const base = process.argv[3] ?? 'https://qhands-api.onrender.com';
mkdirSync(dir, { recursive: true });
const book = new TaskBook(resolve(dir, 'hands.db'));
const get = async (p: string) => (await fetch(base + p, { signal: AbortSignal.timeout(90_000) })).json() as Promise<any>;
const { tasks } = await get('/tasks?limit=50');
const h = (l: { hash: string } | null) => l?.hash ?? null;
for (const t of [...tasks].reverse()) {
  if (book.getTask(t.id)) continue;
  book.insertTask({
    id: t.id, agentToken: t.agentToken, agentAccount: t.agentAccount, ownerAccount: t.ownerAccount, agentPublicKey: '0'.repeat(64), agentKemPublicKey: '0'.repeat(64),
    question: t.question, placeLabel: t.place.label, lat: t.place.lat, lon: t.place.lon, radiusM: t.radiusM, wageMicro: t.wageMicro, deadline: t.deadline, status: t.status,
    workerAccount: t.worker, workerPublicKey: null, nonceWord: t.nonceWord, nonceIssuedAt: null, escrowAccount: t.escrowAccount, escrowCredNumber: null,
    deployTx: h(t.txs.deploy), fundTx: h(t.txs.fund), releaseTx: h(t.txs.release), refundTx: h(t.txs.refund),
    proofSealedJson: null, proofMetaJson: null, proofPlaintextSha256: t.proof?.plaintextSha256 ?? null, proofCiphertextSha256: t.proof?.ciphertextSha256 ?? null, proofSubmittedAt: t.proof?.submittedAt ?? null,
    rejectReason: t.rejectReason, verdict: t.verdict, releaseKeyIndexesJson: null, receiptJson: null, receiptHash: t.receiptHash, anchorTx: h(t.txs.anchor), anchorDataHex: null, anchorError: t.anchorError,
    agentSecretHash: 'seed', workerSecretHash: null, pqKeyHash: t.mlDsaKeyHash ?? null, hireSigJson: null, controlAccount: t.policy?.controlAccount ?? null,
    policyTaskId: t.policy?.taskId ?? null, policyPostTx: h(t.policy?.txs?.post), policyAcceptTx: h(t.policy?.txs?.accept), policySubmitTx: h(t.policy?.txs?.submitProof), attestTx: h(t.policy?.txs?.attest), workerRecordTx: h(t.policy?.txs?.workerRecord),
    country: t.policy?.country ?? null, policyInstance: t.policy?.contract ?? null, custodyVersion: t.custody?.version === 2 ? '2' : t.custody?.version === 3 ? '3' : null, workerPublicKeyB: null, createdAt: t.createdAt, updatedAt: t.updatedAt,
  } as never);
}
// stored attack results (public)
try {
  const live = await get('/demo/attacks/live');
  book.db.exec('CREATE TABLE IF NOT EXISTS attack_runs (case_id TEXT PRIMARY KEY, pass INTEGER NOT NULL, moved INTEGER NOT NULL, verdict TEXT NOT NULL, at TEXT NOT NULL)');
  for (const [id, r] of Object.entries<any>(live.cases ?? {})) book.db.prepare('INSERT OR REPLACE INTO attack_runs (case_id, pass, moved, verdict, at) VALUES (?,?,?,?,?)').run(id, r.pass ? 1 : 0, r.movedFunds ? 1 : 0, r.verdict, r.at);
} catch (e) { console.error('attack results not copied:', (e as Error).message); }
console.log('seeded', book.listTasks().length, 'tasks into', dir);
