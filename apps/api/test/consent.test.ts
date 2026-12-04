import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { ConsentLedger, consentAnchorHex, questionHashHex, type ConsentQuestion } from '@qhands/chain';
import { HandsError } from '../src/errors.js';
import { ZodError } from 'zod';
import { mountConsentRoutes } from '../src/consent-routes.js';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const q = { kind: 'hire_agent', agentToken: '1716', task: 'verify a document hash', wageMicro: '2000000', worker: 'agent:1722:PAY', deadline: '2026-12-05T10:00:00.000Z' };
const TX = 'cd'.repeat(32);
function app(anchorOf: () => any = () => ({ found: true, dataHex: consentAnchorHex(questionHashHex({ v: 1, ...q } as ConsentQuestion)), sender: OWNER, blockTimeMs: Date.now() })) {
  const a = new Hono();
  // the same error mapping as createApp
  a.onError((err, c) => err instanceof HandsError ? c.json({ error: err.code, message: err.message }, err.httpStatus as 400) : err instanceof ZodError ? c.json({ error: 'bad_request' }, 400) : c.json({ error: 'internal', message: String(err) }, 500));
  mountConsentRoutes(a, { ledger: new ConsentLedger(), capMicro: () => 1_000_000n, ownerOf: async t => (t === '1716' ? OWNER : null), read: async () => anchorOf() });
  const post = (path: string, body: unknown) => a.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { a, post };
}
describe('consent API', () => {
  it('reports the cap', async () => { const { a } = app(); const j: any = await (await a.request('/consent/cap')).json(); expect(j.capMicro).toBe('1000000'); });
  it('a question above the cap says consent is required and returns what the owner anchors; at the cap it does not', async () => {
    const { post } = app(); const hi: any = await (await post('/consent/questions', q)).json();
    expect(hi.required).toBe(true); expect(hi.anchorDataHex).toBe(consentAnchorHex(hi.questionHash)); expect(hi.owner).toBe(OWNER);
    const eq: any = await (await post('/consent/questions', { ...q, wageMicro: '1000000' })).json(); expect(eq.required).toBe(false);
  });
  it('an unknown or inactive agent token is a 404', async () => { const { post } = app(); expect((await post('/consent/questions', { ...q, agentToken: '5' })).status).toBe(404); });
  it('redeems the owner anchor once; the second use is refused as replayed', async () => {
    const { post } = app(); const ok = await post('/consent/redeem', { txHash: TX, question: q }); expect(ok.status).toBe(200);
    const again = await post('/consent/redeem', { txHash: TX, question: q }); expect(again.status).toBe(403); expect(((await again.json()) as any).error).toBe('consent_replayed');
  });
  it('a wrong question hash is refused', async () => { const { post } = app(); const r = await post('/consent/redeem', { txHash: TX, question: { ...q, wageMicro: '2000001' } }); expect(r.status).toBe(403); expect(((await r.json()) as any).error).toBe('consent_wrong_question'); });
  it('a failed chain read is 503, not a refusal of the owner', async () => { const { post } = app(() => { throw new Error('node down'); }); expect((await post('/consent/redeem', { txHash: TX, question: q })).status).toBe(503); });
  it('bad input is a 400-class error', async () => { const { post } = app(); expect((await post('/consent/questions', { kind: 'x' })).status).toBeGreaterThanOrEqual(400); });
});
