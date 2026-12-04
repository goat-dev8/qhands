import * as sdk from '@concordium/web-sdk';
import { ed25519 } from '@noble/curves/ed25519.js';
import { getClient, withRetry } from './client.js';
import { ChainError } from './redact.js';
import { EXPLORER_TX, defaultConfig, ChainConfig } from './config.js';
import { KeySigner, accountSignerFrom } from './keys.js';
import { SponsorBudget, sponsorAccount, sponsorSigner } from './sponsor.js';

export const EUDEMO = 'EUDemo';
export const EUDEMO_DECIMALS = 6;

export interface TxResult {
  hash: string;
  explorer: string;
  status: string;
  type: string;
  ok: boolean; // finalized AND not rejected
  rejectReason: string | null;
  senderCostMicro: string;
  sponsorCostMicro: string;
  ms: number;
}

/** CcdAmount objects stringify as CCD with decimals; always take the micro value. */
const microOf = (v: any): string => (v == null ? '0' : typeof v === 'object' && v.microCcdAmount !== undefined ? String(v.microCcdAmount) : /^\d+$/.test(String(v)) ? String(v) : '0');

export async function summarizeTx(hash: string, ms = 0): Promise<TxResult> {
  const item: any = await withRetry(() => getClient().getBlockItemStatus(sdk.TransactionHash.fromHexString(hash)), { label: 'blockItemStatus' });
  const s = item.outcome?.summary ?? {};
  const rejectReason = s.rejectReason ? JSON.stringify(s.rejectReason, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 300) : null;
  const type = String(s.transactionType ?? s.type ?? '');
  return {
    hash, explorer: EXPLORER_TX(hash), status: item.status, type, ms,
    ok: item.status === 'finalized' && !rejectReason && type !== 'failed',
    rejectReason,
    senderCostMicro: microOf(s.cost),
    sponsorCostMicro: microOf(s.sponsor?.cost),
  };
}

/** Parameters that fully determine a sponsored EUDemo transfer. Rebuilding from them is deterministic, so a remote signer can verify what it signs. */
export interface TransferParams {
  sender: string;
  recipient: string;
  micro: string;
  nonce: string;
  expirySec: number;
  numSignatures: number;
  sponsor: string;
  /** optional UTF-8 memo (at most 256 bytes) carried in the PLT transfer, used to bind the transfer to a policy attest tx */
  memo?: string;
}

export function buildTransfer(p: TransferParams) {
  const ops = sdk.Cbor.encode([{ [sdk.TokenOperationType.Transfer]: { amount: sdk.TokenAmount.create(BigInt(p.micro), EUDEMO_DECIMALS), recipient: sdk.CborAccountAddress.fromAccountAddress(sdk.AccountAddress.fromBase58(p.recipient)), ...(p.memo ? { memo: sdk.CborMemo.fromString(p.memo) } : {}) } }] as any);
  return sdk.Transaction.tokenUpdate({ tokenId: sdk.TokenId.fromString(EUDEMO), operations: ops })
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(p.sender), nonce: sdk.SequenceNumber.create(BigInt(p.nonce)), expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(p.expirySec)) })
    .addMultiSig(BigInt(p.numSignatures))
    .addSponsor(sdk.AccountAddress.fromBase58(p.sponsor))
    .build();
}

export async function prepareTransfer(o: { sender: string; recipient: string; micro: bigint | string; numSignatures: number; ttlMinutes?: number; memo?: string; cfg?: ChainConfig }): Promise<TransferParams> {
  const n = await withRetry(() => getClient().getNextAccountNonce(sdk.AccountAddress.fromBase58(o.sender)), { label: 'nonce' });
  const sp = await sponsorAccount(o.cfg);
  return {
    sender: o.sender, recipient: o.recipient, micro: String(o.micro), nonce: n.nonce.toString(),
    expirySec: Math.floor(Date.now() / 1000) + 60 * (o.ttlMinutes ?? 30), numSignatures: o.numSignatures, sponsor: sp.address, ...(o.memo ? { memo: o.memo } : {}),
  };
}

/** The 32-byte digest each sender key must sign. */
export async function transferDigest(p: TransferParams): Promise<string> {
  let d: Uint8Array | undefined;
  try { await sdk.Transaction.sign(buildTransfer(p), { getSignatureCount: () => 1n, sign: async (dg: Buffer) => { d = dg; throw new Error('captured'); } } as any); } catch (e) { if (!d) throw e; }
  return Buffer.from(d!).toString('hex');
}

/** Signs a built transaction with the given keys of credential 0 (the "buildMultiSig" of the spec). The header must have been built for signers.length signatures. */
export async function buildMultiSig<T extends sdk.Transaction.Signable>(tx: T, signers: KeySigner[]): Promise<T> {
  return (await sdk.Transaction.sign(tx, accountSignerFrom(signers))) as T;
}

/** Verifies a hex signature of the digest against an Ed25519 public key. */
export const verifyKeySig = (digestHex: string, sigHex: string, pubHex: string): boolean => {
  try { return ed25519.verify(Buffer.from(sigHex, 'hex'), Buffer.from(digestHex, 'hex'), Buffer.from(pubHex, 'hex')); } catch { return false; }
};

export interface SubmitCtx { budget?: SponsorBudget; agentId?: string; workerId?: string; cfg?: ChainConfig }

/**
 * Signs with `signers`, adds the sponsor signature, sends, waits for finalization and reads the outcome.
 * A node rejection (bad signatures, below threshold) throws ChainError with kind 'node_rejected' and nothing is broadcast.
 */
export async function submitTransfer(p: TransferParams, signers: KeySigner[], ctx: SubmitCtx = {}): Promise<TxResult> {
  if (signers.length !== p.numSignatures) throw new Error(`transfer was prepared for ${p.numSignatures} signatures, got ${signers.length}`);
  ctx.budget?.assertAllowed({ agent: ctx.agentId, worker: ctx.workerId });
  const cfg = ctx.cfg ?? defaultConfig();
  const signed = await sdk.Transaction.sponsor((await buildMultiSig(buildTransfer(p), signers)) as any, sponsorSigner(cfg));
  const t0 = Date.now();
  try {
    const h = await getClient().sendTransaction(sdk.Transaction.finalize(signed));
    await getClient().waitForTransactionFinalization(h, 180_000);
    const r = await summarizeTx(h.toString(), Date.now() - t0);
    ctx.budget?.record({ agent: ctx.agentId, worker: ctx.workerId }, BigInt(r.sponsorCostMicro));
    return r;
  } catch (e) { throw e instanceof ChainError ? e : new ChainError(e); }
}

export interface TransferEvent { from: string; to: string; amountMicro: string; tokenId: string; memo?: string | null }
export interface TransferReadback { ok: boolean; type: string; rejectReason: string | null; transfers: TransferEvent[]; sender: string }

/** Best-effort text of a memo as the node reports it (CborMemo object, hex string or null). */
export function memoText(m: any): string | null {
  if (m == null) return null;
  try {
    if (typeof m === 'string') return /^[0-9a-f]+$/i.test(m) && m.length % 2 === 0 && m.length > 8 ? decodeCborText(m) ?? m : m;
    const d = m.decoded ?? (typeof m.toString === 'function' && m.toString !== Object.prototype.toString ? m.toString() : null);
    if (typeof d === 'string') return /^[0-9a-f]+$/i.test(d) && d.length % 2 === 0 && d.length > 8 ? decodeCborText(d) ?? d : d;
    if (m.bytes) return decodeCborText(Buffer.from(m.bytes).toString('hex'));
  } catch { /* fall through */ }
  return null;
}
function decodeCborText(hex: string): string | null {
  // CBOR text string (major type 3), decoded by hand so that it does not depend on the sdk's return shape
  try {
    const b = Buffer.from(hex, 'hex'); const first = b[0]; if (first === undefined || (first >> 5) !== 3) throw new Error('not text');
    const ai = first & 31; let len: number, off: number;
    if (ai < 24) { len = ai; off = 1; } else if (ai === 24) { len = b[1]!; off = 2; } else if (ai === 25) { len = b.readUInt16BE(1); off = 3; } else throw new Error('long');
    if (b.length === off + len) return b.subarray(off, off + len).toString('utf8');
  } catch { /* fall through to the sdk decoder */ }
  try { const v: any = sdk.Cbor.decode(Buffer.from(hex, 'hex') as any); return typeof v === 'string' ? v : null; } catch { return null; }
}

/** Reads TokenTransfer events of a finalized transaction from the chain. */
export async function readTransfer(hash: string): Promise<TransferReadback> {
  const item: any = await withRetry(() => getClient().getBlockItemStatus(sdk.TransactionHash.fromHexString(hash)), { label: 'blockItemStatus' });
  const s = item.outcome?.summary ?? {};
  const rejectReason = s.rejectReason ? JSON.stringify(s.rejectReason, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 300) : null;
  const addr = (a: any) => String(a?.address ?? a ?? '');
  const transfers = (s.events ?? []).filter((e: any) => e.tag === 'TokenTransfer').map((e: any) => ({ from: addr(e.from), to: addr(e.to), amountMicro: String(e.amount?.value ?? '0'), tokenId: String(e.tokenId), memo: memoText(e.memo) }));
  const type = String(s.transactionType ?? s.type ?? '');
  return { ok: item.status === 'finalized' && !rejectReason && type !== 'failed', type, rejectReason, transfers, sender: addr(s.sender) };
}

/** Client-side check of what a service asks you to sign for a transfer: fields equal what you expect, and the digest recomputes. */
export async function verifyTransferRequest(p: TransferParams, digestHex: string, expected: { sender?: string; recipient?: string; micro?: string; numSignatures?: number; memo?: string | null }): Promise<{ ok: boolean; reason?: string }> {
  if (expected.memo !== undefined && (p.memo ?? null) !== expected.memo) return { ok: false, reason: `memo is ${p.memo ?? 'absent'}, expected ${expected.memo ?? 'absent'}` };
  for (const k of ['sender', 'recipient', 'micro', 'numSignatures'] as const) {
    if (expected[k] !== undefined && String(p[k]) !== String(expected[k])) return { ok: false, reason: `${k} is ${p[k]}, expected ${expected[k]}` };
  }
  if (p.expirySec < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'transfer request has expired' };
  return (await transferDigest(p)) === digestHex ? { ok: true } : { ok: false, reason: 'digest does not match the transfer parameters' };
}
