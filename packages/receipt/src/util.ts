import { sha256 } from '@noble/hashes/sha2.js';
// Buffer-free so the package runs unchanged in browsers (the Hands web app seals proofs and verifies receipts client-side).
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
export const toHex = (u: Uint8Array): string => { let s = ''; for (let i = 0; i < u.length; i++) s += HEX[u[i]]; return s; };
export const fromHex = (h: string): Uint8Array => {
  if (!/^([0-9a-f]{2})*$/i.test(h)) throw new Error('invalid hex');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
};
export const sha256hex = (u: Uint8Array | string): string => toHex(sha256(typeof u === 'string' ? new TextEncoder().encode(u) : u));
/** Constant-ish time compare of two hex strings. */
export const eqHex = (a: string, b: string): boolean => a.length === b.length && a.toLowerCase() === b.toLowerCase();
