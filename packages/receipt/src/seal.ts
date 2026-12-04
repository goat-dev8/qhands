import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { fromHex, sha256hex, toHex } from './util.js';

const kem = ml_kem768_x25519;

export interface KemKeypair { publicKey: Uint8Array; secretKey: Uint8Array }
export const generateKemKeypair = (): KemKeypair => kem.keygen();

export interface SealedProof {
  suite: 'ml_kem768_x25519+aes-256-gcm';
  kemCiphertext: string; // hex
  nonce: string; // hex, 12 bytes
  ciphertext: string; // hex (includes the 16-byte GCM tag)
  plaintextSha256: string;
  ciphertextSha256: string;
}

/** Associated data binds the ciphertext to a context (for example the task id), so a blob cannot be moved to another task. */
const aad = (ctx?: string) => (ctx ? new TextEncoder().encode(ctx) : undefined);

export function sealProof(plaintext: Uint8Array, recipientPublicKey: Uint8Array, context?: string): SealedProof {
  const { cipherText, sharedSecret } = kem.encapsulate(recipientPublicKey);
  const nonce = randomBytes(12);
  const ct = gcm(sharedSecret, nonce, aad(context)).encrypt(plaintext);
  return {
    suite: 'ml_kem768_x25519+aes-256-gcm',
    kemCiphertext: toHex(cipherText),
    nonce: toHex(nonce),
    ciphertext: toHex(ct),
    plaintextSha256: sha256hex(plaintext),
    ciphertextSha256: sha256hex(ct),
  };
}

/** Throws on wrong key, tampered ciphertext, wrong context, or a plaintext hash mismatch. */
export function openProof(sealed: SealedProof, recipientSecretKey: Uint8Array, context?: string): Uint8Array {
  if (sealed.suite !== 'ml_kem768_x25519+aes-256-gcm') throw new Error('unknown seal suite');
  const ct = fromHex(sealed.ciphertext);
  if (sha256hex(ct) !== sealed.ciphertextSha256) throw new Error('ciphertext hash mismatch');
  const ss = kem.decapsulate(fromHex(sealed.kemCiphertext), recipientSecretKey);
  const pt = gcm(ss, fromHex(sealed.nonce), aad(context)).decrypt(ct);
  if (sha256hex(pt) !== sealed.plaintextSha256) throw new Error('plaintext hash mismatch');
  return pt;
}
