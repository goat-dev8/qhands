import {
  CredentialIndexAllocator, SponsorBudget, newEdKey, prepareTaskEscrow, submitTaskEscrow, ensureAllowListed, isAllowListed, prepareTransfer, transferDigest, submitTransfer,
  anchorData, readAnchor, getAccountState, verifyControlOnChain, readTransfer, readSignerSet, readKeyStructure, seedKeySigner, addressForCredNumber, checkBadge,
} from './chain-imports.js';
import { whoIsBehind } from '@qhands/chain';
import type { FactoryClient } from './factory-client.js';
import type { ChainPort as CP, RegistryPort as RP, PolicyPort as PP } from './ports.js';
import { ROLE_CRED, IDENTITY, preparePolicyCall, policyCallDigest, submitPolicyCall, viewTask, viewWorker, readPolicyTx, viewConfig, policyCall, POLICY, sponsorPolicyCallForWallet, waitPolicyTx } from '@qhands/chain';
import { fixedSigner } from '@qhands/chain';
import { sponsorAccount } from '@qhands/chain';

/** Registry metadata key that holds sha256 of the agent's ML-DSA-65 public key (Q1). */
export const PQ_KEY_METADATA = 'qhands.pq_key_sha256';

/** Production adapter: every method calls the Concordium testnet through @qhands/chain. */
export function createRealChain(o: { budget?: SponsorBudget; anchorCred?: number; factory?: FactoryClient } = {}): CP & { anchorAccount(): Promise<string> } {
  const allocator = o.factory ? undefined : new CredentialIndexAllocator();
  const factory = o.factory;
  const anchorCred = o.anchorCred ?? Number(process.env.HANDS_ANCHOR_CRED ?? ROLE_CRED.anchor);
  const anchorSigner = seedKeySigner(IDENTITY, anchorCred);
  let anchorAddr: string | undefined;
  const anchorAccount = async () => (anchorAddr ??= (await addressForCredNumber(IDENTITY, anchorCred)).address);
  return {
    anchorAccount,
    // hosted: the isolated escrow factory hands out one index per task and prepares the credential; this process never holds identity secrets
    allocateCredNumber: async taskId => { if (factory) { if (!taskId) throw new Error('a task id is required to reserve an escrow'); return (await factory.reserve(taskId)).credNumber; } return allocator!.allocate(); },
    newKey: newEdKey,
    verifyControl: (a, m, sig) => verifyControlOnChain(a, m, sig as never),
    prepareEscrow: x => factory
      ? factory.prepare({ taskId: x.taskId ?? '', credNumber: x.credNumber, publicKeys: { ...(x.agentPublicKey ? { agent: x.agentPublicKey } : {}), worker: x.workerPublicKey, verifierA: x.verifierA.publicKey, verifierB: x.verifierB.publicKey, ...(x.workerPublicKeyB ? { workerB: x.workerPublicKeyB } : {}) } })
      : prepareTaskEscrow(x),
    submitEscrow: (p, s) => submitTaskEscrow(p, s),
    sponsorAddress: async () => (await sponsorAccount()).address,
    ensureAllowListed: async a => ({ alreadyListed: (await ensureAllowListed(a)).alreadyListed }),
    isAllowListed,
    prepareTransfer: x => prepareTransfer(x),
    transferDigest,
    submitTransfer: (p, signers, ctx) => submitTransfer(p, signers, { budget: o.budget, ...ctx }),
    anchor: async (sha, ctx) => { const r = await anchorData({ sender: await anchorAccount(), signers: [anchorSigner], sha256hex: sha }, { budget: o.budget, ...ctx }); return { tx: r.tx, dataHex: r.dataHex }; },
    anchorRaw: async (dataHex, ctx) => { const r = await anchorData({ sender: await anchorAccount(), signers: [anchorSigner], rawDataHex: dataHex }, { budget: o.budget, ...ctx }); return { tx: r.tx, dataHex: r.dataHex }; },
    readAnchor,
    accountState: getAccountState,
    readTransfer,
    readSignerSet,
    escrowAddressFor: async n => (factory ? (factory.addressOf(n) ?? (() => { throw new Error('escrow address unknown: reserve the index first'); })()) : (await addressForCredNumber(IDENTITY, n)).address),
    readEscrowStructure: async a => { const s = await readKeyStructure(a); return { accountThreshold: s.accountThreshold, credentialThreshold: s.credentialThreshold, keyIndexes: s.keyIndexes, keys: s.keys, ccdMicro: s.ccdMicro }; },
  };
}

export function createRealRegistry(): RP {
  return { checkBadge: t => checkBadge(t, { pqKeyMetadataKey: PQ_KEY_METADATA }), whoIsBehind: t => whoIsBehind(t, { pqKeyMetadataKey: PQ_KEY_METADATA }) };
}

/** The deployed qhands_policy contract from config/deployment.json on testnet. Sponsored calls are signed remotely by the account owners. */
export function createRealPolicy(o: { budget?: SponsorBudget } = {}): PP {
  void o;
  return {
    prepareCall: x => preparePolicyCall({ sender: x.sender, method: x.method, param: Buffer.from(x.paramHex, 'hex') }),
    digest: policyCallDigest,
    submit: (p, sig, digest) => submitPolicyCall(p, [fixedSigner(0, sig, digest)]),
    preflight: async x => { const r = await policyCall.dryRun(x.method, Buffer.from(x.paramHex, 'hex'), x.sender); return { ok: r.ok, reject: r.reject }; },
    viewTask, viewWorker, readTx: readPolicyTx, sponsorForWallet: p => sponsorPolicyCallForWallet(p), waitTx: h => waitPolicyTx(h),
    verifierAccount: async () => (await viewConfig()).verifier,
  };
}
export const POLICY_CONTRACT = POLICY;
