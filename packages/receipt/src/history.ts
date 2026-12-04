import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { z } from 'zod';
import { canonicalBytes } from './canonical.js';
import { fromHex, sha256hex, toHex } from './util.js';
import { QSeal, sealId, verifyQSealPqOnly } from './qseal.js';

/**
 * Q3: daily quantum-safe history root.
 * Merkle tree (RFC 6962 shape, SHA-256) over the day's Q-Seal ids; the root record is signed with SLH-DSA-SHA2-128s (FIPS 205, hash based)
 * and names the previous root and the Concordium block that anchored it, so the PQ history chains onto the chain's block history.
 */
export const HISTORY_ALG = 'SLH-DSA-SHA2-128s';
export const HISTORY_DOMAIN = 'QHANDS-DAYROOT-V1\n';
export const ANCHOR_PREFIX = 'QH1R';

const h = (...parts: Uint8Array[]): Uint8Array => { const b = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { b.set(p, o); o += p.length; } return sha256(b); };
const LEAF = new Uint8Array([0]), NODE = new Uint8Array([1]);
export const leafHash = (id: string): Uint8Array => h(LEAF, fromHex(id));

function split(n: number): number { let k = 1; while (k * 2 < n) k *= 2; return k; }
function mth(leaves: Uint8Array[]): Uint8Array {
  if (leaves.length === 0) return sha256(new Uint8Array());
  if (leaves.length === 1) return leaves[0]!;
  const k = split(leaves.length);
  return h(NODE, mth(leaves.slice(0, k)), mth(leaves.slice(k)));
}
export const merkleRoot = (ids: string[]): string => toHex(mth(ids.map(leafHash)));

export interface InclusionProof { index: number; size: number; path: string[] }
function pathFor(leaves: Uint8Array[], m: number): Uint8Array[] {
  if (leaves.length <= 1) return [];
  const k = split(leaves.length);
  return m < k ? [...pathFor(leaves.slice(0, k), m), mth(leaves.slice(k))] : [...pathFor(leaves.slice(k), m - k), mth(leaves.slice(0, k))];
}
export function inclusionProof(ids: string[], index: number): InclusionProof {
  if (index < 0 || index >= ids.length) throw new Error('index out of range');
  return { index, size: ids.length, path: pathFor(ids.map(leafHash), index).map(toHex) };
}
function rootFromPath(leaf: Uint8Array, index: number, size: number, path: Uint8Array[]): Uint8Array | null {
  if (index >= size) return null;
  if (size === 1) return path.length === 0 ? leaf : null;
  if (path.length === 0) return null;
  const k = split(size);
  const sib = path[path.length - 1]!, rest = path.slice(0, -1);
  if (index < k) { const l = rootFromPath(leaf, index, k, rest); return l && h(NODE, l, sib); }
  const r = rootFromPath(leaf, index - k, size - k, rest); return r && h(NODE, sib, r);
}
export function verifyInclusion(id: string, proof: InclusionProof, root: string): boolean {
  try { const r = rootFromPath(leafHash(id), proof.index, proof.size, proof.path.map(fromHex)); return !!r && toHex(r) === root.toLowerCase(); } catch { return false; }
}

export const DayRootSchema = z.object({
  v: z.literal(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  alg: z.literal(HISTORY_ALG),
  merkleRoot: z.string().regex(/^[0-9a-f]{64}$/),
  count: z.number().int().nonnegative(),
  /** hash of the previous signed day-root record (null for the first day) */
  prevRecordHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  /** the Concordium transaction and block that anchored the previous root (null for the first day) */
  prevAnchor: z.object({ txHash: z.string(), blockHash: z.string() }).nullable(),
});
export type DayRoot = z.infer<typeof DayRootSchema>;
export interface SignedDayRoot { record: DayRoot; pk: string; sig: string }

const rootBytes = (r: DayRoot) => new Uint8Array([...new TextEncoder().encode(HISTORY_DOMAIN), ...canonicalBytes(DayRootSchema.parse(r))]);
export const recordHash = (s: SignedDayRoot): string => sha256hex(canonicalBytes({ record: s.record, pk: s.pk, sig: s.sig }));
/** The 36-byte RegisterData payload: "QH1R" + record hash. */
export const anchorMemo = (s: SignedDayRoot): Uint8Array => new Uint8Array([...new TextEncoder().encode(ANCHOR_PREFIX), ...fromHex(recordHash(s))]);

export const generateHistoryKeys = () => slh_dsa_sha2_128s.keygen();
export const historyKeyHash = (pk: Uint8Array | string): string => sha256hex(typeof pk === 'string' ? fromHex(pk) : pk);

export function signDayRoot(rec: DayRoot, keys: { secretKey: Uint8Array; publicKey: Uint8Array }): SignedDayRoot {
  return { record: rec, pk: toHex(keys.publicKey), sig: toHex(slh_dsa_sha2_128s.sign(rootBytes(rec), keys.secretKey)) };
}
export function verifyDayRootSig(s: SignedDayRoot, pinnedPkSha256?: string): boolean {
  try {
    if (pinnedPkSha256 && historyKeyHash(s.pk) !== pinnedPkSha256.toLowerCase()) return false;
    return slh_dsa_sha2_128s.verify(fromHex(s.sig), rootBytes(s.record), fromHex(s.pk));
  } catch { return false; }
}

export function buildDay(date: string, seals: QSeal[], keys: { secretKey: Uint8Array; publicKey: Uint8Array }, prev?: { signed: SignedDayRoot; anchor: { txHash: string; blockHash: string } } | null) {
  const ids = seals.map(sealId);
  const record: DayRoot = DayRootSchema.parse({ v: 1, date, alg: HISTORY_ALG, merkleRoot: merkleRoot(ids), count: ids.length, prevRecordHash: prev ? recordHash(prev.signed) : null, prevAnchor: prev ? prev.anchor : null });
  return { signed: signDayRoot(record, keys), ids };
}

/** What `qhands verify-day` consumes. Contains the sealed events themselves so nothing is taken on trust. */
export interface DayBundle { signed: SignedDayRoot; seals: QSeal[]; anchor?: { txHash: string; blockHash?: string } | null; previous?: DayBundle['signed'] | null }

export interface DayVerdict { ok: boolean; checks: { name: string; ok: boolean; detail?: string }[] }
/**
 * Offline verification that does not trust Ed25519: the root is checked with SLH-DSA, every seal's ML-DSA-65 half is checked,
 * the Merkle root is recomputed from the seals, and the link to the previous day's record is compared.
 */
export function verifyDay(b: DayBundle, o: { pinnedHistoryKeySha256?: string; pinnedServiceMldsaSha256?: string } = {}): DayVerdict {
  const checks: DayVerdict['checks'] = [];
  const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, ...(detail ? { detail } : {}) });
  const parsed = DayRootSchema.safeParse(b.signed?.record);
  add('day record is well formed', parsed.success, parsed.success ? undefined : 'schema');
  if (!parsed.success) return { ok: false, checks };
  add(`root signature verifies (${HISTORY_ALG}, hash based; no Ed25519 involved)`, verifyDayRootSig(b.signed, o.pinnedHistoryKeySha256));
  const ids = b.seals.map(sealId);
  add('seal count equals the signed count', ids.length === b.signed.record.count, `${ids.length} vs ${b.signed.record.count}`);
  add('Merkle root recomputed from the seals equals the signed root', merkleRoot(ids) === b.signed.record.merkleRoot);
  add('all seals are dated this day', b.seals.every(s => s.receipt.at.slice(0, 10) === b.signed.record.date));
  const pq = b.seals.map(s => verifyQSealPqOnly(s, o.pinnedServiceMldsaSha256));
  add(`every seal's ML-DSA-65 signature verifies (${pq.filter(Boolean).length}/${pq.length})`, pq.every(Boolean));
  if (ids.length) { const j = Math.floor(ids.length / 2); add('an inclusion proof for a sample seal verifies', verifyInclusion(ids[j]!, inclusionProof(ids, j), b.signed.record.merkleRoot)); }
  if (b.signed.record.prevRecordHash) {
    add('previous day record is supplied', !!b.previous);
    if (b.previous) {
      add('previous record hash matches the link', recordHash(b.previous) === b.signed.record.prevRecordHash);
      add('previous record is signed with the same history key and verifies', b.previous.pk === b.signed.pk && verifyDayRootSig(b.previous));
    }
  } else add('first day: no previous link', true);
  return { ok: checks.every(c => c.ok), checks };
}
