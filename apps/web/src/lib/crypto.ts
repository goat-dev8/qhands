import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { fromHex, toHex, sealProof, openProof, type SealedProof } from '@qhands/receipt';

export { fromHex, toHex };
export interface WorkerKey { secret: string; pub: string }
const KEY = 'hands.worker.key';

/** The worker's escrow key (key index 1 of every escrow they join). Stays in this browser. Testnet only. */
export function loadOrCreateWorkerKey(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): WorkerKey {
  const raw = storage.getItem(KEY);
  if (raw) { try { const k = JSON.parse(raw) as WorkerKey; if (k.secret?.length === 64 && k.pub?.length === 64) return k; } catch { /* regenerate */ } }
  const sk = ed25519.utils.randomSecretKey();
  const k = { secret: toHex(sk), pub: toHex(ed25519.getPublicKey(sk)) };
  storage.setItem(KEY, JSON.stringify(k));
  return k;
}
/** Custody v2: the worker's second escrow key (key index 4). A different key from the first, also kept only in this browser. Testnet only. */
export function loadOrCreateWorkerKeyB(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): WorkerKey {
  const raw = storage.getItem(KEY + 'B');
  if (raw) { try { const k = JSON.parse(raw) as WorkerKey; if (k.secret?.length === 64 && k.pub?.length === 64) return k; } catch { /* regenerate */ } }
  const sk = ed25519.utils.randomSecretKey();
  const k = { secret: toHex(sk), pub: toHex(ed25519.getPublicKey(sk)) };
  storage.setItem(KEY + 'B', JSON.stringify(k));
  return k;
}
/** Signs the 32-byte digest (hex) the way the Concordium SDK does: plain Ed25519 over the digest bytes. */
export const signDigest = (digestHex: string, secretHex: string): string => toHex(ed25519.sign(fromHex(digestHex), fromHex(secretHex)));
export const verifyDigestSig = (digestHex: string, sigHex: string, pubHex: string): boolean => { try { return ed25519.verify(fromHex(sigHex), fromHex(digestHex), fromHex(pubHex)); } catch { return false; } };

/** Seals the photo in the browser to the agent's ML-KEM-768 + X25519 public key. The plaintext never leaves this function. */
export const sealPhoto = (photo: Uint8Array, agentKemPublicKeyHex: string, taskId: string): SealedProof => sealProof(photo, fromHex(agentKemPublicKeyHex), taskId);
export const openPhoto = (sealed: SealedProof, kemSecretKeyHex: string, taskId: string): Uint8Array => openProof(sealed, fromHex(kemSecretKeyHex), taskId);

/** The digest the worker signs to hand the photo step to a phone: task, the worker's own accept transaction, and the phone session. */
export const captureDigest = (taskId: string, acceptTx: string, sid: string): string => toHex(sha256(new TextEncoder().encode(`qhands-capture-grant/v1|${taskId}|${acceptTx}|${sid}`)));
