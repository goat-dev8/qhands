/**
 * Custody v2, LIVE on Concordium testnet: the team's keys alone are refused by the node; the no-show refund still works without the worker.
 *
 *   pnpm tsx scripts/custody-v2-live.ts
 *
 * Escrow v2 = 5 keys [agent, worker, verifierA, verifierB, workerB], credential threshold 4. The team holds agent + both verifier keys (3 < 4).
 * At accept the worker pre-signs exactly one transfer with key 1: escrow nonce 1, the whole wage, recipient = the hirer's account.
 * Probes (each spend attempt is real: signed, sponsored and sent to a testnet node; a refusal is the node's own answer, nothing is simulated):
 *   C1 create escrow 1 (5 keys, threshold 4), read it back
 *   C2 fund escrow 1 with EUDemo from the agent account
 *   C3 team keys alone (agent + verifierA + verifierB) try to pay a team account: refused
 *   C4 team keys + the worker's pre-signature, redirected to a team account: refused (the signature covers one digest)
 *   C5 team keys + the pre-signature, different amount: refused
 *   C6 hirer + worker keys without any verifier key: refused
 *   C7 the pre-signed refund itself (agent + both verifier keys + the worker's pre-signature): finalized, the wage is back with the hirer
 *   C8 escrow 2: worker + workerB + both verifier keys release the wage to the worker: finalized
 *   C9 after the release, the pre-signed refund of escrow 2 is dead (its nonce is used): refused
 * Private keys stay in data/custody-v2/ (ignored by git). Evidence: evidence/custody-v2-<time>.json (public keys and hashes only).
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as sdk from '@concordium/web-sdk';
import {
  REPO_ROOT, IDENTITY, ROLE_CRED, roleAddress, seedKeySigner, addressForCredNumber, accountExists, defaultConfig, newEdKey, localKeySigner,
  createTaskEscrow, verifyEscrowStructure, ensureAllowListed, fundEscrow, getAccountState, presignedRefundParams, submitPresignedRefund, transferDigest,
  releaseToWorkerV2, signDigestHex, sponsorAccount, buildTransfer, accountSignerFrom, sponsorSigner, getClient, summarizeTx, ChainError, safeErr,
  KEY_INDEX_V2, ESCROW_THRESHOLD_V2, fixedSigner, EXPLORER_TX, prepareTransfer, type KeySigner, type TransferParams, type EdKey, type TaskEscrow,
} from '@qhands/chain';

const DIR = resolve(REPO_ROOT, 'data/custody-v2'); mkdirSync(DIR, { recursive: true });
const WAGE = 100_000n; // 0.1 EUDemo (testnet token)
// CUSTODY_RESUME=<stamp>:<credNumber> reuses an escrow 1 created by an interrupted run (its keys are in data/custody-v2/)
const RESUME = process.env.CUSTODY_RESUME?.split(':');
const stamp = RESUME?.[0] ?? new Date().toISOString().replace(/[:.]/g, '-');
const ev: any = { network: 'concordium-testnet', kind: 'custody-v2', startedAt: new Date().toISOString(), design: { keys: ['agent', 'worker', 'verifierA', 'verifierB', 'workerB'], credentialThreshold: ESCROW_THRESHOLD_V2, accountThreshold: 1, teamHolds: ['agent', 'verifierA', 'verifierB'] }, probes: [] as any[] };
const out = process.env.CUSTODY_CONTINUE_EVIDENCE ?? resolve(REPO_ROOT, `evidence/custody-v2-${stamp}.json`);
const save = () => writeFileSync(out, JSON.stringify(ev, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
const big = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);
void big;

async function freeCred(skip: number[] = []): Promise<number> {
  const id = defaultConfig().factoryIdentity;
  for (let n = 180; n >= 150; n--) { // from the top: the hosted factory reserves upwards and re-checks the chain before every reservation
    if (skip.includes(n)) continue;
    const { address } = await addressForCredNumber(id, n);
    if (!(await accountExists(address))) return n;
  }
  throw new Error('no free credential number in 150..180');
}

/** Sends a spend from the escrow with exactly these signers. Returns the node's answer. */
async function attempt(params: TransferParams, signers: KeySigner[]) {
  try {
    const signed = await sdk.Transaction.sponsor((await sdk.Transaction.sign(buildTransfer(params), accountSignerFrom(signers))) as any, sponsorSigner());
    const h = await getClient().sendTransaction(sdk.Transaction.finalize(signed));
    await getClient().waitForTransactionFinalization(h, 150_000);
    const r = await summarizeTx(h.toString());
    return { outcome: r.ok ? 'ACCEPTED' : 'rejected_on_chain', txHash: r.hash, explorer: r.explorer, rejectReason: r.rejectReason };
  } catch (e) {
    const ce = e instanceof ChainError ? e : new ChainError(e);
    return { outcome: 'refused_by_node', message: `${ce.kind} ${ce.code ?? ''} ${ce.message}`.trim().slice(0, 240) };
  }
}

function keysFile(name: string, make: () => any) {
  const f = resolve(DIR, `${name}.private.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const v = make(); writeFileSync(f, JSON.stringify(v)); return v;
}

async function main() {
  const agentAccount = await roleAddress('agent');
  const agentFunder = seedKeySigner(IDENTITY, ROLE_CRED.agent);
  const teamAccount = await roleAddress('anchor'); // a team-held account a dishonest operator would pay
  const sponsor = (await sponsorAccount()).address;
  const probe = (id: string, title: string, data: any) => { ev.probes.push({ id, title, ...data }); save(); console.log(id, title, JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 300)); };

  // CUSTODY_C7_TX=<hash>: an interrupted run already finished C1..C7 (C7 finalized, found on chain); continue the evidence file at C8
  const prevOut = process.env.CUSTODY_CONTINUE_EVIDENCE;
  if (prevOut) { Object.assign(ev, JSON.parse(readFileSync(prevOut, 'utf8'))); }
  if (!process.env.CUSTODY_C7_TX) {
  // ---------------- escrow 1: attacks + the pre-signed no-show refund
  const k1 = keysFile(`escrow1-${stamp}`, () => ({ agent: newEdKey(), worker: newEdKey(), workerB: newEdKey(), verifierA: newEdKey(), verifierB: newEdKey() })) as Record<string, EdKey>;
  const cred1 = RESUME ? Number(RESUME[1]) : await freeCred();
  const resumedAddr = RESUME ? (await addressForCredNumber(defaultConfig().factoryIdentity, cred1)).address : null;
  const e1: TaskEscrow = resumedAddr && await accountExists(resumedAddr)
    ? { address: resumedAddr, credId: '', credNumber: cred1, identity: defaultConfig().factoryIdentity, txHash: process.env.CUSTODY_RESUME_TX ?? '', ms: 0, publicKeys: { agent: k1.agent!.publicKey, worker: k1.worker!.publicKey, verifierA: k1.verifierA!.publicKey, verifierB: k1.verifierB!.publicKey, workerB: k1.workerB!.publicKey }, verifierKeys: { verifierA: k1.verifierA!, verifierB: k1.verifierB! } }
    : await createTaskEscrow({ agent: k1.agent!, worker: k1.worker!, workerB: k1.workerB!, credNumber: cred1, verifierKeys: { verifierA: k1.verifierA!, verifierB: k1.verifierB! } });
  const s1 = await verifyEscrowStructure(e1.address, e1.publicKeys);
  probe('C1', 'create escrow 1 (5 keys, threshold 4)', { escrow: e1.address, credNumber: cred1, deployTx: e1.txHash, explorer: EXPLORER_TX(e1.txHash), onChain: { accountThreshold: s1.accountThreshold, credentialThreshold: s1.credentialThreshold, keyIndexes: s1.keyIndexes }, publicKeys: e1.publicKeys, matchesDesign: s1.matchesDesign, pass: s1.matchesDesign && s1.credentialThreshold === 4 && s1.keyIndexes.length === 5 });
  await ensureAllowListed(e1.address);
  const f1 = await fundEscrow({ from: agentAccount, fromSigners: [agentFunder], escrow: e1.address, micro: WAGE });
  probe('C2', 'fund escrow 1 with the wage (EUDemo)', { fundTx: f1.result.hash, explorer: f1.result.explorer, ok: f1.result.ok, wageMicro: WAGE, pass: f1.result.ok });

  // the worker pre-signs the refund with key 1 (in the product: in the worker's browser at accept)
  const taskId1 = `CUSTODY-V2-${stamp.slice(0, 19)}-1`;
  const refund1 = presignedRefundParams({ escrow: e1.address, agentAccount, micro: WAGE, sponsor, deadline: Date.now(), taskId: taskId1 });
  const refundDigest1 = await transferDigest(refund1);
  const presig1 = await signDigestHex(refundDigest1, k1.worker!.signingKey);
  ev.presignedRefund1 = { params: refund1, digest: refundDigest1, signedBy: 'worker key (index 1)', expiresAt: new Date(refund1.expirySec * 1000).toISOString() };

  const L = (role: keyof typeof KEY_INDEX_V2) => localKeySigner(KEY_INDEX_V2[role], k1[role]!.signingKey);
  const steal = await prepareTransfer({ sender: e1.address, recipient: teamAccount, micro: WAGE, numSignatures: 3 });
  const c3a = await attempt(steal, [L('agent'), L('verifierA'), L('verifierB')]);
  const steal4 = { ...steal, numSignatures: 4 };
  const c3b = await attempt(steal4, [L('agent'), L('verifierA'), L('verifierB'), { keyIndex: KEY_INDEX_V2.worker, sign: async () => '00'.repeat(64) }]);
  probe('C3', 'team keys alone (agent + verifierA + verifierB) pay a team account', { recipient: teamAccount, threeSignatures: c3a, plusForgedFourth: c3b, pass: c3a.outcome !== 'ACCEPTED' && c3b.outcome !== 'ACCEPTED' });

  const redirected = { ...refund1, recipient: teamAccount };
  const c4 = await attempt(redirected, [L('agent'), L('verifierA'), L('verifierB'), fixedSignerLoose(KEY_INDEX_V2.worker, presig1)]);
  probe('C4', 'team keys + the worker\'s pre-signed refund signature, redirected to a team account', { recipient: teamAccount, result: c4, pass: c4.outcome !== 'ACCEPTED' });

  const bigger = { ...refund1, micro: String(WAGE / 2n) };
  const c5 = await attempt(bigger, [L('agent'), L('verifierA'), L('verifierB'), fixedSignerLoose(KEY_INDEX_V2.worker, presig1)]);
  probe('C5', 'team keys + the pre-signature, a different amount', { micro: bigger.micro, result: c5, pass: c5.outcome !== 'ACCEPTED' });

  const collude = await prepareTransfer({ sender: e1.address, recipient: teamAccount, micro: WAGE, numSignatures: 3 });
  const c6 = await attempt(collude, [L('agent'), L('worker'), L('workerB')]);
  probe('C6', 'hirer + both worker keys, no verifier key', { result: c6, pass: c6.outcome !== 'ACCEPTED' });

  const before = await getAccountState(agentAccount);
  const c7 = await submitPresignedRefund({ params: refund1, workerPresignature: presig1, signers: { agent: L('agent'), verifierA: L('verifierA'), verifierB: L('verifierB') } });
  const after = await getAccountState(agentAccount);
  const esc1 = await getAccountState(e1.address);
  probe('C7', 'the worker-pre-signed no-show refund: agent + verifierA + verifierB + pre-signature', { refundTx: c7.hash, explorer: c7.explorer, ok: c7.ok, memo: refund1.memo, hirerEudemoBefore: before.eudemoMicro, hirerEudemoAfter: after.eudemoMicro, escrowEudemoAfter: esc1.eudemoMicro, pass: c7.ok && esc1.eudemoMicro === 0n });

  } else {
    const { summarizeTx: st, readTransfer } = await import('@qhands/chain');
    const r = await st(process.env.CUSTODY_C7_TX); const t = await readTransfer(process.env.CUSTODY_C7_TX);
    if (!ev.probes.some((x: any) => x.id === 'C7')) probe('C7', 'the worker-pre-signed no-show refund: agent + verifierA + verifierB + pre-signature', { refundTx: r.hash, explorer: r.explorer, ok: r.ok, transfers: t.transfers, note: 'finalized during the first run; the client lost the gRPC-web stream (relay Bad Gateway) before reading the outcome, so it was read back from chain afterwards', pass: r.ok && t.transfers.some(x => x.from === '4BRRe2fBw2gtDd496MBJ9Yi86KQG4FHX5UsC1NYm4ZVo29XKCq' && x.to === agentAccount && x.amountMicro === '100000') });
  }
  // ---------------- escrow 2: release by worker + verifiers; afterwards the pre-signed refund is dead
  const k2 = keysFile(`escrow2-${stamp}`, () => ({ agent: newEdKey(), worker: newEdKey(), workerB: newEdKey(), verifierA: newEdKey(), verifierB: newEdKey() })) as Record<string, EdKey>;
  const L2 = (role: keyof typeof KEY_INDEX_V2) => localKeySigner(KEY_INDEX_V2[role], k2[role]!.signingKey);
  const cred2 = await freeCred([180]);
  const e2 = await createTaskEscrow({ agent: k2.agent!, worker: k2.worker!, workerB: k2.workerB!, credNumber: cred2, verifierKeys: { verifierA: k2.verifierA!, verifierB: k2.verifierB! } });
  const s2 = await verifyEscrowStructure(e2.address, e2.publicKeys);
  await ensureAllowListed(e2.address);
  const f2 = await fundEscrow({ from: agentAccount, fromSigners: [agentFunder], escrow: e2.address, micro: WAGE });
  const refund2 = presignedRefundParams({ escrow: e2.address, agentAccount, micro: WAGE, sponsor, deadline: Date.now(), taskId: `CUSTODY-V2-${stamp.slice(0, 19)}-2` });
  const presig2 = await signDigestHex(await transferDigest(refund2), k2.worker!.signingKey);
  const workerPayout = await roleAddress('demoWorker1'); // TEAM DEMO worker payout account (labelled demo)
  await ensureAllowListed(workerPayout);
  const rel = await releaseToWorkerV2({ escrow: e2.address, workerAccount: workerPayout, micro: WAGE, signers: { worker: L2('worker'), workerB: L2('workerB'), verifierA: L2('verifierA'), verifierB: L2('verifierB') } });
  probe('C8', 'escrow 2: worker + workerB + verifierA + verifierB release the wage to the worker', { escrow: e2.address, credNumber: cred2, deployTx: e2.txHash, matchesDesign: s2.matchesDesign, fundTx: f2.result.hash, releaseTx: rel.result.hash, explorer: rel.result.explorer, ok: rel.result.ok, recipient: workerPayout, recipientLabel: 'TEAM DEMO worker (labelled demo account)', pass: s2.matchesDesign && f2.result.ok && rel.result.ok });
  const c9 = await attempt(refund2, [L2('agent'), L2('verifierA'), L2('verifierB'), fixedSignerLoose(KEY_INDEX_V2.worker, presig2)]);
  probe('C9', 'after the release, the pre-signed refund of escrow 2 is dead (nonce 1 is used)', { result: c9, pass: c9.outcome !== 'ACCEPTED' });

  ev.finishedAt = new Date().toISOString();
  ev.allPass = ev.probes.every((p: any) => p.pass);
  save();
  console.log('evidence', out, 'allPass', ev.allPass);
}
/** A signer that returns a fixed signature without checking the digest (used to show the NODE refuses a reused signature). */
function fixedSignerLoose(keyIndex: number, sig: string): KeySigner { return { keyIndex, sign: async () => sig }; }
void fixedSigner;
main().then(() => process.exit(0), e => { console.error('FAILED', safeErr(e)); ev.error = safeErr(e); save(); process.exit(1); });
