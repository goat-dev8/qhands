import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { ConsentLedger, signControl, verifyControlWithKeys, localKeySigner, newEdKey, walletConsentMessage, type ConsentQuestion } from '@qhands/chain';
import { mountConsentRoutes } from '../src/consent-routes.js';
import { HandsError } from '../src/errors.js';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const Q: ConsentQuestion = { v: 1, kind: 'hire_human', agentToken: '1716', task: 'Is the shop open?', wageMicro: '2000000', worker: 'verified human near the place', deadline: '2026-12-06T10:00:00.000Z' };
function rig(now = Date.parse('2026-12-05T10:00:00.000Z')) {
  const k = newEdKey(); const app = new Hono();
  app.onError((e, c) => e instanceof HandsError ? c.json({ error: e.code, message: e.message }, e.httpStatus as 400) : c.json({ error: 'internal', message: String(e) }, 500));
  mountConsentRoutes(app, { ledger: new ConsentLedger(), ownerOf: async t => t === '1716' ? OWNER : null, now: () => now, verifyControl: async (a, m, s) => ({ ok: await verifyControlWithKeys(a, m, s as never, { 0: k.publicKey }, 1) }) });
  const post = async (p: string, body: unknown) => { const r = await app.request(p, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }); return { status: r.status, json: await r.json() as any }; };
  return { post, k };
}
describe('wallet consent routes', () => {
  it('message -> signature by the owner key -> verify ok (dry), a stranger or a changed wage is 403', async () => {
    const { post, k } = rig();
    const m = await post('/consent/wallet-message', Q);
    expect(m.status).toBe(200); expect(m.json).toMatchObject({ required: true, owner: OWNER, signWith: OWNER }); expect(m.json.message).toBe(walletConsentMessage(Q, m.json.issuedAt));
    const sig = await signControl(OWNER, m.json.message, [localKeySigner(0, k.signingKey)]);
    const ok = await post('/consent/wallet-verify', { question: Q, issuedAt: m.json.issuedAt, signature: sig });
    expect(ok.status).toBe(200); expect(ok.json).toMatchObject({ ok: true, owner: OWNER, consumed: false });
    expect((await post('/consent/wallet-verify', { question: { ...Q, wageMicro: '9000000' }, issuedAt: m.json.issuedAt, signature: sig })).status).toBe(403);
    const stranger = newEdKey(); const bad = await signControl(OWNER, m.json.message, [localKeySigner(0, stranger.signingKey)]);
    expect((await post('/consent/wallet-verify', { question: Q, issuedAt: m.json.issuedAt, signature: bad })).json.error).toBe('consent_wrong_signer');
  });
  it('below the cap the message route says consent is not required', async () => {
    const { post } = rig(); expect((await post('/consent/wallet-message', { ...Q, wageMicro: '1000000' })).json.required).toBe(false);
  });
  it('an unknown agent token is a 404', async () => { const { post } = rig(); expect((await post('/consent/wallet-message', { ...Q, agentToken: '5' })).status).toBe(404); });
});
