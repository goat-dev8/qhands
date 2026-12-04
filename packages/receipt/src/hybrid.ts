import { ed25519 } from '@noble/curves/ed25519.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { canonicalBytes } from './canonical.js';
import { fromHex, sha256hex, toHex } from './util.js';

/** Domain tag mixed into every signed message so signatures cannot be replayed in another context. */
export const RECEIPT_DOMAIN = 'HANDS-RECEIPT-V1\n';

export interface HybridKeys {
  ed25519: { secretKey: Uint8Array; publicKey: Uint8Array };
  mldsa65: { secretKey: Uint8Array; publicKey: Uint8Array };
}

export interface HybridEnvelope<T = unknown> {
  receipt: T;
  alg: ['Ed25519', 'ML-DSA-65'];
  ed25519: { pk: string; sig: string };
  mldsa65: { pk: string; pk_sha256: string; sig: string };
}

export function generateHybridKeys(): HybridKeys {
  const edSecret = ed25519.utils.randomSecretKey();
  const pq = ml_dsa65.keygen();
  return {
    ed25519: { secretKey: edSecret, publicKey: ed25519.getPublicKey(edSecret) },
    mldsa65: { secretKey: pq.secretKey, publicKey: pq.publicKey },
  };
}

const signedBytes = (receipt: unknown, domain: string = RECEIPT_DOMAIN): Uint8Array =>
  new Uint8Array([...new TextEncoder().encode(domain), ...canonicalBytes(receipt)]);

export function hybridSign<T>(receipt: T, keys: HybridKeys, domain: string = RECEIPT_DOMAIN): HybridEnvelope<T> {
  const body = signedBytes(receipt, domain);
  return {
    receipt,
    alg: ['Ed25519', 'ML-DSA-65'],
    ed25519: { pk: toHex(keys.ed25519.publicKey), sig: toHex(ed25519.sign(body, keys.ed25519.secretKey)) },
    mldsa65: {
      pk: toHex(keys.mldsa65.publicKey),
      pk_sha256: sha256hex(keys.mldsa65.publicKey),
      sig: toHex(ml_dsa65.sign(body, keys.mldsa65.secretKey)),
    },
  };
}

export interface HybridVerdict { ok: boolean; ed25519: boolean; mldsa65: boolean; reason?: string }

/** Both signatures must verify. Any parse or length error yields false, never an exception. */
export function hybridVerifyDetailed(env: HybridEnvelope, expect?: { ed25519Pk?: string; mldsa65PkSha256?: string; domain?: string }): HybridVerdict {
  let ed = false, pq = false;
  try {
    const body = signedBytes(env.receipt, expect?.domain);
    try { ed = ed25519.verify(fromHex(env.ed25519.sig), body, fromHex(env.ed25519.pk)); } catch { ed = false; }
    try { pq = ml_dsa65.verify(fromHex(env.mldsa65.sig), body, fromHex(env.mldsa65.pk)); } catch { pq = false; }
    if (sha256hex(fromHex(env.mldsa65.pk)) !== env.mldsa65.pk_sha256) return { ok: false, ed25519: ed, mldsa65: pq, reason: 'pk_sha256 does not match mldsa65.pk' };
    if (expect?.ed25519Pk && expect.ed25519Pk.toLowerCase() !== env.ed25519.pk.toLowerCase()) return { ok: false, ed25519: ed, mldsa65: pq, reason: 'unexpected Ed25519 key' };
    if (expect?.mldsa65PkSha256 && expect.mldsa65PkSha256.toLowerCase() !== env.mldsa65.pk_sha256.toLowerCase()) return { ok: false, ed25519: ed, mldsa65: pq, reason: 'unexpected ML-DSA-65 key' };
  } catch (e) {
    return { ok: false, ed25519: ed, mldsa65: pq, reason: 'malformed envelope' };
  }
  return { ok: ed && pq, ed25519: ed, mldsa65: pq, ...(ed && pq ? {} : { reason: !ed && !pq ? 'both signatures invalid' : !ed ? 'Ed25519 invalid' : 'ML-DSA-65 invalid' }) };
}

export const hybridVerify = (env: HybridEnvelope, expect?: { ed25519Pk?: string; mldsa65PkSha256?: string; domain?: string }): boolean =>
  hybridVerifyDetailed(env, expect).ok;

/** Hash of the whole signed envelope, the value anchored on chain. */
export const envelopeHash = (env: HybridEnvelope): string => sha256hex(canonicalBytes(env));

/** Verifies ONLY the ML-DSA-65 half (used where Ed25519 must not be trusted, e.g. `qhands verify-day`). */
export function mldsaOnlyVerify(env: HybridEnvelope, domain: string = RECEIPT_DOMAIN): boolean {
  try {
    if (sha256hex(fromHex(env.mldsa65.pk)) !== env.mldsa65.pk_sha256) return false;
    return ml_dsa65.verify(fromHex(env.mldsa65.sig), signedBytes(env.receipt, domain), fromHex(env.mldsa65.pk));
  } catch { return false; }
}
