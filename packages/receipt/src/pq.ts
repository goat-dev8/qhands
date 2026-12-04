import { sha256hex } from './util.js';
/**
 * Commitment to a post-quantum public key: sha256 as 64 lowercase hex chars.
 * Shape measured in FEASIBILITY H5: CIS-8004 metadata values must be UTF-8 text under 512 bytes,
 * so the 1952 byte ML-DSA-65 key itself cannot go on chain, only this hash.
 */
export const pqKeyHash = (publicKey: Uint8Array): string => sha256hex(publicKey);
