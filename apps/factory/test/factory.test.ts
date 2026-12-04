import { describe, it, expect, beforeEach } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { pgliteSql, signRequest, type PreparedEscrow } from '@qhands/chain';
import { FactoryStore, FactoryError } from '../src/store.js';
import { FactoryService } from '../src/service.js';
import { createFactoryApp } from '../src/app.js';

const SECRET = 'f'.repeat(48);
const fakePrepare = (async (o: { credNumber: number; agentPublicKey: string }) => ({ address: 'addr-' + o.credNumber, credNumber: o.credNumber, agentKey: o.agentPublicKey }) as unknown as PreparedEscrow) as never;
const key = (c: string) => c.repeat(64);
const nonce = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('') + Math.random().toString(16).slice(2, 18).padEnd(16, '0');

async function make(limits: Partial<ConstructorParameters<typeof FactoryStore>[1]> = {}, taken: number[] = []) {
  const db = new PGlite();
  const sql = pgliteSql(db as never);
  const store = new FactoryStore(sql, { dailyCap: 40, ceiling: 180, startAt: 20, maxPreparesPerTask: 3, ...limits });
  await store.init();
  const svc = new FactoryService(store, {} as never, { isTaken: async n => taken.includes(n) }, fakePrepare);
  let t = 1_800_000_000_000;
  const clock = { now: () => t, set: (v: number) => { t = v; } };
  const app = createFactoryApp(svc, store, SECRET, clock.now);
  const post = (body: unknown, headers?: Record<string, string>, ts = clock.now()) => {
    const raw = JSON.stringify(body);
    return app.request('/escrow', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...(headers ?? signRequest(SECRET, 'POST', '/escrow', raw, ts)) } });
  };
  return { store, svc, app, post, clock };
}

describe('factory HMAC', () => {
  it('accepts a correctly signed reserve', async () => {
    const { post } = await make();
    const r = await post({ op: 'reserve', taskId: 'task-1', nonce: nonce() });
    expect(r.status).toBe(200);
    expect((await r.json() as any).credNumber).toBe(20);
  });
  it('rejects a request with no signature headers', async () => {
    const { post } = await make();
    expect((await post({ op: 'reserve', taskId: 'task-1', nonce: nonce() }, {})).status).toBe(401);
  });
  it('rejects a bad signature, a wrong secret and a tampered body', async () => {
    const { post, app } = await make();
    const body = { op: 'reserve', taskId: 'task-1', nonce: nonce() };
    expect((await post(body, { ...signRequest('x'.repeat(48), 'POST', '/escrow', JSON.stringify(body)) })).status).toBe(401);
    const good = signRequest(SECRET, 'POST', '/escrow', JSON.stringify(body));
    const tampered = await app.request('/escrow', { method: 'POST', body: JSON.stringify({ ...body, taskId: 'task-2' }), headers: good });
    expect(tampered.status).toBe(401);
  });
  it('rejects a timestamp more than 60 s away, in both directions', async () => {
    const { post, clock } = await make();
    const base = clock.now();
    expect((await post({ op: 'reserve', taskId: 'task-1', nonce: nonce() }, undefined, base - 61_000)).status).toBe(401);
    expect((await post({ op: 'reserve', taskId: 'task-1', nonce: nonce() }, undefined, base + 61_000)).status).toBe(401);
    expect((await post({ op: 'reserve', taskId: 'task-1', nonce: nonce() }, undefined, base - 59_000)).status).toBe(200);
  });
  it('rejects a replayed nonce even with a fresh, valid signature', async () => {
    const { post } = await make();
    const n = nonce();
    expect((await post({ op: 'reserve', taskId: 'task-1', nonce: n })).status).toBe(200);
    const again = await post({ op: 'reserve', taskId: 'task-1', nonce: n });
    expect(again.status).toBe(401);
    expect((await again.json() as any).message).toMatch(/replay/);
  });
  it('rejects the identical request replayed byte for byte', async () => {
    const { app, clock } = await make();
    const raw = JSON.stringify({ op: 'reserve', taskId: 'task-1', nonce: nonce() });
    const h = signRequest(SECRET, 'POST', '/escrow', raw, clock.now());
    expect((await app.request('/escrow', { method: 'POST', body: raw, headers: h })).status).toBe(200);
    expect((await app.request('/escrow', { method: 'POST', body: raw, headers: h })).status).toBe(401);
  });
});

describe('credential index', () => {
  it('stays unique when many calls run at the same time', async () => {
    const { svc, store } = await make();
    const got = await Promise.all(Array.from({ length: 24 }, (_, i) => svc.reserve('task-' + i)));
    const nums = got.map(g => g.credNumber);
    expect(new Set(nums).size).toBe(24);
    expect(Math.min(...nums)).toBe(20);
    expect(await store.usedCount()).toBe(24);
  });
  it('gives the same index to parallel calls for the same task', async () => {
    const { svc, store } = await make();
    const got = await Promise.all(Array.from({ length: 8 }, () => svc.reserve('same-task', new Date('2027-01-15T10:00:00Z'))));
    expect(new Set(got.map(g => g.credNumber)).size).toBe(1);
    expect(await store.dailyUsed('2027-01-15')).toBe(1);
  });
  it('skips indexes that exist on chain or were seeded as used', async () => {
    const { svc, store } = await make({}, [21]);
    await store.markTaken([20], 'seed');
    const a = await svc.reserve('a'), b = await svc.reserve('b');
    expect([a.credNumber, b.credNumber]).toEqual([22, 23]);
  });
  it('refuses above the ceiling with a clear error', async () => {
    const { svc } = await make({ ceiling: 22 });
    await svc.reserve('a'); await svc.reserve('b'); await svc.reserve('c');
    await expect(svc.reserve('d')).rejects.toMatchObject({ code: 'index_ceiling', httpStatus: 409 });
  });
});

describe('daily cap', () => {
  it('holds: the next new task is refused and a repeat of an old task is not', async () => {
    const { svc, store } = await make({ dailyCap: 3 });
    const day = new Date(1_800_000_000_000);
    for (const t of ['a', 'b', 'c']) await svc.reserve(t, day);
    await expect(svc.reserve('d', day)).rejects.toBeInstanceOf(FactoryError);
    await expect(svc.reserve('d', day)).rejects.toMatchObject({ code: 'daily_cap', httpStatus: 429 });
    expect((await svc.reserve('a', day)).created).toBe(false);
    expect(await store.dailyUsed(day.toISOString().slice(0, 10))).toBe(3);
  });
  it('holds under parallel calls', async () => {
    const { svc } = await make({ dailyCap: 5 });
    const r = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => svc.reserve('p' + i, new Date(1_800_000_000_000))));
    expect(r.filter(x => x.status === 'fulfilled').length).toBe(5);
    expect(r.filter(x => x.status === 'rejected').every(x => (x as PromiseRejectedResult).reason.code === 'daily_cap')).toBe(true);
  });
  it('resets on the next UTC day', async () => {
    const { svc } = await make({ dailyCap: 1 });
    await svc.reserve('a', new Date('2027-01-15T10:00:00Z'));
    await expect(svc.reserve('b', new Date('2027-01-15T23:59:00Z'))).rejects.toMatchObject({ code: 'daily_cap' });
    expect((await svc.reserve('b', new Date('2027-01-16T00:01:00Z'))).created).toBe(true);
  });
});

describe('prepare', () => {
  const keys = { agent: key('a'), worker: key('b'), verifierA: key('c'), verifierB: key('d') };
  it('prepares for a reserved task, refuses unknown tasks, wrong indexes, and more than 3 prepares', async () => {
    const { post } = await make();
    const res = await (await post({ op: 'reserve', taskId: 'task-1', nonce: nonce() })).json() as any;
    const prep = (taskId: string, credNumber: number) => post({ op: 'prepare', taskId, credNumber, publicKeys: keys, nonce: nonce() });
    expect((await prep('task-1', res.credNumber)).status).toBe(200);
    expect((await prep('nope', res.credNumber)).status).toBe(404);
    expect((await prep('task-1', res.credNumber + 1)).status).toBe(404);
    expect((await prep('task-1', res.credNumber)).status).toBe(200);
    expect((await prep('task-1', res.credNumber)).status).toBe(200);
    expect((await prep('task-1', res.credNumber)).status).toBe(429);
  });
});
