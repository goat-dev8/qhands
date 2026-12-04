import * as sdk from '@concordium/web-sdk';
import { ed25519 } from '@noble/curves/ed25519.js';
import { randomBytes } from 'node:crypto';

export interface EdKey { signingKey: string; publicKey: string }

export function newEdKey(): EdKey {
  const sk = new Uint8Array(randomBytes(32));
  return { signingKey: Buffer.from(sk).toString('hex'), publicKey: Buffer.from(ed25519.getPublicKey(sk)).toString('hex') };
}
export const publicKeyOf = (signingKeyHex: string): string => Buffer.from(ed25519.getPublicKey(Buffer.from(signingKeyHex, 'hex'))).toString('hex');

/** One key of a multi-key credential. Remote parties implement `sign` without ever handing over the key. */
export interface KeySigner {
  /** index of the key inside the credential (0..3 for the escrow) */
  keyIndex: number;
  /** signs the transaction digest, returns the 64-byte signature as hex */
  sign(digest: Uint8Array): Promise<string>;
}

export function localKeySigner(keyIndex: number, signingKeyHex: string): KeySigner {
  return { keyIndex, sign: async d => (await sdk.getSignature(Buffer.from(d) as any, signingKeyHex)).toString('hex') };
}

/** An SDK AccountSigner that signs with exactly the given keys of credential 0. */
export function accountSignerFrom(signers: KeySigner[], credIndex = 0): sdk.AccountSigner {
  const idx = signers.map(s => s.keyIndex);
  if (new Set(idx).size !== idx.length) throw new Error('duplicate key index in signer set');
  return {
    getSignatureCount: () => BigInt(signers.length),
    sign: async (digest: ArrayBuffer) => {
      const entries = await Promise.all(signers.map(async s => [s.keyIndex, await s.sign(new Uint8Array(digest))] as const));
      return { [credIndex]: Object.fromEntries(entries) } as unknown as sdk.AccountTransactionSignature;
    },
  } as sdk.AccountSigner;
}

/** Signs a hex digest with a hex Ed25519 signing key, returns the hex signature. */
export async function signDigestHex(digestHex: string, signingKeyHex: string): Promise<string> {
  return (await sdk.getSignature(Buffer.from(digestHex, 'hex') as any, signingKeyHex)).toString('hex');
}

/**
 * A KeySigner for a signature that was produced elsewhere (a remote agent or worker). It refuses to emit the signature
 * if the digest the SDK computes is not the one the remote party signed.
 */
export function fixedSigner(keyIndex: number, signatureHex: string, expectedDigestHex: string): KeySigner {
  return {
    keyIndex,
    sign: async d => {
      if (Buffer.from(d).toString('hex') !== expectedDigestHex.toLowerCase()) throw new Error(`digest mismatch for key ${keyIndex}: the remote signature belongs to a different transaction`);
      return signatureHex;
    },
  };
}
