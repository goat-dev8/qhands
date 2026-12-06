import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateHybridKeys, generateHistoryKeys, makeQSeal, dataHashOf, sealId, verifyDay, verifyInclusion } from '@qhands/receipt';
import { Hands, TaskBook, createApp, DevVerifier, closeDueDays, mountHistoryRoutes } from '../src/index.js';
import { Hono } from 'hono';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from './fake-chain.js';

function rig(now: () => Date) {
  const chain = new FakeChain(); const keys = generateHybridKeys();
  const hands = new Hands({ book: new TaskBook(':memory:'), chain, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: keys, historyKeys: generateHistoryKeys(), verifier: fakeVerifier(chain).core, now, cfg: { arbiterSecret: 'x' } });
  const seal = (day: string, i: number) => { const s = makeQSeal({ kind: (['post', 'accept', 'proof', 'attest', 'release'] as const)[i % 5]!, taskId: `T-test${i}`, at: `${day}T12:00:${String(10 + i).padStart(2, '0')}.000Z`, actor: 'selftest', dataHash: dataHashOf({ day, i }), refs: {} }, hands.keys); hands.book.addSeal(sealId(s), s.receipt.taskId, s.receipt.kind, s.receipt.at, JSON.stringify(s)); return sealId(s); };
  return { hands, chain, seal, app: createApp(hands) };
}
const get = async (app: { request: (p: string) => Response | Promise<Response> }, p: string) => { const r = await Promise.resolve(app.request(p)); return { status: r.status, body: await r.json() as any }; };

describe('history: scheduler, proofs and the repository archive', () => {
  it('closes every finished day with seals, oldest first, never today, and chains them', async () => {
    const r = rig(() => new Date('2026-12-06T10:00:00Z'));
    r.seal('2026-12-04', 0); r.seal('2026-12-04', 1); r.seal('2026-12-05', 2); r.seal('2026-12-06', 3);
    const out = await closeDueDays(r.hands, new Date('2026-12-06T10:00:00Z'));
    expect(out.closed).toEqual(['2026-12-04', '2026-12-05']); expect(out.failed).toBeUndefined();
    expect((await get(r.app, '/history/2026-12-06')).status).toBe(404); // today stays open
    const b2 = (await get(r.app, '/history/2026-12-05')).body; expect(b2.signed.record.prevAnchor.txHash).toBe((await get(r.app, '/history/2026-12-04')).body.anchor.txHash);
    expect(verifyDay(b2).ok).toBe(true);
    expect((await closeDueDays(r.hands, new Date('2026-12-06T10:00:00Z'))).closed).toEqual([]); // nothing to do twice
    const h = (await get(r.app, '/history')).body; expect(h.roots.map((x: any) => x.date)).toEqual(['2026-12-04', '2026-12-05']);
  });
  it('serves a per-seal inclusion proof that recomputes to the signed Merkle root', async () => {
    const r = rig(() => new Date('2026-12-06T10:00:00Z')); const ids = [0, 1, 2, 3, 4].map(i => r.seal('2026-12-04', i));
    await closeDueDays(r.hands, new Date('2026-12-06T10:00:00Z'));
    for (const id of ids) { const p = (await get(r.app, `/history/2026-12-04/proof/${id}`)).body; expect(p.selfCheck).toBe(true); expect(verifyInclusion(id, p.inclusion, p.signedRoot.record.merkleRoot)).toBe(true); expect(p.anchor.txHash).toMatch(/^[0-9a-f]{64}$/); }
    expect((await get(r.app, `/history/2026-12-04/proof/${'0'.repeat(64)}`)).body.error).toBe('seal_not_in_day');
    expect((await get(r.app, '/history/2026-12-04/proof/zz')).status).toBe(400);
  });
  it('a day the database does not know is served from the repository archive, and a missing one still answers no_day_root', async () => {
    const a = rig(() => new Date('2026-12-06T10:00:00Z')); a.seal('2026-12-04', 0); await closeDueDays(a.hands, new Date('2026-12-06T10:00:00Z'));
    const bundle = (await get(a.app, '/history/2026-12-04')).body; const dir = mkdtempSync(join(tmpdir(), 'qh-arch-')); writeFileSync(join(dir, 'day-2026-12-04.json'), JSON.stringify(bundle));
    const fresh = rig(() => new Date('2026-12-06T10:00:00Z')); const app = new Hono(); app.onError((e: any, c) => c.json({ error: e.code }, e.httpStatus ?? 500)); mountHistoryRoutes(app, fresh.hands, { archive: dir });
    const got = await get(app, '/history/2026-12-04'); expect(got.body.source).toBe('repository-archive'); expect(verifyDay(got.body).ok).toBe(true);
    const id = sealId(bundle.seals[0]); expect((await get(app, `/history/2026-12-04/proof/${id}`)).body.selfCheck).toBe(true);
    expect((await get(app, '/history/2026-12-03')).body.error).toBe('no_day_root');
  });
});
