/**
 * Owner consent above a cap ("accountability in every loop"): a hire whose wage is above the cap needs the agent owner's consent,
 * anchored on chain as RegisterData `QHC1` + sha256(canonical question), sent from the OWNER's account. Below the cap the agent acts alone.
 * The question is exactly what the owner approves: {task, wage, worker or worker-agent, deadline} (plus kind and the agent token).
 * A consent anchor is single-use (replay guard) and short-lived.
 */
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { getClient, withRetry } from './client.js';
import { anchorFromBlockItem, anchorData, type AnchorResult } from './anchor.js';
import type { KeySigner } from './keys.js';
import type { SubmitCtx } from './tx.js';
import { verifyControlOnChain, type ControlSignature } from './control.js';

export const CONSENT_PREFIX = 'QHC1';
export const DEFAULT_CONSENT_CAP_MICRO = 1_000_000n; // 1 EUDemo
export const DEFAULT_CONSENT_MAX_AGE_MS = 60 * 60 * 1000;

export interface ConsentQuestion {
  v: 1;
  kind: 'hire_human' | 'hire_agent';
  agentToken: string;
  task: string;
  /** micro EUDemo, decimal string */
  wageMicro: string;
  /** worker account (hire_human: area label), or worker-agent token + payTo (hire_agent) */
  worker: string;
  /** ISO 8601 deadline */
  deadline: string;
}

/** Stable JSON: sorted keys, no whitespace. */
export function canonicalQuestion(q: ConsentQuestion): string {
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(q).sort()) o[k] = (q as unknown as Record<string, unknown>)[k];
  return JSON.stringify(o);
}
export const questionHashHex = (q: ConsentQuestion): string => createHash('sha256').update(canonicalQuestion(q)).digest('hex');
export const consentAnchorHex = (questionHash: string): string => Buffer.concat([Buffer.from(CONSENT_PREFIX), Buffer.from(questionHash, 'hex')]).toString('hex');

export function consentCapMicro(env: NodeJS.ProcessEnv = process.env): bigint {
  const v = env.QHANDS_CONSENT_CAP_MICRO;
  return v && /^\d+$/.test(v) ? BigInt(v) : DEFAULT_CONSENT_CAP_MICRO;
}
/** Strictly above the cap needs consent. A wage equal to the cap is the agent's own decision. */
export const consentRequired = (wageMicro: bigint | string, capMicro: bigint = consentCapMicro()): boolean => BigInt(wageMicro) > capMicro;

export interface ConsentAnchorRead { found: boolean; dataHex?: string; sender?: string; blockTimeMs?: number }
export type ConsentVerdict =
  | { ok: true; questionHash: string; sender: string; blockTimeMs: number | null }
  | { ok: false; code: 'not_found' | 'wrong_question' | 'wrong_signer' | 'replayed' | 'expired' | 'unreadable'; reason: string };

/** Single-use ledger of consent anchor transaction hashes, optionally file-backed. */
export class ConsentLedger {
  private used: Set<string>;
  constructor(private file?: string) { this.used = new Set(file && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as string[]) : []); }
  has(tx: string) { return this.used.has(tx.toLowerCase()); }
  consume(tx: string) { this.used.add(tx.toLowerCase()); if (this.file) writeFileSync(this.file, JSON.stringify([...this.used])); }
}

/** Reads the anchor tx from the chain (data, sender and the block time). */
export async function readConsentAnchor(txHash: string): Promise<ConsentAnchorRead> {
  const item: any = await withRetry(() => getClient().getBlockItemStatus(sdk.TransactionHash.fromHexString(txHash)), { label: 'blockItemStatus' });
  if (item.status !== 'finalized') return { found: false };
  const a = anchorFromBlockItem(item);
  if (!a.found) return { found: false };
  let blockTimeMs: number | undefined;
  try { const bi: any = await getClient().getBlockInfo(sdk.BlockHash.fromHexString(a.blockHash!)); blockTimeMs = bi.blockSlotTime instanceof Date ? bi.blockSlotTime.getTime() : Number(bi.blockSlotTime); } catch { /* time unknown */ }
  return { found: true, dataHex: a.dataHex, sender: a.sender, blockTimeMs };
}

/**
 * Checks that `txHash` is a finalized QHC1 anchor of exactly this question, sent from `ownerAccount`, not used before and not stale.
 * On success the anchor is consumed (a second use of the same tx is refused as `replayed`).
 */
export async function verifyConsent(o: {
  txHash: string; question: ConsentQuestion; ownerAccount: string; ledger: ConsentLedger;
  read?: (tx: string) => Promise<ConsentAnchorRead>; maxAgeMs?: number; now?: number;
}): Promise<ConsentVerdict> {
  const tx = o.txHash.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(tx)) return { ok: false, code: 'not_found', reason: 'consent tx hash must be 64 hex characters' };
  if (o.ledger.has(tx)) return { ok: false, code: 'replayed', reason: 'this consent anchor was already used for a hire' };
  let r: ConsentAnchorRead;
  try { r = await (o.read ?? readConsentAnchor)(tx); } catch (e) { return { ok: false, code: 'unreadable', reason: 'the anchor could not be read from the chain: ' + (e as Error).message }; }
  if (!r.found || !r.dataHex) return { ok: false, code: 'not_found', reason: 'no finalized RegisterData anchor with this hash' };
  const want = consentAnchorHex(questionHashHex(o.question));
  if (r.dataHex.toLowerCase() !== want) return { ok: false, code: 'wrong_question', reason: 'the anchor does not commit to this exact question (task, wage, worker, deadline)' };
  if (r.sender !== o.ownerAccount) return { ok: false, code: 'wrong_signer', reason: 'the anchor was not sent from the agent owner account' };
  const now = o.now ?? Date.now();
  if (r.blockTimeMs !== undefined && now - r.blockTimeMs > (o.maxAgeMs ?? DEFAULT_CONSENT_MAX_AGE_MS)) return { ok: false, code: 'expired', reason: 'the consent anchor is older than the allowed window' };
  o.ledger.consume(tx);
  return { ok: true, questionHash: questionHashHex(o.question), sender: r.sender, blockTimeMs: r.blockTimeMs ?? null };
}

/** The owner approves: a sponsored RegisterData `QHC1` + sha256(question) from the owner account. */
export function anchorConsent(o: { question: ConsentQuestion; ownerAccount: string; ownerSigners: KeySigner[] }, ctx: SubmitCtx = {}): Promise<AnchorResult> {
  return anchorData({ sender: o.ownerAccount, signers: o.ownerSigners, rawDataHex: consentAnchorHex(questionHashHex(o.question)) }, ctx);
}

// ---- wallet-signed consent (alternative to the QHC1 anchor): the agent owner signs the exact question in their own Concordium wallet ----

export const WALLET_CONSENT_MAX_AGE_MS = 60 * 60 * 1000;
/** The text the owner's wallet signs. It carries the task hash and the wage in clear next to the hash of the whole canonical question, plus the time it was issued. */
export function walletConsentMessage(q: ConsentQuestion, issuedAt: string): string {
  return [
    'QHands owner consent v1',
    `agent token: ${q.agentToken}`,
    `kind: ${q.kind}`,
    `wage: ${q.wageMicro} micro EUDemo`,
    `worker: ${q.worker}`,
    `deadline: ${q.deadline}`,
    `task sha256: ${createHash('sha256').update(q.task).digest('hex')}`,
    `question sha256: ${questionHashHex(q)}`,
    `issued: ${issuedAt}`,
    'I approve exactly this hire. Valid for one hire within one hour.',
  ].join('\n');
}
const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map(k => [k, stable((v as Record<string, unknown>)[k])])) : v;
const sigKey = (s: ControlSignature) => createHash('sha256').update(JSON.stringify(stable(s))).digest('hex');
export type WalletConsentVerdict =
  | { ok: true; questionHash: string; sender: string; issuedAt: string; signatureId: string }
  | { ok: false; code: 'bad_time' | 'expired' | 'wrong_signer' | 'replayed'; reason: string };

/**
 * Checks a wallet signature over walletConsentMessage(question, issuedAt) against the keys the CHAIN holds for the owner account
 * (verifyControlOnChain), inside the time window, and (when consume is true) once only. Any change to task, wage, worker or deadline changes the message and fails.
 */
export async function verifyWalletConsent(o: {
  question: ConsentQuestion; issuedAt: string; signature: ControlSignature; ownerAccount: string; ledger: ConsentLedger; consume?: boolean;
  verifyControl?: (account: string, message: string, sig: ControlSignature) => Promise<{ ok: boolean; reason?: string }>; maxAgeMs?: number; now?: number;
}): Promise<WalletConsentVerdict> {
  const now = o.now ?? Date.now(); const t = Date.parse(o.issuedAt);
  if (!Number.isFinite(t) || t > now + 5 * 60_000) return { ok: false, code: 'bad_time', reason: 'the consent has no valid issue time (or it is in the future)' };
  if (now - t > (o.maxAgeMs ?? WALLET_CONSENT_MAX_AGE_MS)) return { ok: false, code: 'expired', reason: 'the wallet consent is older than the allowed window' };
  const id = 'wc:' + sigKey(o.signature);
  if (o.ledger.has(id)) return { ok: false, code: 'replayed', reason: 'this wallet consent was already used for a hire' };
  const v = await (o.verifyControl ?? verifyControlOnChain)(o.ownerAccount, walletConsentMessage(o.question, o.issuedAt), o.signature);
  if (!v.ok) return { ok: false, code: 'wrong_signer', reason: v.reason ?? 'the signature does not verify against the on-chain keys of the agent owner account for this exact question' };
  if (o.consume !== false) o.ledger.consume(id);
  return { ok: true, questionHash: questionHashHex(o.question), sender: o.ownerAccount, issuedAt: o.issuedAt, signatureId: id };
}
