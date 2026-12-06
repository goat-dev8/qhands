import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Hono } from 'hono';
import { REPO_ROOT } from '@qhands/chain';
import { sealId, inclusionProof, merkleRoot, verifyInclusion, recordHash, historyKeyHash, type DayBundle } from '@qhands/receipt';
import { HandsError } from './errors.js';
import type { Hands } from './service.js';

/**
 * Daily history routes, durable on two levels:
 *  1. the closed root lives in the API database (kept in Postgres across redeploys) and is served from there;
 *  2. a day bundle that was exported into the repository (evidence/history/day-YYYY-MM-DD.json, `pnpm history:export`) is served when the database does not
 *     know the day, so a lost or reset database does not make an anchored, published root disappear. Nothing is trusted: the verifier re-checks the SLH-DSA
 *     signature, the Merkle root, every seal and the Concordium anchor.
 * The chain itself only stores "QH1R" + the record hash (36 bytes), so the record, the seals and the signature cannot be rebuilt from the chain alone;
 * they have to be stored somewhere, and these two places are where they are.
 */
export const archiveDir = (env = process.env) => env.QHANDS_HISTORY_ARCHIVE ?? resolve(REPO_ROOT, 'evidence/history');

type Bundle = DayBundle & { date: string; historyKeySha256?: string; serviceMlDsaSha256?: string; anchorExplorer?: string | null; source?: 'database' | 'repository-archive' };

export function archivedDay(date: string, dir = archiveDir()): Bundle | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const f = resolve(dir, `day-${date}.json`);
  if (!existsSync(f)) return null;
  try { const b = JSON.parse(readFileSync(f, 'utf8')) as Bundle; return b?.signed?.record?.date === date ? { ...b, source: 'repository-archive' } : null; } catch { return null; }
}

/** An inclusion proof of one sealed event in a day root, from a bundle. Null when the seal is not in the day. */
export function sealProof(b: Bundle, id: string) {
  const ids = b.seals.map(sealId); const index = ids.indexOf(id.toLowerCase());
  if (index < 0) return null;
  const proof = inclusionProof(ids, index);
  return {
    date: b.date, sealId: ids[index]!, seal: b.seals[index]!, leaf: 'SHA-256(0x00 || sealId)', node: 'SHA-256(0x01 || left || right) (RFC 6962 shape)', inclusion: proof,
    merkleRoot: b.signed.record.merkleRoot, rootMatchesRecomputed: merkleRoot(ids) === b.signed.record.merkleRoot, selfCheck: verifyInclusion(ids[index]!, proof, b.signed.record.merkleRoot),
    signedRoot: b.signed, recordHash: recordHash(b.signed), historyKeySha256: historyKeyHash(b.signed.pk), anchor: b.anchor ?? null,
    verify: 'pnpm exec qhands-verify day <date> --api <api> --chain (re-checks the SLH-DSA signature, the Merkle root, every seal and the Concordium anchor); the path above recomputes to merkleRoot from the leaf.',
  };
}

export function mountHistoryRoutes(app: Hono, h: Hands, o: { archive?: string } = {}) {
  const day = (date: string): Bundle => {
    try { return { ...h.dayBundle(date), source: 'database' }; }
    catch (e) { if (e instanceof HandsError && e.code === 'no_day_root') { const a = archivedDay(date, o.archive); if (a) return a; } throw e; }
  };
  app.get('/history/:date', c => c.json(day(c.req.param('date'))));
  app.get('/history/:date/proof/:sealId', c => {
    const id = c.req.param('sealId'); if (!/^[0-9a-fA-F]{64}$/.test(id)) throw new HandsError('bad_request', 400, 'sealId must be the 64 hex characters of a seal id (see GET /tasks/:id/qseals).');
    const b = day(c.req.param('date')); const p = sealProof(b, id);
    if (!p) throw new HandsError('seal_not_in_day', 404, 'That seal is not part of this day root.');
    if (!p.rootMatchesRecomputed) throw new HandsError('day_inconsistent', 409, 'The stored seals do not recompute to the signed root for this day.');
    return c.json(p);
  });
}
