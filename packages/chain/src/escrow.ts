import * as sdk from '@concordium/web-sdk';
import { getClient, withRetry } from './client.js';
import { ChainError } from './redact.js';
import { defaultConfig, ChainConfig } from './config.js';
import { CredentialIndexAllocator, CreatedAccount, addressForCredNumber, readKeyStructure } from './accounts.js';
import { seedIdentitySecrets, type IdentitySecrets } from './identity.js';
import { EdKey, KeySigner, localKeySigner, newEdKey } from './keys.js';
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

export interface EscrowPublicKeys { agent: string; worker: string; verifierA: string; verifierB: string }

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
export async function prepareTaskEscrow(o: { agentPublicKey: string; workerPublicKey: string; verifierA: Pick<EdKey, 'publicKey'>; verifierB: Pick<EdKey, 'publicKey'>; credNumber: number; cfg?: ChainConfig; ttlMinutes?: number; secrets?: IdentitySecrets }): Promise<PreparedEscrow> {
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
  const publicKeys: EscrowPublicKeys = { agent: o.agentPublicKey, worker: o.workerPublicKey, verifierA: o.verifierA.publicKey, verifierB: o.verifierB.publicKey };
  const ordered = [publicKeys.agent, publicKeys.worker, publicKeys.verifierA, publicKeys.verifierB];
  if (new Set(ordered).size !== 4) throw new Error('escrow keys must be 4 distinct keys');
  const payload = sdk.createCredentialPayloadNoSeed({
    ipInfo: ip.ipInfo, globalContext: cp, arsInfos: ip.arsInfos, idObject: sec.idObject as any, revealedAttributes: [], credNumber: o.credNumber,
    idCredSec: sec.idCredSec, prfKey: sec.prfKey,
    sigRetrievelRandomness: sec.sigBlinding,
    credentialPublicKeys: { keys: Object.fromEntries(ordered.map((k, i) => [i, { schemeId: 'Ed25519', verifyKey: k }])), threshold: ESCROW_THRESHOLD },
    attributeRandomness,
  } as any, expiry);
  const digestHex = Buffer.from((sdk as any).getCredentialDeploymentSignDigest(payload)).toString('hex');
  const address = sdk.getAccountAddress(payload.unsignedCdi.credId).address;
  return {
    identity, credNumber: o.credNumber, address, credId: payload.unsignedCdi.credId, publicKeys, digestHex,
    payloadJson: JSON.stringify({ ...payload, expiry: Number(expiry.expiryEpochSeconds) }, bigintReplacer), expirySec: Number(expiry.expiryEpochSeconds),
  };
}

/** Step 2: all four signatures over `digestHex`, in key index order, then deploy. */
export async function submitTaskEscrow(prep: PreparedEscrow, sigs: { agent: string; worker: string; verifierA: string; verifierB: string }): Promise<CreatedAccount> {
  const structural = verifyEscrowPayload(prep, {});
  if (!structural.ok) throw new Error('escrow payload refused before submission: ' + structural.reason);
  for (const role of Object.keys(KEY_INDEX) as EscrowRole[]) {
    if (!verifyKeySig(prep.digestHex, sigs[role], prep.publicKeys[role])) throw new Error(`invalid ${role} signature over the deployment digest`);
  }
  const parsed = JSON.parse(prep.payloadJson, bigintReviver);
  const expiry = sdk.TransactionExpiry.fromEpochSeconds(BigInt(prep.expirySec));
  const payload = { ...parsed, expiry };
  const t0 = Date.now();
  try {
    const h = await getClient().sendCredentialDeploymentTransaction(sdk.serializeCredentialDeploymentPayload([sigs.agent, sigs.worker, sigs.verifierA, sigs.verifierB], payload), expiry);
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
export async function createTaskEscrow(o: { agent: EdKey; worker: EdKey; allocator: CredentialIndexAllocator; cfg?: ChainConfig; verifierKeys?: { verifierA: EdKey; verifierB: EdKey } }): Promise<TaskEscrow> {
  const verifierKeys = o.verifierKeys ?? { verifierA: newEdKey(), verifierB: newEdKey() };
  const credNumber = await o.allocator.allocate();
  const prep = await prepareTaskEscrow({ agentPublicKey: o.agent.publicKey, workerPublicKey: o.worker.publicKey, verifierA: verifierKeys.verifierA, verifierB: verifierKeys.verifierB, credNumber, cfg: o.cfg });
  const sign = async (k: EdKey) => (await sdk.getSignature(Buffer.from(prep.digestHex, "hex") as any, k.signingKey)).toString('hex');
  const created = await submitTaskEscrow(prep, { agent: await sign(o.agent), worker: await sign(o.worker), verifierA: await sign(verifierKeys.verifierA), verifierB: await sign(verifierKeys.verifierB) });
  return { ...created, publicKeys: prep.publicKeys, verifierKeys };
}

/** Reads the key structure from the chain and checks it is exactly what the design promises. */
export async function verifyEscrowStructure(address: string, expected: EscrowPublicKeys) {
  const s = await readKeyStructure(address);
  const okKeys = s.keyIndexes.length === 4 && (Object.keys(KEY_INDEX) as EscrowRole[]).every(r => s.keys[KEY_INDEX[r]] === expected[r]);
  return { ...s, matchesDesign: s.accountThreshold === 1 && s.credentialThreshold === ESCROW_THRESHOLD && okKeys };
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

export { localKeySigner, prepareTransfer, submitTransfer, transferDigest, buildMultiSig };
export type { TransferParams, TxResult };

/**
 * Client-side check before signing an escrow deployment: recompute the digest from the payload and confirm the credential
 * really has the 4 expected keys in the expected order and threshold 3. Stops a service from getting a signature on a different account.
 */
export function verifyEscrowPayload(prep: PreparedEscrow, expected: Partial<EscrowPublicKeys>): { ok: boolean; reason?: string } {
  try {
    const parsed = JSON.parse(prep.payloadJson, bigintReviver);
    const payload = { ...parsed, expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(prep.expirySec)) };
    const digest = Buffer.from((sdk as any).getCredentialDeploymentSignDigest(payload)).toString('hex');
    if (digest !== prep.digestHex) return { ok: false, reason: 'digest does not match the payload' };
    const cpk = payload.unsignedCdi?.credentialPublicKeys;
    if (!cpk || cpk.threshold !== ESCROW_THRESHOLD) return { ok: false, reason: `credential threshold is ${cpk?.threshold}, expected ${ESCROW_THRESHOLD}` };
    const order: EscrowRole[] = ['agent', 'worker', 'verifierA', 'verifierB'];
    for (const r of order) {
      const k = cpk.keys?.[KEY_INDEX[r]];
      if (!k || k.verifyKey !== prep.publicKeys[r]) return { ok: false, reason: `key ${KEY_INDEX[r]} (${r}) in the payload differs from the announced public keys` };
      if (expected[r] && expected[r] !== k.verifyKey) return { ok: false, reason: `${r} key is not the expected key` };
    }
    if (Object.keys(cpk.keys).length !== 4) return { ok: false, reason: 'credential does not have exactly 4 keys' };
    const addr = sdk.getAccountAddress(payload.unsignedCdi.credId).address;
    if (addr !== prep.address) return { ok: false, reason: 'announced escrow address does not match the credential' };
    return { ok: true };
  } catch (e) { return { ok: false, reason: 'payload could not be verified: ' + safeErr(e) }; }
}
import { safeErr } from './redact.js';
