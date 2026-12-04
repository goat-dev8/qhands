import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { fromHex, toHex, sealProof, openProof, type SealedProof } from '@qhands/receipt';

export { fromHex, toHex };
export interface WorkerKey { secret: string; pub: string }
const KEY = 'hands.worker.key';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const readKey = (storage: Store, name: string): WorkerKey | null => {
  const raw = storage.getItem(name);
  if (!raw) return null;
  try { const k = JSON.parse(raw) as WorkerKey; if (k.secret?.length === 64 && k.pub?.length === 64) return k; } catch { /* regenerate */ }
  return null;
};
const makeKey = (storage: Store, name: string): WorkerKey => {
  const sk = ed25519.utils.randomSecretKey();
  const k = { secret: toHex(sk), pub: toHex(ed25519.getPublicKey(sk)) };
  storage.setItem(name, JSON.stringify(k));
  return k;
};
/**
 * The worker's escrow key (key index 1) of ONE task: a fresh key per task, made in this browser and kept only here. Testnet only.
 * `legacy`: a task accepted before keys were per task used the one key `hands.worker.key`; signing for such a task falls back to it.
 * Accepting never falls back: a new task always gets a new key.
 */
export function loadOrCreateWorkerKey(taskId: string, storage: Store = localStorage, legacy = false): WorkerKey {
  const name = `${KEY}.${taskId}`;
  return readKey(storage, name) ?? (legacy ? readKey(storage, KEY) : null) ?? makeKey(storage, name);
}
/** Custody v2: the worker's second escrow key of ONE task (key index 4), a different fresh key, also kept only in this browser. Testnet only. */
export function loadOrCreateWorkerKeyB(taskId: string, storage: Store = localStorage, legacy = false): WorkerKey {
  const name = `${KEY}B.${taskId}`;
  return readKey(storage, name) ?? (legacy ? readKey(storage, KEY + 'B') : null) ?? makeKey(storage, name);
}
/** Signs the 32-byte digest (hex) the way the Concordium SDK does: plain Ed25519 over the digest bytes. */
export const signDigest = (digestHex: string, secretHex: string): string => toHex(ed25519.sign(fromHex(digestHex), fromHex(secretHex)));
export const verifyDigestSig = (digestHex: string, sigHex: string, pubHex: string): boolean => { try { return ed25519.verify(fromHex(sigHex), fromHex(digestHex), fromHex(pubHex)); } catch { return false; } };

/** Seals the photo in the browser to the agent's ML-KEM-768 + X25519 public key. The plaintext never leaves this function. */
export const sealPhoto = (photo: Uint8Array, agentKemPublicKeyHex: string, taskId: string): SealedProof => sealProof(photo, fromHex(agentKemPublicKeyHex), taskId);
export const openPhoto = (sealed: SealedProof, kemSecretKeyHex: string, taskId: string): Uint8Array => openProof(sealed, fromHex(kemSecretKeyHex), taskId);

/** The digest the worker signs to hand the photo step to a phone: task, the worker's own accept transaction, and the phone session. */
export const captureDigest = (taskId: string, acceptTx: string, sid: string): string => toHex(sha256(new TextEncoder().encode(`qhands-capture-grant/v1|${taskId}|${acceptTx}|${sid}`)));
