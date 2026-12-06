import * as sdk from '@concordium/web-sdk';
import { getClient, withRetry } from './client.js';
import { ChainError } from './redact.js';
import { defaultConfig, ChainConfig } from './config.js';
import { CredentialIndexAllocator, CreatedAccount, addressForCredNumber, readKeyStructure } from './accounts.js';
import { seedIdentitySecrets, type IdentitySecrets } from './identity.js';
import { EdKey, KeySigner, fixedSigner, localKeySigner, newEdKey } from './keys.js';
import { SubmitCtx, TransferParams, TxResult, buildMultiSig, prepareTransfer, submitTransfer, transferDigest, verifyKeySig } from './tx.js';
import { payEUDemo } from './plt.js';

/**
 * Per-task escrow = a native Concordium account with 4 credential keys and credential threshold 3.
 *
 *   index 0 agent      index 1 worker      index 2 verifierA      index 3 verifierB
 *
 * Any 3 keys can sign; no 2 keys can. Every 3-subset contains at least one verifier key (only 2 keys are not verifiers),
 * so agent + worker alone can never move funds, and the service (which holds both verifier keys) can never move funds alone.
 * The release policy "verifierA AND verifierB AND worker" (or "... AND agent" for a refund) is enforced by the service,
 * the protocol only guarantees "at least one verifier key and 3 keys in total".
 */
export const KEY_INDEX = { agent: 0, worker: 1, verifierA: 2, verifierB: 3 } as const;
export type EscrowRole = keyof typeof KEY_INDEX;
export const ESCROW_THRESHOLD = 3;

/**
 * Custody v2 (tasks posted from 5 Dec 2026): 5 keys, credential threshold 4.
 *
 *   index 0 agent   index 1 worker   index 2 verifierA   index 3 verifierB   index 4 workerB (the worker's second key)
 *
 * The team holds agent + verifierA + verifierB = 3 keys, below the threshold of 4, so the team alone cannot move the wage.
 * Every 4-subset contains at least one verifier key (only 3 keys are not verifier keys), and at least one worker key
 * (only 3 keys are not worker keys). Release = worker + workerB + verifierA + verifierB.
 * The no-show refund works without the absent worker: at accept the worker pre-signs, with key 1, exactly one transfer
 * (escrow nonce 1, the whole wage, recipient = the hirer's account). agent + verifierA + verifierB + that pre-signature = 4.
 * A signature covers one transaction digest, so the pre-signature cannot be reused for any other recipient, amount or nonce.
 */
export const KEY_INDEX_V2 = { agent: 0, worker: 1, verifierA: 2, verifierB: 3, workerB: 4 } as const;
export type EscrowRoleV2 = keyof typeof KEY_INDEX_V2;
export const ESCROW_THRESHOLD_V2 = 4;
/**
 * Custody v3 (tasks posted from 6 Dec 2026): the hirer's key is NOT on the escrow. 4 keys, credential threshold 4 of 4.
 *
 *   index 0 worker   index 1 workerB (the worker's second key)   index 2 verifierA   index 3 verifierB
 *
 * Indexes are contiguous on purpose: the SDK's credential-deployment serializer numbers signatures by position.
 * Release = worker + workerB + verifierA + verifierB (live). Refund (no-show) = the two worker pre-signatures made at accept
 * (key 0 AND key 1, over the same fixed transfer) + verifierA + verifierB after attest_refund. No hirer key is needed, so the
 * hosted sweeper completes the refund by itself. Hirer + worker + one verifier is at most 3 keys: the E4b set no longer exists.
 */
export const KEY_INDEX_V3 = { worker: 0, workerB: 1, verifierA: 2, verifierB: 3 } as const;
export type EscrowRoleV3 = keyof typeof KEY_INDEX_V3;
export const ESCROW_THRESHOLD_V3 = 4;
export type CustodyVersion = 1 | 2 | 3;
/** Memo of the pre-signed no-show refund of a custody v3 escrow. */
export const PRESIGNED_REFUND_MEMO_PREFIX_V3 = 'QHR3:';
export const presignedRefundMemoV3 = (taskId: string) => `${PRESIGNED_REFUND_MEMO_PREFIX_V3}${taskId}`;
export const presignedRefundMemoFor = (v: 2 | 3, taskId: string) => (v === 3 ? presignedRefundMemoV3(taskId) : presignedRefundMemo(taskId));
/** Memo of the worker-pre-signed no-show refund (v2). Fixed at accept, so it cannot carry the later attest tx hash. */
export const PRESIGNED_REFUND_MEMO_PREFIX = 'QHR2:';
export const presignedRefundMemo = (taskId: string) => `${PRESIGNED_REFUND_MEMO_PREFIX}${taskId}`;
/** The pre-signed refund stays valid this long after the task deadline (the node has no upper bound on expiry; only "expired" is refused). */
export const PRESIGNED_REFUND_VALID_DAYS_AFTER_DEADLINE = 45;

/** `agent` is absent in custody v3 (the hirer holds no escrow key); `workerB` is present in v2 and v3. */
export interface EscrowPublicKeys { agent?: string; worker: string; verifierA: string; verifierB: string; /** v2 and v3 */ workerB?: string }
export const custodyVersionOf = (k: Pick<EscrowPublicKeys, 'agent' | 'workerB'>): CustodyVersion => (!k.agent ? 3 : k.workerB ? 2 : 1);
export const thresholdFor = (v: CustodyVersion) => (v === 2 ? ESCROW_THRESHOLD_V2 : v === 3 ? ESCROW_THRESHOLD_V3 : ESCROW_THRESHOLD);
export const keyCountFor = (v: CustodyVersion) => (v === 2 ? 5 : 4);
/** Key index of every role, per custody version. */
export const keyIndexFor = (v: CustodyVersion): Record<string, number> => (v === 3 ? KEY_INDEX_V3 : v === 2 ? KEY_INDEX_V2 : KEY_INDEX);
const orderedKeys = (k: EscrowPublicKeys): string[] => (!k.agent ? [k.worker, k.workerB!, k.verifierA, k.verifierB] : k.workerB ? [k.agent, k.worker, k.verifierA, k.verifierB, k.workerB] : [k.agent, k.worker, k.verifierA, k.verifierB]);

export interface PreparedEscrow {
  identity: number;
  credNumber: number;
  address: string;
  credId: string;
  publicKeys: EscrowPublicKeys;
  /** Digest that the agent key and the worker key (and both verifier keys) must sign. */
  digestHex: string;
  /** serialized credential payload, needed to submit (opaque, contains no private key) */
  payloadJson: string;
  expirySec: number;
}

const bigintReplacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? { $bigint: v.toString() } : v);
const bigintReviver = (_k: string, v: any) => (v && typeof v === 'object' && '$bigint' in v ? BigInt(v.$bigint) : v);

/**
 * Step 1 of escrow creation. Only PUBLIC keys of agent and worker are needed here, but both must sign the deployment digest
 * in step 2 (the chain requires every key of a new credential to sign it), which proves they hold the keys.
 */
export async function prepareTaskEscrow(o: { /** absent in custody v3 (no hirer key on the escrow) */ agentPublicKey?: string; workerPublicKey: string; /** custody v2 and v3: the worker's second key */ workerPublicKeyB?: string; verifierA: Pick<EdKey, 'publicKey'>; verifierB: Pick<EdKey, 'publicKey'>; credNumber: number; cfg?: ChainConfig; ttlMinutes?: number; secrets?: IdentitySecrets }): Promise<PreparedEscrow> {
  const cfg = o.cfg ?? defaultConfig();
  const client = getClient();
  const cp = await withRetry(() => client.getCryptographicParameters(), { label: 'cryptoParams' });
  const ips = await withRetry(async () => { const r = await fetch('https://wallet-proxy.testnet.concordium.com/v1/ip_info'); if (!r.ok) throw new Error('ip_info ' + r.status); return r.json() as Promise<any[]>; }, { label: 'ip_info' });
  const ip = ips.find(x => x.ipInfo.ipIdentity === 0);
  if (!ip) throw new Error('identity provider 0 not found');
  const sec = o.secrets ?? seedIdentitySecrets(cfg);
  const identity = sec.identity;
  const attributeRandomness = sec.attributeRandomness(o.credNumber);
  const expiry = sdk.TransactionExpiry.futureMinutes(o.ttlMinutes ?? 30);
  if (!o.agentPublicKey && !o.workerPublicKeyB) throw new Error('a custody v3 escrow (no hirer key) needs both worker keys');
  const publicKeys: EscrowPublicKeys = { ...(o.agentPublicKey ? { agent: o.agentPublicKey } : {}), worker: o.workerPublicKey, verifierA: o.verifierA.publicKey, verifierB: o.verifierB.publicKey, ...(o.workerPublicKeyB ? { workerB: o.workerPublicKeyB } : {}) };
  const ordered = orderedKeys(publicKeys);
  const version = custodyVersionOf(publicKeys);
  if (new Set(ordered).size !== ordered.length) throw new Error(`escrow keys must be ${ordered.length} distinct keys`);
  const payload = sdk.createCredentialPayloadNoSeed({
    ipInfo: ip.ipInfo, globalContext: cp, arsInfos: ip.arsInfos, idObject: sec.idObject as any, revealedAttributes: [], credNumber: o.credNumber,
    idCredSec: sec.idCredSec, prfKey: sec.prfKey,
    sigRetrievelRandomness: sec.sigBlinding,
    credentialPublicKeys: { keys: Object.fromEntries(ordered.map((k, i) => [i, { schemeId: 'Ed25519', verifyKey: k }])), threshold: thresholdFor(version) },
    attributeRandomness,
  } as any, expiry);
  const digestHex = Buffer.from((sdk as any).getCredentialDeploymentSignDigest(payload)).toString('hex');
  const address = sdk.getAccountAddress(payload.unsignedCdi.credId).address;
  return {
    identity, credNumber: o.credNumber, address, credId: payload.unsignedCdi.credId, publicKeys, digestHex,
    payloadJson: JSON.stringify({ ...payload, expiry: Number(expiry.expiryEpochSeconds) }, bigintReplacer), expirySec: Number(expiry.expiryEpochSeconds),
  };
}

/** Step 2: every key signs `digestHex` (4 in v1, 5 in v2), in key index order, then deploy. */
export async function submitTaskEscrow(prep: PreparedEscrow, sigs: { agent?: string; worker: string; verifierA: string; verifierB: string; workerB?: string }): Promise<CreatedAccount> {
  const structural = verifyEscrowPayload(prep, {});
  if (!structural.ok) throw new Error('escrow payload refused before submission: ' + structural.reason);
  const ver = custodyVersionOf(prep.publicKeys), v2 = ver === 2;
  const roles = Object.keys(keyIndexFor(ver)) as EscrowRoleV2[];
  for (const role of roles) {
    if (!(sigs as Record<string, string | undefined>)[role] || !verifyKeySig(prep.digestHex, (sigs as Record<string, string>)[role]!, prep.publicKeys[role]!)) throw new Error(`invalid ${role} signature over the deployment digest`);
  }
  const parsed = JSON.parse(prep.payloadJson, bigintReviver);
  const expiry = sdk.TransactionExpiry.fromEpochSeconds(BigInt(prep.expirySec));
  const payload = { ...parsed, expiry };
  const t0 = Date.now();
  try {
    const h = await getClient().sendCredentialDeploymentTransaction(sdk.serializeCredentialDeploymentPayload(ver === 3 ? [sigs.worker, sigs.workerB!, sigs.verifierA, sigs.verifierB] : v2 ? [sigs.agent!, sigs.worker, sigs.verifierA, sigs.verifierB, sigs.workerB!] : [sigs.agent!, sigs.worker, sigs.verifierA, sigs.verifierB], payload), expiry);
    await getClient().waitForTransactionFinalization(h, 150_000);
    return { address: prep.address, credId: prep.credId, credNumber: prep.credNumber, identity: prep.identity, txHash: h.toString(), ms: Date.now() - t0 };
  } catch (e) { throw new ChainError(e); }
}

export interface TaskEscrow extends CreatedAccount {
  publicKeys: EscrowPublicKeys;
  /** Service-held keys. Persist these only in a private, git-ignored store. */
  verifierKeys: { verifierA: EdKey; verifierB: EdKey };
}

/**
 * Convenience for tests and single-process demos: caller supplies the full agent and worker keys.
 * In the API the agent and worker sign the digest on their own side (prepareTaskEscrow / submitTaskEscrow).
 */
export async function createTaskEscrow(o: { /** omit for custody v3 (requires workerB) */ agent?: EdKey; worker: EdKey; workerB?: EdKey; allocator?: CredentialIndexAllocator; credNumber?: number; cfg?: ChainConfig; verifierKeys?: { verifierA: EdKey; verifierB: EdKey } }): Promise<TaskEscrow> {
  const verifierKeys = o.verifierKeys ?? { verifierA: newEdKey(), verifierB: newEdKey() };
  const credNumber = o.credNumber ?? await o.allocator!.allocate();
  const prep = await prepareTaskEscrow({ ...(o.agent ? { agentPublicKey: o.agent.publicKey } : {}), workerPublicKey: o.worker.publicKey, ...(o.workerB ? { workerPublicKeyB: o.workerB.publicKey } : {}), verifierA: verifierKeys.verifierA, verifierB: verifierKeys.verifierB, credNumber, cfg: o.cfg });
  const sign = async (k: EdKey) => (await sdk.getSignature(Buffer.from(prep.digestHex, "hex") as any, k.signingKey)).toString('hex');
  const created = await submitTaskEscrow(prep, { ...(o.agent ? { agent: await sign(o.agent) } : {}), worker: await sign(o.worker), verifierA: await sign(verifierKeys.verifierA), verifierB: await sign(verifierKeys.verifierB), ...(o.workerB ? { workerB: await sign(o.workerB) } : {}) });
  return { ...created, publicKeys: prep.publicKeys, verifierKeys };
}

/** Reads the key structure from the chain and checks it is exactly what the design promises. */
export async function verifyEscrowStructure(address: string, expected: EscrowPublicKeys) {
  const s = await readKeyStructure(address);
  return { ...s, ...escrowStructureMatches(s, expected) };
}
/** Pure check of a read key structure against the design of its custody version. */
export function escrowStructureMatches(s: { accountThreshold?: number; credentialThreshold: number; keyIndexes: number[]; keys: Record<number, string> }, expected: EscrowPublicKeys): { matchesDesign: boolean; custodyVersion: CustodyVersion } {
  const v = custodyVersionOf(expected);
  const idx = keyIndexFor(v);
  const okKeys = s.keyIndexes.length === keyCountFor(v) && (Object.keys(idx) as EscrowRoleV2[]).every(r => s.keys[idx[r]!] === expected[r]);
  return { custodyVersion: v, matchesDesign: (s.accountThreshold ?? 1) === 1 && s.credentialThreshold === thresholdFor(v) && okKeys };
}

/** The agent funds the escrow with EUDemo. Sponsored, so the funder may hold 0 CCD. The escrow must already be allow-listed. */
export async function fundEscrow(o: { from: string; fromSigners: KeySigner[]; escrow: string; micro: bigint }, ctx: SubmitCtx = {}) {
  return payEUDemo({ sender: o.from, recipient: o.escrow, micro: o.micro, signers: o.fromSigners }, ctx);
}

export interface KeyHolder { signingKey: string }
export interface ReleaseSigners { verifierA: KeySigner; verifierB: KeySigner; worker: KeySigner }
export interface RefundSigners { verifierA: KeySigner; verifierB: KeySigner; agent: KeySigner }

/** verifierA + verifierB + worker -> the wage goes to the worker's payout account. */
export async function releaseToWorker(o: { escrow: string; workerAccount: string; micro: bigint; signers: ReleaseSigners }, ctx: SubmitCtx = {}) {
  return payEUDemo({ sender: o.escrow, recipient: o.workerAccount, micro: o.micro, signers: [o.signers.verifierA, o.signers.verifierB, o.signers.worker] }, ctx);
}
/** verifierA + verifierB + agent -> the wage goes back to the agent's account. */
export async function refundToAgent(o: { escrow: string; agentAccount: string; micro: bigint; signers: RefundSigners }, ctx: SubmitCtx = {}) {
  return payEUDemo({ sender: o.escrow, recipient: o.agentAccount, micro: o.micro, signers: [o.signers.verifierA, o.signers.verifierB, o.signers.agent] }, ctx);
}

/** Custody v2 release: worker + workerB + verifierA + verifierB -> the worker's payout account. */
export interface ReleaseSignersV2 extends ReleaseSigners { workerB: KeySigner }
export async function releaseToWorkerV2(o: { escrow: string; workerAccount: string; micro: bigint; memo?: string; signers: ReleaseSignersV2 }, ctx: SubmitCtx = {}) {
  const params = await prepareTransfer({ sender: o.escrow, recipient: o.workerAccount, micro: o.micro, numSignatures: 4, ...(o.memo ? { memo: o.memo } : {}) });
  return { params, result: await submitTransfer(params, [o.signers.verifierA, o.signers.verifierB, o.signers.worker, o.signers.workerB], ctx) };
}

/**
 * Custody v2: the exact no-show refund the worker pre-signs at accept. Deterministic, so every party can rebuild it and check the digest.
 * nonce 1 = the escrow's first outgoing transaction (funding is incoming and does not use the escrow's nonce).
 */
export function presignedRefundParams(o: { escrow: string; agentAccount: string; micro: bigint | string; sponsor: string; deadline: string | number; taskId: string; /** 3 = custody v3 (memo QHR3:, signed by both worker keys); default 2 */ version?: 2 | 3 }): TransferParams {
  const deadlineSec = Math.floor((typeof o.deadline === 'number' ? o.deadline : Date.parse(o.deadline)) / 1000);
  if (!Number.isFinite(deadlineSec)) throw new Error('invalid deadline');
  return {
    sender: o.escrow, recipient: o.agentAccount, micro: String(o.micro), nonce: '1',
    expirySec: deadlineSec + PRESIGNED_REFUND_VALID_DAYS_AFTER_DEADLINE * 86_400, numSignatures: 4, sponsor: o.sponsor, memo: presignedRefundMemoFor(o.version ?? 2, o.taskId),
  };
}

/** Worker-side check before pre-signing the refund: it must be exactly the refund to the hirer, nothing else. */
export async function verifyPresignedRefund(p: TransferParams, digestHex: string, expected: { escrow: string; agentAccount: string; micro: string; taskId: string; sponsor?: string; version?: 2 | 3 }): Promise<{ ok: boolean; reason?: string }> {
  if (p.sender !== expected.escrow) return { ok: false, reason: 'sender is not this task\'s escrow' };
  if (p.recipient !== expected.agentAccount) return { ok: false, reason: 'recipient is not the hirer\'s account' };
  if (String(p.micro) !== String(expected.micro)) return { ok: false, reason: 'amount is not the wage' };
  if (String(p.nonce) !== '1') return { ok: false, reason: 'nonce must be 1 (the escrow\'s first outgoing transaction)' };
  if (p.numSignatures !== 4) return { ok: false, reason: 'a v2 escrow transfer carries exactly 4 signatures' };
  if (p.memo !== presignedRefundMemoFor(expected.version ?? 2, expected.taskId)) return { ok: false, reason: 'memo is not the refund memo of this task' };
  if (expected.sponsor && p.sponsor !== expected.sponsor) return { ok: false, reason: 'sponsor differs' };
  return (await transferDigest(p)) === digestHex.toLowerCase() ? { ok: true } : { ok: false, reason: 'digest does not match the refund parameters' };
}

/** Custody v2 refund: agent + verifierA + verifierB + the worker's pre-signature over exactly these params. */
export async function submitPresignedRefund(o: { params: TransferParams; workerPresignature: string; signers: RefundSigners }, ctx: SubmitCtx = {}) {
  const digest = await transferDigest(o.params);
  return submitTransfer(o.params, [o.signers.verifierA, o.signers.verifierB, o.signers.agent, fixedSigner(KEY_INDEX_V2.worker, o.workerPresignature, digest)], ctx);
}

/**
 * Custody v3 refund: the two worker pre-signatures (key 0 and key 1, both made at accept over exactly these params) + verifierA + verifierB.
 * Nobody else is needed: no hirer key, no live worker.
 */
export async function submitPresignedRefundV3(o: { params: TransferParams; workerPresignature: string; workerBPresignature: string; verifierA: KeySigner; verifierB: KeySigner }, ctx: SubmitCtx = {}) {
  const digest = await transferDigest(o.params);
  return submitTransfer(o.params, [fixedSigner(KEY_INDEX_V3.worker, o.workerPresignature, digest), fixedSigner(KEY_INDEX_V3.workerB, o.workerBPresignature, digest), o.verifierA, o.verifierB], ctx);
}
/** Custody v3 release: worker + workerB (live) + verifierA + verifierB. */
export async function releaseToWorkerV3(o: { escrow: string; workerAccount: string; micro: bigint; memo?: string; signers: { worker: KeySigner; workerB: KeySigner; verifierA: KeySigner; verifierB: KeySigner } }, ctx: SubmitCtx = {}) {
  const params = await prepareTransfer({ sender: o.escrow, recipient: o.workerAccount, micro: o.micro, numSignatures: 4, ...(o.memo ? { memo: o.memo } : {}) });
  return { params, result: await submitTransfer(params, [o.signers.worker, o.signers.workerB, o.signers.verifierA, o.signers.verifierB], ctx) };
}

export { localKeySigner, prepareTransfer, submitTransfer, transferDigest, buildMultiSig };
export type { TransferParams, TxResult };

/**
 * Client-side check before signing an escrow deployment: recompute the digest from the payload and confirm the credential
 * really has the expected keys in the expected order and threshold (v1: 4 keys, threshold 3; v2: 5 keys, threshold 4). Stops a service from getting a signature on a different account.
 */
export function verifyEscrowPayload(prep: PreparedEscrow, expected: Partial<EscrowPublicKeys>, opts: { /** the custody version the caller requires (a v3 worker refuses a payload that still carries a hirer key) */ version?: CustodyVersion } = {}): { ok: boolean; reason?: string } {
  try {
    const parsed = JSON.parse(prep.payloadJson, bigintReviver);
    const payload = { ...parsed, expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(prep.expirySec)) };
    const digest = Buffer.from((sdk as any).getCredentialDeploymentSignDigest(payload)).toString('hex');
    if (digest !== prep.digestHex) return { ok: false, reason: 'digest does not match the payload' };
    const cpk = payload.unsignedCdi?.credentialPublicKeys;
    // the version is what the caller expects (a worker that announced two keys expects v2); otherwise what the announcement says
    const announced = custodyVersionOf(prep.publicKeys);
    if (opts.version && opts.version !== announced) return { ok: false, reason: `expected a custody v${opts.version} escrow, the announced keys are custody v${announced}` };
    if (announced === 3 && !prep.publicKeys.workerB) return { ok: false, reason: 'a custody v3 escrow needs both worker keys' };
    const v: CustodyVersion = !opts.version && expected.workerB && announced === 1 ? 2 : announced;
    if (!opts.version && expected.workerB && !prep.publicKeys.workerB) return { ok: false, reason: 'expected a custody v2 escrow (5 keys, threshold 4)' };
    if (!opts.version && expected.workerB && announced === 1) return { ok: false, reason: 'expected a custody v2 escrow (5 keys, threshold 4)' };
    const th = thresholdFor(v);
    if (!cpk || cpk.threshold !== th) return { ok: false, reason: `credential threshold is ${cpk?.threshold}, expected ${th}` };
    const idx = keyIndexFor(v);
    if (v === 3 && (expected as { agent?: string }).agent) return { ok: false, reason: 'a custody v3 escrow has no hirer key' };
    for (const r of Object.keys(idx) as EscrowRoleV2[]) {
      const k = cpk.keys?.[idx[r]!];
      if (!k || k.verifyKey !== prep.publicKeys[r]) return { ok: false, reason: `key ${idx[r]} (${r}) in the payload differs from the announced public keys` };
      if (expected[r] && expected[r] !== k.verifyKey) return { ok: false, reason: `${r} key is not the expected key` };
    }
    if (Object.keys(cpk.keys).length !== keyCountFor(v)) return { ok: false, reason: `credential does not have exactly ${keyCountFor(v)} keys` };
    const addr = sdk.getAccountAddress(payload.unsignedCdi.credId).address;
    if (addr !== prep.address) return { ok: false, reason: 'announced escrow address does not match the credential' };
    return { ok: true };
  } catch (e) { return { ok: false, reason: 'payload could not be verified: ' + safeErr(e) }; }
}
import { safeErr } from './redact.js';
