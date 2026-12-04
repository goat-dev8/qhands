/**
 * Agent-to-agent identity proof carried with an x402 payment (header `x-qhands-agent`, base64 JSON).
 * The payer agent signs a message that binds its CIS-8004 token to THIS payment (sender, payTo, amount, asset, resource, nonce, expiry).
 * The receiving side then checks, from finalized chain state:
 *   1. the token is registered and Active, and the signer controls it (owner or registered agent wallet),
 *   2. the agent card is served and its sha256 equals the on-chain metadata_hash, and the badge block names this token and owner,
 *   3. the signature verifies against the account's on-chain keys (`concordium-account`), or against an external EVM key that the
 *      CIS-8 registry binds to the token's owner (`evm-secp256k1`, `ownerOfKey` on <12801,0>),
 *   4. the proof is fresh and was not used before (replay guard), and the token is not the receiver's own (no self-dealing).
 * An optional hybrid post-quantum envelope (Ed25519 + ML-DSA-65) is verified when present and never required.
 * A failed READ (HTTP 429, node error) is `unknown`: the caller must retry, it is not a verdict on the agent.
 */
import { createHash, randomBytes } from 'node:crypto';
import { checkBadge, readAgent, readExternalKey, evmVerify, verifyControlOnChain, type BadgeReport, type AgentRecord } from '@qhands/chain';
import { hybridVerifyDetailed, type HybridEnvelope } from '@qhands/receipt';

export const PROOF_HEADER = 'x-qhands-agent';
export const PROOF_MAX_TTL_SEC = 300;

/** memo: the PLT transfer memo the payer puts on the x402 payment (QHX1:<intent sha256>), so the on-chain payment names the task it pays for. */
export interface PaymentBinding { sender: string; payTo: string; amount: string; asset: string; resource: string; memo?: string }
/** Memo format for x402 payments: "QHX1:" + sha256 of the canonical hire intent (payer token, worker token, resource, task, nonce). */
export const X402_MEMO_RE = /^QHX1:[0-9a-f]{64}$/;
export interface AgentProof {
  v: 1;
  scheme: 'concordium-account' | 'evm-secp256k1';
  token: string;
  /** concordium-account: the controlling account (owner or agent wallet). evm-secp256k1: the compressed secp256k1 public key (hex). */
  controller: string;
  nonce: string;
  expiresAt: number;
  binding: PaymentBinding;
  /** concordium-account: web-sdk signMessage signature object. evm-secp256k1: 65-byte r|s|v hex. */
  signature: unknown;
  /** optional hybrid post-quantum envelope over the same message (receipt: the message text) */
  pq?: HybridEnvelope<string>;
}

export const proofMessage = (p: Pick<AgentProof, 'token' | 'nonce' | 'expiresAt' | 'binding' | 'scheme' | 'controller'>): string => [
  'qhands-a2a/v1', `scheme:${p.scheme}`, `token:${p.token}`, `controller:${p.controller}`, `sender:${p.binding.sender}`, `payTo:${p.binding.payTo}`,
  `amount:${p.binding.amount}`, `asset:${p.binding.asset}`, `resource:${p.binding.resource}`, `nonce:${p.nonce}`, `expires:${p.expiresAt}`,
  ...(p.binding.memo !== undefined ? [`memo:${p.binding.memo}`] : []),
].join('\n');

export const freshNonce = () => randomBytes(16).toString('hex');
export const encodeProof = (p: AgentProof) => Buffer.from(JSON.stringify(p)).toString('base64');
export function decodeProof(h: string): AgentProof | null {
  try { const p = JSON.parse(Buffer.from(h, 'base64').toString('utf8')); return p?.v === 1 && typeof p.token === 'string' && p.binding ? p : null; } catch { return null; }
}

export type PayerVerdict =
  | { ok: true; token: string; controller: string; scheme: AgentProof['scheme']; badge: BadgeReport; agent: AgentRecord; pq: 'verified' | 'absent' }
  | { ok: false; status: 'invalid' | 'unknown'; code: string; reason: string };

export interface IdentityDeps {
  readAgent: typeof readAgent;
  checkBadge: (token: string) => Promise<BadgeReport>;
  readExternalKey: typeof readExternalKey;
  verifyControl: (account: string, message: string, signature: unknown) => Promise<{ ok: boolean; reason?: string }>;
  now: () => number;
}
export const realIdentityDeps = (): IdentityDeps => ({ readAgent, checkBadge: t => checkBadge(t), readExternalKey, verifyControl: (a, m, s) => verifyControlOnChain(a, m, s as never), now: () => Date.now() });

/** Replay guard: a proof nonce is accepted once. */
export class NonceStore {
  private seen = new Map<string, number>();
  /** returns false if the nonce was already used */
  use(key: string, expiresAtSec: number): boolean {
    const now = Date.now();
    for (const [k, e] of this.seen) if (e * 1000 < now) this.seen.delete(k);
    if (this.seen.has(key)) return false;
    this.seen.set(key, expiresAtSec); return true;
  }
}

const bad = (code: string, reason: string, status: 'invalid' | 'unknown' = 'invalid'): PayerVerdict => ({ ok: false, status, code, reason });

/** Verifies a payer proof against the payment the receiver is about to accept. `expected` comes from the receiver's own route and the decoded payment. */
export async function verifyAgentProof(proof: AgentProof | null, o: { expected: PaymentBinding; ownToken?: string; allowSameAgent?: boolean; nonces: NonceStore; deps?: IdentityDeps }): Promise<PayerVerdict> {
  const deps = o.deps ?? realIdentityDeps();
  if (!proof) return bad('proof_missing', 'the request carries no agent identity proof (x-qhands-agent)');
  const b = proof.binding, e = o.expected;
  for (const k of ['sender', 'payTo', 'amount', 'asset', 'resource'] as const) if (b[k] !== e[k]) return bad('binding_mismatch', `the proof is bound to ${k}=${b[k]}, this payment has ${e[k]}`);
  const nowSec = Math.floor(deps.now() / 1000);
  if (!Number.isInteger(proof.expiresAt) || proof.expiresAt < nowSec) return bad('proof_expired', 'the identity proof has expired');
  if (proof.expiresAt > nowSec + PROOF_MAX_TTL_SEC) return bad('proof_ttl', `the identity proof lives longer than ${PROOF_MAX_TTL_SEC}s`);
  if (!/^[0-9a-f]{16,64}$/.test(proof.nonce)) return bad('nonce_format', 'the proof nonce is malformed');
  if (!/^\d+$/.test(proof.token)) return bad('token_format', 'the agent token must be a decimal id');
  if (o.ownToken && proof.token === o.ownToken && !o.allowSameAgent) return bad('self_dealing', 'the payer agent is this service\'s own agent token');

  const ag = await deps.readAgent(proof.token);
  if (!ag.ok) return bad('registry_unknown', 'registry read failed: ' + ag.error, 'unknown');
  if (!ag.value) return bad('not_registered', `token ${proof.token} is not registered in the agent registry`);
  if (ag.value.status !== 'Active') return bad('not_active', `token ${proof.token} status is ${ag.value.status}`);
  const message = proofMessage(proof);

  let controllerOk = false;
  if (proof.scheme === 'concordium-account') {
    if (proof.controller !== ag.value.ownerAccount && proof.controller !== ag.value.agentWallet) return bad('not_controller', 'the signing account is neither the token owner nor its registered agent wallet');
    const v = await deps.verifyControl(proof.controller, message, proof.signature);
    if (!v.ok) return bad('bad_signature', v.reason ?? 'signature does not verify');
    controllerOk = true;
  } else if (proof.scheme === 'evm-secp256k1') {
    if (typeof proof.signature !== 'string' || !/^[0-9a-f]{130}$/i.test(proof.signature)) return bad('bad_signature', 'EVM signature must be 65 bytes of hex');
    if (!evmVerify(Buffer.from(message, 'utf8'), proof.signature, proof.controller)) return bad('bad_signature', 'EVM signature does not recover to the stated public key');
    const bind = await deps.readExternalKey(proof.controller);
    if (!bind.ok) return bad('registry_unknown', 'CIS-8 read failed: ' + bind.error, 'unknown');
    if (!bind.value || bind.value.status !== 'Active') return bad('evm_not_bound', 'this EVM key has no active CIS-8 binding');
    if (bind.value.owner !== ag.value.ownerAccount) return bad('evm_binding_owner', 'the CIS-8 binding belongs to another account than the token owner');
    controllerOk = true;
  } else return bad('scheme', 'unknown proof scheme');
  if (!controllerOk) return bad('not_controller', 'no controller verified');

  const badge = await deps.checkBadge(proof.token);
  if (badge.state === 'unknown') return bad('registry_unknown', 'badge could not be confirmed: ' + badge.reason, 'unknown');
  if (badge.state !== 'valid') return bad('badge_invalid', badge.reason);

  let pq: 'verified' | 'absent' = 'absent';
  if (proof.pq) {
    const r = hybridVerifyDetailed(proof.pq as HybridEnvelope, { domain: 'QHANDS-A2A-V1\n' });
    if (!r.ok || proof.pq.receipt !== message) return bad('pq_invalid', 'the optional post-quantum envelope does not verify (' + (r.reason ?? 'message differs') + ')');
    pq = 'verified';
  }
  // replay guard last, so a failed check never burns a nonce
  if (!o.nonces.use(`${proof.token}:${proof.nonce}`, proof.expiresAt)) return bad('replayed', 'this identity proof was already used');
  return { ok: true, token: proof.token, controller: proof.controller, scheme: proof.scheme, badge, agent: ag.value, pq };
}
export const sha256Hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
