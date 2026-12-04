import { z } from 'zod';
import { canonicalBytes } from './canonical.js';
import { HybridEnvelope, HybridKeys, hybridSign, hybridVerifyDetailed, mldsaOnlyVerify, envelopeHash } from './hybrid.js';
import { sha256hex } from './util.js';

/** Domain tag of Q-Seal attestations (distinct from receipts and hire requests, so a signature cannot be replayed across contexts). */
export const QSEAL_DOMAIN = 'QHANDS-QSEAL-V1\n';
export const HIRE_DOMAIN = 'QHANDS-HIRE-V1\n';

export const QSEAL_KINDS = ['post', 'accept', 'proof', 'attest', 'release', 'refund', 'dispute'] as const;
export type QSealKind = (typeof QSEAL_KINDS)[number];

export const QSealEventSchema = z.object({
  v: z.literal(1),
  kind: z.enum(QSEAL_KINDS),
  taskId: z.string().min(1),
  /** ISO-8601 time the service sealed the event */
  at: z.string(),
  /** account that acted (agent, worker, verifier) */
  actor: z.string(),
  /** hash of the event body: sha256 of canonical JSON of what happened (hashes only, never plaintext) */
  dataHash: z.string().regex(/^[0-9a-f]{64}$/),
  /** on-chain references that anchor the event (tx hashes) */
  refs: z.record(z.string()).default({}),
});
export type QSealEvent = z.infer<typeof QSealEventSchema>;
export type QSeal = HybridEnvelope<QSealEvent>;

export const makeQSeal = (ev: Omit<QSealEvent, 'v'>, keys: HybridKeys): QSeal => {
  const full = QSealEventSchema.parse({ v: 1, ...ev });
  return hybridSign(full, keys, QSEAL_DOMAIN) as QSeal;
};
/** Both halves (Ed25519 and ML-DSA-65). */
export const verifyQSeal = (s: QSeal, expect?: { mldsa65PkSha256?: string }) => hybridVerifyDetailed(s, { ...expect, domain: QSEAL_DOMAIN });
/** ML-DSA-65 only: does not rely on Ed25519 at all. */
export const verifyQSealPqOnly = (s: QSeal, expectPkSha256?: string): boolean =>
  mldsaOnlyVerify(s, QSEAL_DOMAIN) && (!expectPkSha256 || s.mldsa65.pk_sha256.toLowerCase() === expectPkSha256.toLowerCase());
/** The id of a seal, and the leaf the daily Merkle tree commits to. */
export const sealId = (s: QSeal): string => envelopeHash(s);
export const dataHashOf = (body: unknown): string => sha256hex(canonicalBytes(body));

/** Hybrid signature of an agent over a hire request (Q1). `bodyHash` binds the signature to the exact request body. */
export const HireSigPayloadSchema = z.object({ v: z.literal(1), kind: z.literal('hire'), agentToken: z.string(), bodyHash: z.string().regex(/^[0-9a-f]{64}$/), at: z.string() });
export type HireSigPayload = z.infer<typeof HireSigPayloadSchema>;
export type HireSig = HybridEnvelope<HireSigPayload>;
export const signHire = (body: Record<string, unknown>, agentToken: string, keys: HybridKeys, at = new Date().toISOString()): HireSig => {
  const { hybrid: _h, ...rest } = body;
  return hybridSign({ v: 1 as const, kind: 'hire' as const, agentToken, bodyHash: dataHashOf(rest), at }, keys, HIRE_DOMAIN) as HireSig;
};
export const verifyHire = (sig: HireSig, body: Record<string, unknown>, agentToken: string): { ok: boolean; ed25519: boolean; mldsa65: boolean; reason?: string; pqKeyHash?: string; ed25519Pk?: string } => {
  const v = hybridVerifyDetailed(sig, { domain: HIRE_DOMAIN });
  if (!v.ok) return v;
  const p = HireSigPayloadSchema.safeParse(sig.receipt);
  if (!p.success) return { ...v, ok: false, reason: 'malformed hire payload' };
  const { hybrid: _h, ...rest } = body;
  if (p.data.agentToken !== agentToken) return { ...v, ok: false, reason: 'signature is for another agent token' };
  if (p.data.bodyHash !== dataHashOf(rest)) return { ...v, ok: false, reason: 'signature does not cover this request body' };
  return { ...v, pqKeyHash: sig.mldsa65.pk_sha256, ed25519Pk: sig.ed25519.pk };
};
