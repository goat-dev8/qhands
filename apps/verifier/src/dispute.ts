import { createHash } from 'node:crypto';
import { verifyKeySig } from '@qhands/chain';

/**
 * Dispute record (QHD1). When the hiring agent rejects a submitted proof it signs
 *   QHD1|<policyTaskId>|<proofHash or none>|<sha256(reason)>
 * with the same key it uses for release approvals (the key announced at hire). The signed bytes are the SHA-256 of that string,
 * the same way approvalDigestHex is built. Verifier A attests an arbiter refund only when this signature verifies for THIS task,
 * THIS proof hash (read from the contract) and THIS reason hash.
 */
export interface DisputeProof {
  /** ed25519 signature (128 hex) over disputeDigestHex(...) */
  signature: string;
  /** sha256 hex of the rejection reason text */
  reasonSha256: string;
}

export const disputeMessage = (policyTaskId: string, proofHash: string | null | undefined, reasonSha256: string) =>
  `QHD1|${policyTaskId}|${proofHash ? proofHash.toLowerCase() : 'none'}|${reasonSha256.toLowerCase()}`;

export const disputeDigestHex = (policyTaskId: string, proofHash: string | null | undefined, reasonSha256: string) =>
  createHash('sha256').update(disputeMessage(policyTaskId, proofHash, reasonSha256)).digest('hex');

export const reasonSha256 = (reason: string) => createHash('sha256').update(reason).digest('hex');

/** True when `proof` is a valid agent signature for this policy task, proof hash and reason hash under `agentKey`. */
export function verifyDisputeProof(proof: DisputeProof | undefined | null, o: { policyTaskId: string; proofHash: string | null | undefined; agentKey: string | null | undefined }): boolean {
  if (!proof || !o.agentKey) return false;
  if (typeof proof.signature !== 'string' || !/^[0-9a-f]{128}$/i.test(proof.signature)) return false;
  if (typeof proof.reasonSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(proof.reasonSha256)) return false;
  try { return verifyKeySig(disputeDigestHex(o.policyTaskId, o.proofHash, proof.reasonSha256), proof.signature, o.agentKey); } catch { return false; }
}

/** QHT1 task binding: the tag verifier A puts into the anchored request context of a task-bound Verify & Access request. */
export const taskTag = (policyTaskId: string) => `QHT1:${policyTaskId}`;

/** Every QHT1 task id named anywhere in a JSON value (request or presentation). */
export function taskTagsIn(json: unknown): string[] {
  let s: string; try { s = JSON.stringify(json) ?? ''; } catch { return []; }
  return [...new Set([...s.matchAll(/QHT1:(\d{1,18})/g)].map(m => m[1]!))];
}
