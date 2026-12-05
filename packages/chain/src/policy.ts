import { createHash } from 'node:crypto';
import * as sdk from '@concordium/web-sdk';
import { getClient, withRetry } from './client.js';
import { ChainError } from './redact.js';
import { EXPLORER_TX, defaultConfig, ChainConfig, REPO_ROOT } from './config.js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { KeySigner, accountSignerFrom } from './keys.js';
import { sponsorAccount, sponsorSigner } from './sponsor.js';
import { seedKeySigner, addressForCredNumber } from './accounts.js';
import { ROLE_CRED, IDENTITY } from './roles.js';

/** qhands_policy on testnet. Source of truth for task facts. */
function loadDeployment(): { index: bigint; subindex: bigint; moduleRef: string } {
  const f = process.env.QHANDS_DEPLOYMENT ?? resolve(REPO_ROOT, 'config/deployment.json');
  if (!existsSync(f)) return { index: 0n, subindex: 0n, moduleRef: '' };
  const j = JSON.parse(readFileSync(f, 'utf8'));
  // QHANDS_POLICY_INSTANCE=a2a selects the A2A instance (config/deployment.json `a2a`, with accept_as_agent); the default stays the previous instance.
  if (process.env.QHANDS_POLICY_INSTANCE === 'a2a' && j.a2a?.contract) return { index: BigInt(j.a2a.contract.index), subindex: BigInt(j.a2a.contract.subindex), moduleRef: j.a2a.module?.ref ?? '' };
  return { index: BigInt(j.contract?.index ?? 0), subindex: BigInt(j.contract?.subindex ?? 0), moduleRef: j.module?.ref ?? '' };
}
/** The gowe-deployed contract; address read from config/deployment.json (public facts only). Index 0 means "not deployed yet". */
export const POLICY = { ...loadDeployment(), name: 'qhands_policy' } as const;
/** VAA placeholder of the labelled DEV demo worker records (no real Verify & Access audit record behind it). */
export const DEMO_VAA = '3b926168ba57215f9e1571848727d658fa07704235e2b9bd4fa89b4a89aad8d4';
/** Every qhands_policy instance this deployment knows (config/deployment.json: `contract` = <13225,0>, `a2a.contract` = <13232,0>). Calls to any other address are refused. */
export const POLICY_INSTANCES: string[] = (() => {
  const f = process.env.QHANDS_DEPLOYMENT ?? resolve(REPO_ROOT, 'config/deployment.json');
  if (!existsSync(f)) return [];
  const j = JSON.parse(readFileSync(f, 'utf8')); const out: string[] = [];
  for (const c of [j.contract, j.a2a?.contract]) if (c?.index) out.push(`<${c.index},${c.subindex ?? 0}>`);
  return out;
})();
/** The instance new tasks (and new worker records) go to: POLICY (QHANDS_POLICY_INSTANCE=a2a selects <13232,0>). */
export const CURRENT_POLICY_INSTANCE = `<${POLICY.index},${POLICY.subindex}>`;
const policyCtx = new AsyncLocalStorage<string>();
export function parseInstance(i: string): { index: bigint; subindex: bigint } {
  const m = /^<(\d+),(\d+)>$/.exec(i); if (!m) throw new Error('bad policy instance ' + i);
  if (POLICY_INSTANCES.length && !POLICY_INSTANCES.includes(i)) throw new Error(`policy instance ${i} is not one of ${POLICY_INSTANCES.join(', ')}`);
  return { index: BigInt(m[1]), subindex: BigInt(m[2]) };
}
/** Runs fn with every policy read/call pointed at `instance` (a task's own instance). Unknown instances throw. */
export function withPolicyInstance<T>(instance: string | null | undefined, fn: () => T): T { if (!instance) return fn(); parseInstance(instance); return policyCtx.run(instance, fn); }
export const currentPolicyInstance = () => policyCtx.getStore() ?? CURRENT_POLICY_INSTANCE;
export const policyAddress = () => { const a = parseInstance(currentPolicyInstance()); return sdk.ContractAddress.create(a.index, a.subindex); };

/** Reject codes of the contract, indexed by -code (frozen order, README of qhands_policy). */
export const POLICY_ERRORS: Record<number, string> = {
  1: 'ParseError', 2: 'NotAdmin', 3: 'NotVerifier', 4: 'NotWorker', 5: 'SenderNotAccount', 6: 'SameRole', 7: 'Paused', 8: 'InvalidParam',
  9: 'AgentNotFound', 10: 'AgentNotActive', 11: 'NotAgentController', 12: 'RegistryCallFailed', 13: 'WorkerNotVerified', 14: 'WorkerExpired',
  15: 'WrongResidence', 16: 'SelfDealing', 17: 'PastDeadline', 18: 'BadStatus', 19: 'TaskNotFound', 20: 'WorkerNotFound', 21: 'RefundNotDue',
  22: 'AlreadyCommitted', 23: 'BlindFull', 24: 'RevealTooEarly', 25: 'NoCommit', 26: 'BadReveal', 27: 'AlreadyRevealed',
  28: 'SelfDealingToken', 29: 'SelfDealingOwner',
};

// ---- parameter serialisation (matches the contract's Serial impls) ----
const u64 = (n: bigint | number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const acct = (a: string) => Buffer.from(sdk.AccountAddress.fromBase58(a).decodedAddress);
const h32 = (s: string) => { const b = Buffer.from(s, 'hex'); if (b.length !== 32) throw new Error('need 32 bytes (64 hex chars)'); return b; };
const ctry = (c: string) => { if (!/^[A-Z0-9]{2}$/.test(c)) throw new Error('country must be 2 ASCII chars'); return Buffer.from(c, 'ascii'); };

export const policyParams = {
  recordWorker: (o: { worker: string; vaaTx: string; expiresMs: number; residence: string }) => Buffer.concat([acct(o.worker), h32(o.vaaTx), u64(o.expiresMs), ctry(o.residence)]),
  postTask: (o: { agentToken: string | bigint; escrow: string; wage: string | bigint; deadlineMs: number; country: string }) => Buffer.concat([u64(BigInt(o.agentToken)), acct(o.escrow), u64(BigInt(o.wage)), u64(o.deadlineMs), ctry(o.country)]),
  taskId: (id: string | bigint) => u64(BigInt(id)),
  acceptAsAgent: (o: { taskId: string | bigint; workerToken: string | bigint }) => Buffer.concat([u64(BigInt(o.taskId)), u64(BigInt(o.workerToken))]),
  submitProof: (o: { taskId: string | bigint; proofHash: string }) => Buffer.concat([u64(BigInt(o.taskId)), h32(o.proofHash)]),
  attestRefund: (o: { taskId: string | bigint; disputeForAgent: boolean }) => Buffer.concat([u64(BigInt(o.taskId)), Buffer.from([o.disputeForAgent ? 1 : 0])]),
};

// ---- views (dry-run invokeContract, no transaction) ----
export type PolicyStatus = 'Posted' | 'Accepted' | 'ProofSubmitted' | 'Released' | 'Refunded';
export interface PolicyTask { agentToken: string; agentAccount: string; escrow: string; wage: string; deadlineMs: number; country: string; worker: string | null; status: PolicyStatus; proofHash: string | null; blind: boolean; workerToken: string | null }
export interface PolicyWorker { vaaTx: string; expiresMs: number; residence: string }
export type PolicyRead<T> = { ok: true; value: T } | { ok: false; reject: string | null; error?: string };

export function parsePolicyTask(b: Buffer): PolicyTask {
  let p = 0; const rd = (n: number) => { const s = b.subarray(p, p + n); p += n; return s; };
  const agentToken = rd(8).readBigUInt64LE().toString();
  const agentAccount = sdk.AccountAddress.fromBuffer(rd(32) as any).address;
  const escrow = sdk.AccountAddress.fromBuffer(rd(32) as any).address;
  const wage = rd(8).readBigUInt64LE().toString();
  const deadlineMs = Number(rd(8).readBigUInt64LE());
  const country = rd(2).toString('ascii');
  const worker = rd(1)[0] ? sdk.AccountAddress.fromBuffer(rd(32) as any).address : null;
  const status = (['Posted', 'Accepted', 'ProofSubmitted', 'Released', 'Refunded'] as const)[rd(1)[0]];
  const proofHash = rd(1)[0] ? rd(32).toString('hex') : null;
  const blind = rd(1)[0] === 1;
  // the A2A instance appends worker_token after the blind option; it is read only when blind is None (the agent path never uses blind)
  const workerToken = !blind && b.length - p >= 9 && rd(1)[0] === 1 ? rd(8).readBigUInt64LE().toString() : null;
  return { agentToken, agentAccount, escrow, wage, deadlineMs, country, worker, status, proofHash, blind, workerToken };
}
export function parsePolicyWorker(b: Buffer): PolicyWorker {
  return { vaaTx: b.subarray(0, 32).toString('hex'), expiresMs: Number(b.readBigUInt64LE(32)), residence: b.subarray(40, 42).toString('ascii') };
}

async function dryRun(method: string, param: Buffer, invoker?: string, pinFinal = false): Promise<{ ok: boolean; value?: Buffer; reject: string | null; block?: string }> {
  // pinFinal: read at the LAST FINALIZED block (its hash is returned), never at a block that could still be rolled back. Verifier B always reads this way.
  const block = pinFinal ? (await withRetry(() => getClient().getConsensusStatus(), { label: 'consensusStatus' })).lastFinalizedBlock : undefined;
  const res: any = await withRetry(() => getClient().invokeContract({
    invoker: invoker ? sdk.AccountAddress.fromBase58(invoker) : undefined, contract: policyAddress(), method: sdk.ReceiveName.fromString(`${POLICY.name}.${method}`),
    parameter: sdk.Parameter.fromBuffer(param as any), energy: sdk.Energy.create(100000n),
  } as any, block), { label: 'invokeContract' });
  const blockHex = block ? String(sdk.BlockHash.toHexString(block)) : undefined;
  if (res.tag === 'success') return { ok: true, value: Buffer.from(res.returnValue?.buffer ?? []), reject: null, block: blockHex };
  const code = res.reason?.rejectReason;
  return { ok: false, block: blockHex, reject: typeof code === 'number' ? POLICY_ERRORS[-code] ?? String(code) : JSON.stringify(res.reason ?? {}, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 160) };
}
export async function viewTask(id: string | bigint): Promise<PolicyRead<PolicyTask>> {
  try { const r = await dryRun('view_task', policyParams.taskId(id)); return r.ok ? { ok: true, value: parsePolicyTask(r.value!) } : { ok: false, reject: r.reject }; } catch (e) { return { ok: false, reject: null, error: new ChainError(e).message }; }
}
export async function viewWorker(account: string): Promise<PolicyRead<PolicyWorker>> {
  try { const r = await dryRun('view_worker', acct(account)); return r.ok ? { ok: true, value: parsePolicyWorker(r.value!) } : { ok: false, reject: r.reject }; } catch (e) { return { ok: false, reject: null, error: new ChainError(e).message }; }
}
export async function viewConfig(): Promise<{ registry: string; admin: string; verifier: string; paused: boolean; nextTaskId: string }> {
  const r = await dryRun('view_config', Buffer.alloc(0));
  if (!r.ok) throw new Error('view_config rejected: ' + r.reject);
  const b = r.value!;
  return { registry: `<${b.readBigUInt64LE(0)},${b.readBigUInt64LE(8)}>`, admin: sdk.AccountAddress.fromBuffer(b.subarray(16, 48) as any).address, verifier: sdk.AccountAddress.fromBuffer(b.subarray(48, 80) as any).address, paused: b[80] === 1, nextTaskId: b.readBigUInt64LE(81).toString() };
}

/** view_task / view_config read at the last FINALIZED block (verifier B). `block` is the hash of the block the answer comes from. */
export async function viewTaskFinal(id: string | bigint): Promise<PolicyRead<PolicyTask> & { block?: string }> {
  try { const r = await dryRun('view_task', policyParams.taskId(id), undefined, true); return r.ok ? { ok: true, value: parsePolicyTask(r.value!), block: r.block } : { ok: false, reject: r.reject, block: r.block }; } catch (e) { return { ok: false, reject: null, error: new ChainError(e).message }; }
}
export async function viewConfigFinal(): Promise<{ verifier: string; paused: boolean; block?: string }> {
  const r = await dryRun('view_config', Buffer.alloc(0), undefined, true);
  if (!r.ok) throw new Error('view_config rejected: ' + r.reject);
  const b = r.value!;
  return { verifier: sdk.AccountAddress.fromBuffer(b.subarray(48, 80) as any).address, paused: b[80] === 1, block: r.block };
}

// ---- transactions ----
/** Everything that fixes an updateContract transaction. A remote signer can recompute the digest from these fields. */
export interface PolicyCallParams {
  sender: string; method: string; paramHex: string; nonce: string; expirySec: number; energy: string;
  /** sponsor account (fee payer) or null when the sender pays its own fee (the verifier) */
  sponsor: string | null;
  /** the policy instance "<index,subindex>" (part of the digest); absent = the current instance */
  contract?: string;
}
export const DEFAULT_ENERGY = 10_000n;

export async function preparePolicyCall(o: { sender: string; method: string; param: Buffer; ttlMinutes?: number; sponsored?: boolean; energy?: bigint; cfg?: ChainConfig }): Promise<PolicyCallParams> {
  const n = await withRetry(() => getClient().getNextAccountNonce(sdk.AccountAddress.fromBase58(o.sender)), { label: 'nonce' });
  const sp = o.sponsored === false ? null : (await sponsorAccount(o.cfg)).address;
  return { sender: o.sender, method: o.method, paramHex: o.param.toString('hex'), nonce: n.nonce.toString(), expirySec: Math.floor(Date.now() / 1000) + 60 * (o.ttlMinutes ?? 20), energy: String(o.energy ?? DEFAULT_ENERGY), sponsor: sp, contract: currentPolicyInstance() };
}

export function buildPolicyCall(p: PolicyCallParams) {
  const at = p.contract ? parseInstance(p.contract) : null;
  const b = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: at ? sdk.ContractAddress.create(at.index, at.subindex) : policyAddress(), receiveName: sdk.ReceiveName.fromString(`${POLICY.name}.${p.method}`), message: sdk.Parameter.fromBuffer(Buffer.from(p.paramHex, "hex") as any) }, sdk.Energy.create(BigInt(p.energy)))
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(p.sender), nonce: sdk.SequenceNumber.create(BigInt(p.nonce)), expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(p.expirySec)) });
  return p.sponsor ? b.addMultiSig(1n).addSponsor(sdk.AccountAddress.fromBase58(p.sponsor)).build() : b.build();
}

/** The 32-byte digest the sender key must sign. */
export async function policyCallDigest(p: PolicyCallParams): Promise<string> {
  let d: Uint8Array | undefined;
  try { await sdk.Transaction.sign(buildPolicyCall(p) as any, { getSignatureCount: () => 1n, sign: async (dg: Buffer) => { d = dg; throw new Error('captured'); } } as any); } catch (e) { if (!d) throw e; }
  return Buffer.from(d!).toString('hex');
}

export interface PolicyTx {
  hash: string; explorer: string; ok: boolean; reject: string | null; sender: string; method: string | null; paramHex: string | null;
  events: string[]; /** decoded Event tags */ costMicro: string; sponsorCostMicro: string; ms: number;
  /** the policy instance "<index,subindex>" that emitted the update (null when rejected or not a policy update) */
  contract?: string | null;
}
const microOf = (v: any): string => (v == null ? '0' : typeof v === 'object' && v.microCcdAmount !== undefined ? String(v.microCcdAmount) : /^\d+$/.test(String(v)) ? String(v) : '0');
const addr = (a: any) => String(a?.address ?? a ?? '');

/** Reads a finalized transaction on the policy contract from the chain (works for sponsored and plain shapes). */
export async function readPolicyTx(hash: string): Promise<PolicyTx> {
  const item: any = await withRetry(() => getClient().getBlockItemStatus(sdk.TransactionHash.fromHexString(hash)), { label: 'blockItemStatus' });
  const s = item.outcome?.summary ?? {};
  const rr = s.rejectReason;
  const code = rr?.rejectReason;
  const reject = rr ? (typeof code === 'number' ? POLICY_ERRORS[-code] ?? String(code) : JSON.stringify(rr, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 160)) : null;
  const known = POLICY_INSTANCES.length ? POLICY_INSTANCES : [CURRENT_POLICY_INSTANCE];
  const mine = (e: any) => e?.tag === 'Updated' && known.includes(`<${e.address?.index},${e.address?.subindex}>`);
  const upd = [...(s.events ?? [])].reverse().find(mine);
  const evs: string[] = (upd?.events ?? []).map((e: any) => String(e?.hex ?? e));
  const method = upd?.receiveName ? String(upd.receiveName).replace(`${POLICY.name}.`, '') : (rr?.receiveName ? String(rr.receiveName).replace(`${POLICY.name}.`, '') : null);
  const paramHex = upd?.message ? String(upd.message?.hex ?? upd.message) : (rr?.parameter ? String(rr.parameter?.hex ?? rr.parameter) : null);
  return { hash, explorer: EXPLORER_TX(hash), ok: item.status === 'finalized' && !rr && String(s.type ?? s.transactionType) !== 'failed', reject, sender: addr(s.sender), method, paramHex, events: evs, costMicro: microOf(s.cost), sponsorCostMicro: microOf(s.sponsor?.cost), ms: 0, contract: upd ? `<${upd.address.index},${upd.address.subindex}>` : null };
}

/** The task id announced by a TaskPosted event (tag 3). */
export function taskIdFromEvents(events: string[]): string | null {
  for (const e of events) { const b = Buffer.from(e, 'hex'); if (b[0] === 3 && b.length >= 9) return b.readBigUInt64LE(1).toString(); }
  return null;
}

/**
 * Wallet path: the sponsor signs FIRST and the result goes to the user's Concordium Browser Wallet (sendSponsoredTransaction),
 * which adds the sender signature and submits. The sponsor only pays the fee of this exact transaction (sender, nonce, expiry, payload).
 */
export async function sponsorPolicyCallForWallet(p: PolicyCallParams, cfg: ChainConfig = defaultConfig()): Promise<string> {
  if (!p.sponsor) throw new Error('the call is not sponsored');
  const signed = await sdk.Transaction.sponsor(buildPolicyCall(p) as any, sponsorSigner(cfg));
  return sdk.Transaction.toJSONString(signed as any);
}
/** Waits for a transaction someone else sent (e.g. the user's wallet), then reads it like readPolicyTx. */
export async function waitPolicyTx(hash: string, timeoutMs = 120_000): Promise<PolicyTx> {
  await getClient().waitForTransactionFinalization(sdk.TransactionHash.fromHexString(hash), timeoutMs);
  return readPolicyTx(hash);
}

/** Signs (sender keys, plus the sponsor when the call is sponsored), sends, waits for finalization and reads the outcome. A contract reject is returned (ok=false, reject=name), not thrown. */
export async function submitPolicyCall(p: PolicyCallParams, signers: KeySigner[], cfg: ChainConfig = defaultConfig()): Promise<PolicyTx> {
  const tx: any = buildPolicyCall(p);
  const t0 = Date.now();
  try {
    let final: any;
    if (p.sponsor) {
      const signed = await sdk.Transaction.sponsor((await sdk.Transaction.sign(tx, accountSignerFrom(signers))) as any, sponsorSigner(cfg));
      final = sdk.Transaction.finalize(signed);
    } else {
      final = sdk.Transaction.finalize((await sdk.Transaction.sign(tx, accountSignerFrom(signers))) as any);
    }
    const h = await getClient().sendTransaction(final);
    await getClient().waitForTransactionFinalization(h, 180_000);
    const r = await readPolicyTx(h.toString()); r.ms = Date.now() - t0;
    return r;
  } catch (e) { throw e instanceof ChainError ? e : new ChainError(e); }
}

/** The verifier policy account: single-key gowe seed account (role policyVerifier), the `verifier` role of the deployed contract. */
export async function policyVerifierActor(cred = Number(process.env.HANDS_POLICY_VERIFIER_CRED ?? ROLE_CRED.policyVerifier)) {
  return { address: (await addressForCredNumber(IDENTITY, cred)).address, signer: seedKeySigner(IDENTITY, cred) };
}

/** Accounts that must be known for the contract's sender checks. */
export const policyCall = { dryRun };

// ---------------------------------------------------------------- what a remote signer checks before signing
/** Decodes the parameter bytes of the entrypoints that agents and workers sign. */
export function decodePolicyParam(method: string, paramHex: string): Record<string, string | number> | null {
  const b = Buffer.from(paramHex, 'hex');
  try {
    if (method === 'post_task') return { agentToken: b.readBigUInt64LE(0).toString(), escrow: sdk.AccountAddress.fromBuffer(b.subarray(8, 40) as any).address, wage: b.readBigUInt64LE(40).toString(), deadlineMs: Number(b.readBigUInt64LE(48)), country: b.subarray(56, 58).toString('ascii') };
    if (method === 'accept') return { taskId: b.readBigUInt64LE(0).toString() };
    if (method === 'accept_as_agent') return { taskId: b.readBigUInt64LE(0).toString(), workerToken: b.readBigUInt64LE(8).toString() };
    if (method === 'submit_proof') return { taskId: b.readBigUInt64LE(0).toString(), proofHash: b.subarray(8, 40).toString('hex') };
  } catch { /* fall through */ }
  return null;
}

/** Client-side check of a policy transaction a service asks you to sign: the digest recomputes, and sender, entrypoint and decoded parameters are what you expect. */
export async function verifyPolicyCall(p: PolicyCallParams, digestHex: string, expected: { sender: string; method: string; params?: Record<string, string | number> }): Promise<{ ok: boolean; reason?: string }> {
  if (p.sender !== expected.sender) return { ok: false, reason: `sender is ${p.sender}, expected ${expected.sender}` };
  if (p.method !== expected.method) return { ok: false, reason: `entrypoint is ${p.method}, expected ${expected.method}` };
  const d = decodePolicyParam(p.method, p.paramHex);
  if (!d) return { ok: false, reason: 'parameters could not be decoded' };
  for (const [k, v] of Object.entries(expected.params ?? {})) {
    if (k === 'deadlineMs') { if (Math.abs(Number(d[k]) - Number(v)) > 1000) return { ok: false, reason: `deadline differs from the task deadline` }; continue; }
    if (String(d[k]) !== String(v)) return { ok: false, reason: `${k} is ${d[k]}, expected ${v}` };
  }
  if (p.expirySec < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'request has expired' };
  try { return (await policyCallDigest(p)) === digestHex ? { ok: true } : { ok: false, reason: 'digest does not match the transaction parameters' }; } catch (e) { return { ok: false, reason: 'digest could not be recomputed' }; }
}

/** What the agent signs to approve a release: binds the policy task and the exact proof hash. Verified by the verifier against the escrow's agent key. */
export function approvalDigestHex(policyTaskId: string, proofPlaintextSha256: string): string {
  return createHash('sha256').update(`hands-approve/v1|${policyTaskId}|${proofPlaintextSha256.toLowerCase()}`).digest('hex');
}
/** The PLT memo that ties a transfer to its attest tx. */
export const attestMemo = (attestTx: string) => `HND1A:${attestTx.toLowerCase()}`;
export const parseAttestMemo = (memo: string | null | undefined): string | null => { const m = /^HND1A:([0-9a-f]{64})$/.exec(memo ?? ''); return m ? m[1] : null; };

/** Reads the attest tx a memo points at and checks it is a successful attest_release/refund for this policy task, sent by the policy verifier. */
export async function verifyAttestTx(attestTx: string, o: { kind: 'release' | 'refund'; policyTaskId: string; verifier?: string; /** the policy instance the task lives on: an attest sent to another instance is refused */ contract?: string; read?: (h: string) => Promise<PolicyTx> }): Promise<{ ok: boolean; reason?: string }> {
  try {
    const tx = await (o.read ?? readPolicyTx)(attestTx);
    if (!tx.ok) return { ok: false, reason: `attest tx did not succeed on chain${tx.reject ? ' (' + tx.reject + ')' : ''}` };
    if (tx.method !== (o.kind === 'release' ? 'attest_release' : 'attest_refund')) return { ok: false, reason: `attest tx called ${tx.method}` };
    if (!tx.paramHex || Buffer.from(tx.paramHex, 'hex').readBigUInt64LE(0).toString() !== String(o.policyTaskId)) return { ok: false, reason: 'attest tx is for another policy task' };
    if (o.contract && tx.contract !== o.contract) return { ok: false, reason: `attest tx was not sent to the task's policy contract ${o.contract}` };
    if (o.verifier && tx.sender !== o.verifier) return { ok: false, reason: 'attest tx was not sent by the policy verifier account' };
    return { ok: true };
  } catch (e) { return { ok: false, reason: 'could not read the attest tx: ' + new ChainError(e).message }; }
}
