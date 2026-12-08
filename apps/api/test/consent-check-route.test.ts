import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { ZodError } from 'zod';
import { ConsentLedger, consentAnchorHex, questionHashHex, type ConsentQuestion } from '@qhands/chain';
import { HandsError } from '../src/errors.js';
import { mountConsentRoutes } from '../src/consent-routes.js';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const q = { kind: 'hire_human', agentToken: '1716', task: 'Is the cafe open? @ Cafe Ruby 55.6761,12.5683 r=300m', wageMicro: '2000000', worker: 'verified human near the place', deadline: '2026-12-10T10:00:00.000Z' };
const TX = 'ef'.repeat(32);
function app(anchor: () => any) {
  const a = new Hono(); const ledger = new ConsentLedger();
  a.onError((err, c) => err instanceof HandsError ? c.json({ error: err.code, message: err.message }, err.httpStatus as 400) : err instanceof ZodError ? c.json({ error: 'bad_request' }, 400) : c.json({ error: 'internal', message: String(err) }, 500));
  mountConsentRoutes(a, { ledger, ownerOf: async t => (t === '1716' ? OWNER : null), read: async () => anchor() });
  const post = (path: string, body: unknown) => a.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { post, ledger };
}
const good = () => ({ found: true, dataHex: consentAnchorHex(questionHashHex({ v: 1, ...q } as ConsentQuestion)), sender: OWNER, blockTimeMs: Date.now() });

describe('POST /consent/check (the consent page confirms its anchor without using it up)', () => {
  it('confirms a finalized anchor from the owner and leaves it usable for the hire', async () => {
    const { post, ledger } = app(good);
    const r = await post('/consent/check', { txHash: TX, question: q }); expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, consumed: false, owner: OWNER });
    expect(ledger.has(TX)).toBe(false);
    expect((await post('/consent/check', { txHash: TX, question: q })).status).toBe(200);
    expect((await post('/consent/redeem', { txHash: TX, question: q })).status).toBe(200);
    const after = await post('/consent/check', { txHash: TX, question: q }); expect(((await after.json()) as any).error).toBe('consent_replayed');
  });
  it('not finalized yet is a 404 consent_not_found; another sender or question is refused by name', async () => {
    expect((await app(() => ({ found: false })).post('/consent/check', { txHash: TX, question: q })).status).toBe(404);
    const ws = await app(() => ({ ...good(), sender: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ' })).post('/consent/check', { txHash: TX, question: q });
    expect(((await ws.json()) as any).error).toBe('consent_wrong_signer');
    const wq = await app(good).post('/consent/check', { txHash: TX, question: { ...q, wageMicro: '3000000' } });
    expect(((await wq.json()) as any).error).toBe('consent_wrong_question');
  });
});
