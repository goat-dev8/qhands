/**
 * Custody v3, LIVE on Concordium testnet: the probe matrix.
 *
 *   pnpm tsx scripts/custody-v3-live.ts
 *
 * Escrow v3 = 4 keys [0 worker, 1 workerB, 2 verifierA, 3 verifierB], credential threshold 4 of 4. The hirer's key is NOT on the account.
 * At accept the worker pre-signs, with BOTH of its keys, exactly one transfer: escrow nonce 1, the whole wage, recipient = the hirer's account.
 * Every spend attempt below is real: signed, sponsored and offered to a testnet node. A refusal is the node's own answer, nothing is simulated.
 *   C1  create escrow 1 (4 keys, threshold 4) and read it back from the node; no key of the hirer is on it
 *   C2  fund escrow 1 with EUDemo from the hirer account
 *   C3  every 1-, 2- and 3-key subset of the 4 keys (14 subsets), each twice (honest header, and a header claiming 4 signatures with forged fillers): all refused
 *   C4  the old E4b set: hirer key + both worker keys + ONE verifier key. The hirer key is not on the account, so that set cannot exist: refused
 *   C5  the team alone (verifier A + verifier B): without the pre-signatures, with them but redirected, with them but another amount: all refused
 *   C6  the fixed pre-signed refund (2 worker pre-signatures + verifier A + verifier B): finalized, the wage is back with the hirer, no hirer key involved
 *   C7  escrow 2: worker + workerB (live) + verifier A + verifier B release the wage to the worker: finalized
 *   C8  after the release, escrow 2's pre-signed refund is dead (nonce 1 is used): refused
 * Private keys stay in data/custody-v3/ (git-ignored). Evidence: evidence/custody-v3-<time>.json (public keys and hashes only).
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as sdk from '@concordium/web-sdk';
import {
  REPO_ROOT, IDENTITY, ROLE_CRED, roleAddress, seedKeySigner, addressForCredNumber, accountExists, defaultConfig, newEdKey, localKeySigner,
  createTaskEscrow, verifyEscrowStructure, ensureAllowListed, fundEscrow, getAccountState, presignedRefundParams, submitPresignedRefundV3, transferDigest,
  releaseToWorkerV3, signDigestHex, sponsorAccount, buildTransfer, accountSignerFrom, sponsorSigner, getClient, summarizeTx, ChainError, safeErr,
  KEY_INDEX_V3, ESCROW_THRESHOLD_V3, EXPLORER_TX, prepareTransfer, presignedRefundMemoV3, type KeySigner, type TransferParams, type EdKey, type TaskEscrow,
} from '@qhands/chain';

const DIR = resolve(REPO_ROOT, 'data/custody-v3'); mkdirSync(DIR, { recursive: true });
const WAGE = 100_000n; // 0.1 EUDemo (testnet token)
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const ROLES = ['worker', 'workerB', 'verifierA', 'verifierB'] as const; type Role = typeof ROLES[number];
const ev: any = { network: 'concordium-testnet', kind: 'custody-v3', startedAt: new Date().toISOString(), label: 'team test accounts (TEAM DEMO worker payout), probe escrows hold test tokens only',
  design: { keys: ['worker', 'workerB', 'verifierA', 'verifierB'], keyIndexes: KEY_INDEX_V3, credentialThreshold: ESCROW_THRESHOLD_V3, accountThreshold: 1, hirerKeyOnEscrow: false, teamHolds: ['verifierA', 'verifierB'] }, probes: [] as any[] };
const out = resolve(REPO_ROOT, `evidence/custody-v3-${stamp}.json`);
const save = () => writeFileSync(out, JSON.stringify(ev, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));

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
    return { outcome: ce.kind === 'node_rejected' ? 'refused_by_node' : 'node_unavailable', message: `${ce.kind} ${ce.code ?? ''} ${ce.message}`.trim().slice(0, 240) };
  }
}
const refused = (r: { outcome: string }) => r.outcome === 'refused_by_node';
const forged = (keyIndex: number): KeySigner => ({ keyIndex, sign: async () => '00'.repeat(64) });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function keysFile(name: string, make: () => any) {
  const f = resolve(DIR, `${name}.private.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const v = make(); writeFileSync(f, JSON.stringify(v)); return v;
}

async function main() {
  const agentAccount = await roleAddress('agent'); // the hirer's paying account (the hosted demo agent 1716's funding account)
  const agentFunder = seedKeySigner(IDENTITY, ROLE_CRED.agent);
  const teamAccount = await roleAddress('anchor'); // a team-held account a dishonest operator would pay
  const sponsor = (await sponsorAccount()).address;
  const probe = (id: string, title: string, data: any) => { ev.probes.push({ id, title, ...data }); save(); console.log(id, title, JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 260)); };

  // ---------------- escrow 1: matrix + the pre-signed no-show refund
  const k1 = keysFile(`escrow1-${stamp}`, () => ({ worker: newEdKey(), workerB: newEdKey(), verifierA: newEdKey(), verifierB: newEdKey(), hirerStandIn: newEdKey() })) as Record<Role | 'hirerStandIn', EdKey>;
  const cred1 = await freeCred();
  const e1: TaskEscrow = await createTaskEscrow({ worker: k1.worker, workerB: k1.workerB, credNumber: cred1, verifierKeys: { verifierA: k1.verifierA, verifierB: k1.verifierB } });
  const s1 = await verifyEscrowStructure(e1.address, e1.publicKeys);
  const hirerKeyOnAccount = Object.values(s1.keys).includes(k1.hirerStandIn.publicKey);
  probe('C1', 'create escrow 1 (4 keys, threshold 4, no hirer key), read it back from the node', { escrow: e1.address, credNumber: cred1, deployTx: e1.txHash, explorer: EXPLORER_TX(e1.txHash), onChain: { accountThreshold: s1.accountThreshold, credentialThreshold: s1.credentialThreshold, keyIndexes: s1.keyIndexes }, publicKeys: e1.publicKeys, matchesDesign: s1.matchesDesign, custodyVersion: s1.custodyVersion, hirerKeyOnAccount, pass: s1.matchesDesign && s1.custodyVersion === 3 && s1.credentialThreshold === 4 && s1.keyIndexes.length === 4 && !hirerKeyOnAccount });
  await ensureAllowListed(e1.address);
  const f1 = await fundEscrow({ from: agentAccount, fromSigners: [agentFunder], escrow: e1.address, micro: WAGE });
  probe('C2', 'fund escrow 1 with the wage (EUDemo)', { fundTx: f1.result.hash, explorer: f1.result.explorer, ok: f1.result.ok, wageMicro: WAGE, pass: f1.result.ok });

  // the worker pre-signs the refund with BOTH keys (in the product: in the worker's browser at accept)
  const taskId1 = `CUSTODY-V3-${stamp.slice(0, 19)}-1`;
  const refund1 = presignedRefundParams({ escrow: e1.address, agentAccount, micro: WAGE, sponsor, deadline: Date.now(), taskId: taskId1, version: 3 });
  const refundDigest1 = await transferDigest(refund1);
  const presigW = await signDigestHex(refundDigest1, k1.worker.signingKey), presigWB = await signDigestHex(refundDigest1, k1.workerB.signingKey);
  ev.presignedRefund1 = { params: refund1, digest: refundDigest1, signedBy: 'worker key (index 0) and worker B key (index 1)', expiresAt: new Date(refund1.expirySec * 1000).toISOString(), expiryMarginDaysAfterNow: Math.round((refund1.expirySec * 1000 - Date.now()) / 86_400_000) };

  const L = (role: Role) => localKeySigner(KEY_INDEX_V3[role], k1[role].signingKey);
  // C3: every 1-, 2- and 3-key subset, honest header and forged-filler header claiming 4
  const subsets: Role[][] = []; for (let m = 1; m < 15; m++) subsets.push(ROLES.filter((_, i) => m & (1 << i)));
  const matrix: any[] = [];
  for (const sub of subsets) {
    const honestP = await prepareTransfer({ sender: e1.address, recipient: teamAccount, micro: WAGE, numSignatures: sub.length });
    const honest = await attempt(honestP, sub.map(L));
    await sleep(400);
    const missing = ROLES.filter(r => !sub.includes(r));
    const claimP = { ...honestP, numSignatures: 4 };
    const claim4 = await attempt(claimP, [...sub.map(L), ...missing.slice(0, 4 - sub.length).map(r => forged(KEY_INDEX_V3[r]))]);
    matrix.push({ keys: sub, indexes: sub.map(r => KEY_INDEX_V3[r]), size: sub.length, honestHeader: honest, claim4WithForgedFillers: claim4, pass: refused(honest) && refused(claim4) });
    await sleep(400);
  }
  probe('C3', 'every 1-, 2- and 3-key subset of the 4 escrow keys tries to pay a team account', { subsets: matrix.length, bySize: { 1: matrix.filter(m => m.size === 1).length, 2: matrix.filter(m => m.size === 2).length, 3: matrix.filter(m => m.size === 3).length }, matrix, pass: matrix.length === 14 && matrix.every(m => m.pass) });

  // C4: the old E4b set. Hirer key + both worker keys + ONE verifier key: the hirer key is not on the account, so any signature "from the hirer" is a signature from a key the account does not know
  const e4 = await prepareTransfer({ sender: e1.address, recipient: teamAccount, micro: WAGE, numSignatures: 4 });
  const hirerAt = (idx: number): KeySigner => localKeySigner(idx, k1.hirerStandIn.signingKey);
  const e4A = await attempt(e4, [L('worker'), L('workerB'), L('verifierA'), hirerAt(3)]); // hirer key where verifier B's key would be
  const e4B = await attempt(e4, [hirerAt(0), L('workerB'), L('verifierA'), L('verifierB')]); // hirer key in place of the worker's key
  const e4C = await attempt(e4, [L('worker'), L('workerB'), L('verifierB'), hirerAt(2)]); // the other verifier
  const e4D = await attempt({ ...e4, numSignatures: 4 }, [L('worker'), L('workerB'), L('verifierA'), hirerAt(4)]); // hirer key at an index the account does not have
  probe('C4', 'the old E4b set (hirer + both worker keys + ONE verifier key) cannot exist: the hirer key is not on the account', { hirerKeyOnAccount, hirerAtVerifierBSlot: e4A, hirerInWorkerSlot: e4B, otherVerifier: e4C, hirerAtIndex4: e4D, pass: !hirerKeyOnAccount && [e4A, e4B, e4C, e4D].every(refused) });

  // C5: the team alone (verifier A + verifier B)
  const team = [L('verifierA'), L('verifierB')];
  const t0 = await prepareTransfer({ sender: e1.address, recipient: teamAccount, micro: WAGE, numSignatures: 2 });
  const c5a = await attempt(t0, team);
  const c5b = await attempt({ ...refund1, recipient: teamAccount }, [...team, { keyIndex: KEY_INDEX_V3.worker, sign: async () => presigW }, { keyIndex: KEY_INDEX_V3.workerB, sign: async () => presigWB }]);
  const c5c = await attempt({ ...refund1, micro: String(WAGE / 2n) }, [...team, { keyIndex: KEY_INDEX_V3.worker, sign: async () => presigW }, { keyIndex: KEY_INDEX_V3.workerB, sign: async () => presigWB }]);
  const c5d = await attempt(refund1, [...team, { keyIndex: KEY_INDEX_V3.worker, sign: async () => presigW }]); // only one of the two pre-signatures: 3 keys
  probe('C5', 'the team alone (verifier A + B): no pre-signatures; pre-signatures but redirected; pre-signatures but another amount; only one pre-signature', { recipient: teamAccount, noPresignatures: c5a, redirectedWithBothPresignatures: c5b, otherAmountWithBothPresignatures: c5c, onlyOnePresignature: c5d, pass: [c5a, c5b, c5c, c5d].every(refused) });

  // C6: the fixed pre-signed refund, completed by the two verifier keys alone (no hirer key, no live worker)
  const before = await getAccountState(agentAccount); const escBefore = await getAccountState(e1.address);
  const c6 = await submitPresignedRefundV3({ params: refund1, workerPresignature: presigW, workerBPresignature: presigWB, verifierA: L('verifierA'), verifierB: L('verifierB') });
  const after = await getAccountState(agentAccount); const esc1 = await getAccountState(e1.address);
  probe('C6', 'the pre-signed no-show refund: 2 worker pre-signatures + verifier A + verifier B, no hirer key', { refundTx: c6.hash, explorer: c6.explorer, ok: c6.ok, memo: refund1.memo, expiresAt: new Date(refund1.expirySec * 1000).toISOString(), hirerEudemoBefore: before.eudemoMicro, hirerEudemoAfter: after.eudemoMicro, escrowEudemoBefore: escBefore.eudemoMicro, escrowEudemoAfter: esc1.eudemoMicro, note: 'every allow-listed testnet account also holds the 100 EUDemo faucet credit, so the checks are the deltas', pass: c6.ok && after.eudemoMicro - before.eudemoMicro === WAGE && escBefore.eudemoMicro - esc1.eudemoMicro === WAGE && refund1.memo === presignedRefundMemoV3(taskId1) });

  // ---------------- escrow 2: release by worker + workerB + both verifiers; afterwards the pre-signed refund is dead
  const k2 = keysFile(`escrow2-${stamp}`, () => ({ worker: newEdKey(), workerB: newEdKey(), verifierA: newEdKey(), verifierB: newEdKey() })) as Record<Role, EdKey>;
  const L2 = (role: Role) => localKeySigner(KEY_INDEX_V3[role], k2[role].signingKey);
  const cred2 = await freeCred([cred1]);
  const e2 = await createTaskEscrow({ worker: k2.worker, workerB: k2.workerB, credNumber: cred2, verifierKeys: { verifierA: k2.verifierA, verifierB: k2.verifierB } });
  const s2 = await verifyEscrowStructure(e2.address, e2.publicKeys);
  await ensureAllowListed(e2.address);
  const f2 = await fundEscrow({ from: agentAccount, fromSigners: [agentFunder], escrow: e2.address, micro: WAGE });
  const refund2 = presignedRefundParams({ escrow: e2.address, agentAccount, micro: WAGE, sponsor, deadline: Date.now(), taskId: `CUSTODY-V3-${stamp.slice(0, 19)}-2`, version: 3 });
  const dg2 = await transferDigest(refund2);
  const pre2W = await signDigestHex(dg2, k2.worker.signingKey), pre2WB = await signDigestHex(dg2, k2.workerB.signingKey);
  const workerPayout = await roleAddress('demoWorker1'); // TEAM DEMO worker payout account (labelled demo)
  await ensureAllowListed(workerPayout);
  const rel = await releaseToWorkerV3({ escrow: e2.address, workerAccount: workerPayout, micro: WAGE, signers: { worker: L2('worker'), workerB: L2('workerB'), verifierA: L2('verifierA'), verifierB: L2('verifierB') } });
  const ss = await (await import('@qhands/chain')).readSignerSet(rel.result.hash);
  probe('C7', 'escrow 2: worker + workerB + verifier A + verifier B release the wage to the worker', { escrow: e2.address, credNumber: cred2, deployTx: e2.txHash, matchesDesign: s2.matchesDesign, fundTx: f2.result.hash, releaseTx: rel.result.hash, explorer: rel.result.explorer, ok: rel.result.ok, recipient: workerPayout, recipientLabel: 'TEAM DEMO worker account', signerSet: ss?.senderKeyIndexes ?? null, pass: s2.matchesDesign && rel.result.ok && JSON.stringify(ss?.senderKeyIndexes) === '[0,1,2,3]' });
  const c8 = await attempt(refund2, [{ keyIndex: 0, sign: async () => pre2W }, { keyIndex: 1, sign: async () => pre2WB }, L2('verifierA'), L2('verifierB')]);
  const c8msg = (c8 as any).message ?? ((c8 as any).rejectReason ?? '');
  probe('C8', 'after the release, the pre-signed refund of escrow 2 is refused (escrow nonce 1 is used)', { result: c8, pass: refused(c8) && /nonce/i.test(String(c8msg)) });

  ev.finishedAt = new Date().toISOString();
  ev.allPass = ev.probes.every((p: any) => p.pass);
  save();
  console.log('evidence', out, 'allPass', ev.allPass);
}
main().then(() => process.exit(0), e => { console.error('FAILED', safeErr(e)); ev.error = safeErr(e); save(); process.exit(1); });
