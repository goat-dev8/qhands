import {
  CredentialIndexAllocator, createTaskEscrow, verifyEscrowStructure, ensureAllowListed, fundEscrow, getAccountState, seedKeySigner, addressForCredNumber,
  releaseToWorker, refundToAgent, localKeySigner, newEdKey, createAccount, KEY_INDEX, buildTransfer, prepareTransfer, buildMultiSig, accountSignerFrom,
  getClient, safeErr, ChainError, formatEUDemo, SponsorBudget, sponsorSigner, type TaskEscrow, type EdKey, type KeySigner, type EscrowRole, type SubmitCtx,
  type TransferParams,
} from '@qhands/chain';
import * as sdk from '@concordium/web-sdk';
import { readSignerSet } from '@qhands/chain';
import type { Evidence } from './evidence.js';

export interface World {
  allocator: CredentialIndexAllocator;
  agentAccount: string; agentSigner: KeySigner;           // funds wages, receives refunds, holds 0 CCD
  ctx: SubmitCtx;
  keys: { agent: EdKey; worker: EdKey };
  escrow1?: TaskEscrow;
  worker?: { address: string; signer: KeySigner; txHash: string };
  fundTx1?: string;
  e5?: { fundTx: string; releaseTx: string; amountMicro: string };
}

const ROLES: EscrowRole[] = ['agent', 'worker', 'verifierA', 'verifierB'];
const signerFor = (e: TaskEscrow, keys: { agent: EdKey; worker: EdKey }, role: EscrowRole): KeySigner =>
  localKeySigner(KEY_INDEX[role], role === 'agent' ? keys.agent.signingKey : role === 'worker' ? keys.worker.signingKey : e.verifierKeys[role].signingKey);

/** Tries to move funds out of the escrow with a given signer subset. Expected: the node rejects it before broadcast. */
export async function attemptSpend(e: TaskEscrow, recipient: string, roles: EscrowRole[], keys: World['keys'], claimedSignatures?: number): Promise<{ roles: EscrowRole[]; claimed: number; outcome: 'rejected_by_node' | 'ACCEPTED' | 'local_error'; message: string; txHash?: string; sponsorCostMicro?: string }> {
  const signers = roles.map(r => signerFor(e, keys, r));
  const claimed = claimedSignatures ?? roles.length;
  const params = await prepareTransfer({ sender: e.address, recipient, micro: 10_000n, numSignatures: claimed });
  try {
    const signed = await sdk.Transaction.sponsor((await sdk.Transaction.sign(buildTransfer(params), accountSignerFrom(signers))) as any, sponsorSigner());
    try {
      const h = await getClient().sendTransaction(sdk.Transaction.finalize(signed));
      await getClient().waitForTransactionFinalization(h, 120_000);
      const { summarizeTx } = await import('@qhands/chain');
      const r = await summarizeTx(h.toString());
      return { roles, claimed, outcome: 'ACCEPTED', message: 'node accepted the transaction', txHash: h.toString(), sponsorCostMicro: r.sponsorCostMicro };
    } catch (err) {
      const ce = new ChainError(err);
      return { roles, claimed, outcome: 'rejected_by_node', message: `${ce.kind} ${ce.code ?? ''} ${ce.message}`.slice(0, 200) };
    }
  } catch (err) {
    return { roles, claimed, outcome: 'local_error', message: safeErr(err) };
  }
}

const pairs = (a: EscrowRole[]) => a.flatMap((x, i) => a.slice(i + 1).map(y => [x, y] as EscrowRole[]));

export async function runEscrowProbes(ev: Evidence, w: World): Promise<void> {
  // ---- E1
  await ev.probe('E1', 'Create 4-key, threshold-3 escrow account', 'A native account can be created at credential deployment with keys [agent, worker, verifierA, verifierB], credential threshold 3, account threshold 1, for 0 CCD.', async p => {
    const t0 = Date.now();
    const e = await createTaskEscrow({ agent: w.keys.agent, worker: w.keys.worker, allocator: w.allocator });
    w.escrow1 = e;
    const s = await verifyEscrowStructure(e.address, e.publicKeys);
    await p.hash('credential deployment: escrow 1 (4 keys, threshold 3)', e.txHash);
    p.detail.escrow = e.address; p.detail.credNumber = e.credNumber; p.detail.createTx = e.txHash; p.detail.createExplorer = `https://ccdexplorer.io/testnet/transaction/${e.txHash}`;
    p.detail.onChain = { accountThreshold: s.accountThreshold, credentialThreshold: s.credentialThreshold, keyIndexes: s.keyIndexes, ccdMicro: s.ccdMicro };
    p.detail.createMs = e.ms; p.detail.totalMs = Date.now() - t0;
    p.check('node accepted threshold 3 with 4 keys', true);
    p.check('on chain: credential threshold is 3', s.credentialThreshold === 3, s.credentialThreshold);
    p.check('on chain: account threshold is 1', s.accountThreshold === 1, s.accountThreshold);
    p.check('on chain: 4 key indexes 0..3', s.keyIndexes.join(',') === '0,1,2,3', s.keyIndexes);
    p.check('on chain: public keys equal to the intended [agent, worker, verifierA, verifierB]', s.matchesDesign);
    p.check('account holds 0 CCD', s.ccdMicro === '0', s.ccdMicro);
    // setup for later probes: allow-list + fund the wage
    const al = await ensureAllowListed(e.address);
    p.detail.allowList = al;
    const fund = await fundEscrow({ from: w.agentAccount, fromSigners: [w.agentSigner], escrow: e.address, micro: 1_500_000n }, w.ctx);
    p.tx('fund escrow 1.5 EUDemo from agent account (sponsored)', fund.result);
    p.detail.fundTx = fund.result.hash; w.fundTx1 = fund.result.hash;
    p.check('funding tx finalized without reject', fund.result.ok, fund.result.rejectReason);
    const st = await getAccountState(e.address);
    p.detail.escrowEUDemoAfterFunding = formatEUDemo(st.eudemoMicro) + ' (includes 100 EUDemo credited by the testnet faucet when allow-listing)';
    p.check('escrow is allow-listed', st.allowListed);
  });
  const e = w.escrow1;
  if (!e) { for (const id of ['E2', 'E3', 'E4', 'E4b', 'E5']) ev.probes.push({ id, title: 'skipped, E1 failed', claim: '', status: 'skipped', detail: {}, txs: [], ms: 0 }); return; }

  // ---- E2
  await ev.probe('E2', 'Every single-key transfer is rejected (4 keys)', 'No single key of the escrow can move funds.', async p => {
    const rows = [];
    for (const r of ROLES) {
      const honest = await attemptSpend(e, w.agentAccount, [r], w.keys);
      const claim3 = await attemptSpend(e, w.agentAccount, [r], w.keys, 3);
      rows.push({ key: r, honest, claimed3: claim3 });
      p.check(`${r} alone (header 1 signature) rejected by node`, honest.outcome === 'rejected_by_node', honest);
      p.check(`${r} alone (header claims 3 signatures) not accepted`, claim3.outcome !== 'ACCEPTED', claim3);
    }
    p.detail.attempts = rows;
  });

  // ---- E3
  await ev.probe('E3', 'Every 2-key pair is rejected (all 6 pairs)', 'No pair of keys, in any combination, can move funds.', async p => {
    const rows = [];
    for (const pair of pairs(ROLES)) {
      const honest = await attemptSpend(e, w.agentAccount, pair, w.keys);
      const claim3 = await attemptSpend(e, w.agentAccount, pair, w.keys, 3);
      rows.push({ pair: pair.join('+'), honest, claimed3: claim3 });
      p.check(`${pair.join('+')} rejected by node`, honest.outcome === 'rejected_by_node', honest);
      p.check(`${pair.join('+')} (header claims 3) not accepted`, claim3.outcome !== 'ACCEPTED', claim3);
    }
    p.detail.pairCount = rows.length; p.detail.attempts = rows;
    p.check('exactly 6 pairs tested', rows.length === 6);
  });

  // ---- E4
  await ev.probe('E4', 'Agent + worker without the verifier is rejected (fix for the FEAS H3 hole)', 'In the 2-of-3 design agent+worker released funds without the verifier (tx c6ab45ed...). With 4 keys at threshold 3 they cannot.', async p => {
    const honest = await attemptSpend(e, w.agentAccount, ['agent', 'worker'], w.keys);
    const claim3 = await attemptSpend(e, w.agentAccount, ['agent', 'worker'], w.keys, 3);
    p.detail.honest = honest; p.detail.claimed3 = claim3;
    p.check('agent+worker rejected by node', honest.outcome === 'rejected_by_node', honest);
    p.check('agent+worker (header claims 3) not accepted', claim3.outcome !== 'ACCEPTED', claim3);
  });

  // ---- E4b (informational design finding)
  await ev.probe('E4b', 'DESIGN FINDING: agent + worker + ONE verifier key is valid at protocol level', 'Threshold 3 of 4 means every valid set contains at least one verifier key, but NOT both. "verifierA AND verifierB" is service policy, not a protocol rule.', async p => {
    const r = await attemptSpend(e, w.agentAccount, ['agent', 'worker', 'verifierA'], w.keys);
    p.detail.attempt = r;
    // This probe documents behaviour. It passes when the observed behaviour equals the prediction (accepted), and fails if the node rejects (prediction wrong).
    p.check('prediction: 3 keys incl. exactly one verifier key is accepted by the node', r.outcome === 'ACCEPTED', r);
    if (r.txHash) p.tx('agent+worker+verifierA moves 0.01 EUDemo back to the agent account', { hash: r.txHash, explorer: '', status: 'finalized', type: 'tokenUpdate', ok: true, rejectReason: null, senderCostMicro: '0', sponsorCostMicro: r.sponsorCostMicro ?? '0', ms: 0 });
  });

  // ---- E5
  await ev.probe('E5', 'Release: verifierA + verifierB + worker pays the worker, who holds 0 CCD, fee sponsored', 'The wage lands in the worker account with 3 signatures; neither the worker nor the escrow pays any CCD.', async p => {
    const credNumber = await w.allocator.allocate();
    const wk = newEdKey();
    const wa = await createAccount({ credNumber, keys: [wk], threshold: 1 });
    w.worker = { address: wa.address, signer: localKeySigner(0, wk.signingKey), txHash: wa.txHash };
    p.detail.workerAccount = wa.address; p.detail.workerCreateTx = wa.txHash;
    await p.hash('credential deployment: worker payout account (1 key)', wa.txHash);
    const al = await ensureAllowListed(wa.address);
    p.detail.workerAllowList = al;
    const before = await getAccountState(wa.address);
    const eBefore = await getAccountState(e.address);
    const rel = await releaseToWorker({ escrow: e.address, workerAccount: wa.address, micro: 1_500_000n, signers: { verifierA: signerFor(e, w.keys, 'verifierA'), verifierB: signerFor(e, w.keys, 'verifierB'), worker: signerFor(e, w.keys, 'worker') } }, w.ctx);
    p.tx('release 1.5 EUDemo escrow -> worker (verifierA + verifierB + worker)', rel.result);
    w.e5 = { fundTx: w.fundTx1 as string, releaseTx: rel.result.hash, amountMicro: '1500000' };
    const after = await getAccountState(wa.address);
    const eAfter = await getAccountState(e.address);
    p.detail.worker = { ccdBefore: before.ccdMicro.toString(), ccdAfter: after.ccdMicro.toString(), eudemoBefore: formatEUDemo(before.eudemoMicro), eudemoAfter: formatEUDemo(after.eudemoMicro) };
    p.detail.escrow = { eudemoBefore: formatEUDemo(eBefore.eudemoMicro), eudemoAfter: formatEUDemo(eAfter.eudemoMicro), ccd: eAfter.ccdMicro.toString() };
    p.detail.senderCostMicro = rel.result.senderCostMicro; p.detail.sponsorCostMicro = rel.result.sponsorCostMicro;
    p.check('release tx finalized with no reject reason', rel.result.ok, rel.result.rejectReason);
    const ss = await readSignerSet(rel.result.hash); p.detail.signerSetFromChain = ss;
    p.check('chain-read sender signer set is exactly keys 1,2,3 (worker, verifierA, verifierB)', ss?.senderKeyIndexes.join(',') === '1,2,3', ss);
    p.check('worker gained exactly 1.5 EUDemo', after.eudemoMicro - before.eudemoMicro === 1_500_000n, p.detail.worker);
    p.check('worker holds 0 CCD before and after', before.ccdMicro === 0n && after.ccdMicro === 0n, p.detail.worker);
    p.check('escrow holds 0 CCD (it never paid a fee)', eAfter.ccdMicro === 0n);
    p.check('sender cost is 0 and the sponsor paid the fee', rel.result.senderCostMicro === '0' && BigInt(rel.result.sponsorCostMicro) > 0n, { sender: rel.result.senderCostMicro, sponsor: rel.result.sponsorCostMicro });
  });
}

export async function runRefundProbe(ev: Evidence, w: World): Promise<void> {
  await ev.probe('E6', 'Refund: verifierA + verifierB + agent returns the wage on a second escrow', 'A different escrow, funded and then refunded to the agent, with the same 3-signature rule.', async p => {
    const e2 = await createTaskEscrow({ agent: w.keys.agent, worker: newEdKey(), allocator: w.allocator });
    p.detail.escrow2 = e2.address; p.detail.createTx = e2.txHash;
    await p.hash('credential deployment: escrow 2 (4 keys, threshold 3)', e2.txHash);
    // the worker key of escrow 2 is unused here; agent keys are shared with escrow 1 for brevity of the harness
    const st = await verifyEscrowStructure(e2.address, e2.publicKeys);
    p.check('escrow 2 structure matches design', st.matchesDesign);
    await ensureAllowListed(e2.address);
    const fund = await fundEscrow({ from: w.agentAccount, fromSigners: [w.agentSigner], escrow: e2.address, micro: 1_000_000n }, w.ctx);
    p.tx('fund escrow 2 with 1.0 EUDemo', fund.result);
    const a0 = await getAccountState(w.agentAccount);
    const ref = await refundToAgent({ escrow: e2.address, agentAccount: w.agentAccount, micro: 1_000_000n, signers: {
      verifierA: localKeySigner(KEY_INDEX.verifierA, e2.verifierKeys.verifierA.signingKey), verifierB: localKeySigner(KEY_INDEX.verifierB, e2.verifierKeys.verifierB.signingKey), agent: localKeySigner(KEY_INDEX.agent, w.keys.agent.signingKey) } }, w.ctx);
    p.tx('refund 1.0 EUDemo escrow 2 -> agent account (verifierA + verifierB + agent)', ref.result);
    const a1 = await getAccountState(w.agentAccount);
    p.detail.agentEUDemo = { before: formatEUDemo(a0.eudemoMicro), after: formatEUDemo(a1.eudemoMicro) };
    p.check('refund tx finalized with no reject', ref.result.ok, ref.result.rejectReason);
    const ss = await readSignerSet(ref.result.hash); p.detail.signerSetFromChain = ss;
    p.check('chain-read sender signer set is exactly keys 0,2,3 (agent, verifierA, verifierB)', ss?.senderKeyIndexes.join(',') === '0,2,3', ss);
    p.check('agent account received exactly 1.0 EUDemo', a1.eudemoMicro - a0.eudemoMicro === 1_000_000n, p.detail.agentEUDemo);
    // negative control on the same escrow: the worker cannot take it with verifier-less pairs
    const e2keys = { agent: w.keys.agent, worker: { signingKey: '', publicKey: '' } as EdKey };
    p.detail.note = 'rejection of pairs is covered by E2/E3/E4 on escrow 1, same structure verified on chain here';
    void e2keys;
  });
}

import { generateHybridKeys, hybridSign, hybridVerify, envelopeHash, canonicalBytes, ReceiptSchema, pqKeyHash, type Receipt } from '@qhands/receipt';
import { anchorData, readAnchor, anchorFromHash } from '@qhands/chain';

export async function runAnchorProbe(ev: Evidence, w: World): Promise<void> {
  await ev.probe('E7', 'Receipt anchor: sponsored RegisterData, readback matches', 'A hybrid-signed receipt for the E5 payout is anchored as "HND1"+sha256 and read back from the chain; a bogus hash does not match.', async p => {
    if (!w.e5 || !w.worker || !w.escrow1) throw new Error('E5 did not complete, no release to receipt');
    const keys = generateHybridKeys();
    const receipt: Receipt = ReceiptSchema.parse({
      v: 1, type: 'hands-receipt', network: 'concordium-testnet', taskId: 'E7-' + Date.now(), agentToken: '0', agentAccount: w.agentAccount, workerAccount: w.worker.address, escrowAccount: w.escrow1.address,
      asset: 'EUDemo', amountMicro: w.e5.amountMicro, decimals: 6, nonceWord: 'e7-harness', proofPlaintextSha256: null, proofCiphertextSha256: null, fundTx: w.e5.fundTx, releaseTx: w.e5.releaseTx,
      releaseKeyIndexes: [1, 2, 3], verdict: 'approved', decidedAt: new Date().toISOString(), signerPqKeyHash: pqKeyHash(keys.mldsa65.publicKey) });
    const env = hybridSign(receipt, keys);
    p.check('hybrid envelope verifies (Ed25519 AND ML-DSA-65)', hybridVerify(env, { mldsa65PkSha256: receipt.signerPqKeyHash }));
    const hash = envelopeHash(env);
    const a = await anchorData({ sender: w.agentAccount, signers: [w.agentSigner], sha256hex: hash }, w.ctx);
    p.tx('anchor receipt hash (RegisterData, sponsored)', a.tx);
    p.detail.receiptSha256 = hash; p.detail.anchorDataHex = a.dataHex;
    p.check('anchor tx finalized with no reject', a.tx.ok, a.tx.rejectReason);
    const rb = await readAnchor(a.tx.hash, anchorFromHash(hash).toString('hex'));
    p.detail.readback = rb;
    p.check('chain readback found DataRegistered', rb.found);
    p.check('chain data equals "HND1"+sha256(envelope)', rb.matches, rb.dataHex);
    p.check('chain data starts with HND1 (48 4e 44 31)', (rb.dataHex ?? '').startsWith('484e4431'));
    // bogus control: another hash must NOT match the chain record
    const bogus = await readAnchor(a.tx.hash, anchorFromHash('00'.repeat(32)).toString('hex'));
    p.check('bogus-hash control does not match', bogus.found && !bogus.matches);
    // tampered receipt control
    const t = JSON.parse(JSON.stringify(env)); t.receipt.amountMicro = '150000000';
    p.check('tampered receipt fails verification and hashes differently', !hybridVerify(t) && envelopeHash(t) !== hash);
    p.detail.envelopeBytes = Buffer.from(canonicalBytes(env)).length;
  });
}
