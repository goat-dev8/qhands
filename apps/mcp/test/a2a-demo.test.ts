import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { ConsentLedger } from '@qhands/chain';
import { mountA2aDemo } from '../src/a2a-demo.js';

const paid = { status: 'paid', worker: { token: '1722', badge: { state: 'valid' }, cardSha256: 'a'.repeat(64) }, payment: { tx: 'b'.repeat(64), explorer: 'https://testnet.ccdscan.io/?dcount=1&dentity=transaction&dhash=' + 'b'.repeat(64), payer: 'p', payTo: 'q', amountMicro: '100000', asset: 'EUDemo', memo: 'QHX1:' + 'c'.repeat(64), readback: { ok: true } }, attestation: { signatureOk: true, ed25519: true, mldsa65: true, pqKeyMatchesChain: true }, response: { match: true } };
const mk = (hire: any, perDay = 2) => { const app = new Hono(); mountA2aDemo(app, { payer: { token: '1716' } as never, hire, ledger: new ConsentLedger(), endpoint: 'https://x/x402/worker', workerToken: '1722', perDay, maxPriceMicro: 200000n, fetchDoc: async () => Buffer.from('doc') }); return app; };
const wait = async (app: Hono, id: string) => { for (let i = 0; i < 50; i++) { const j = (await (await app.request('/x402/demo/run/' + id)).json() as any).job; if (j.state !== 'running') return j; await new Promise(r => setTimeout(r, 10)); } throw new Error('timeout'); };

describe('a2a live demo route', () => {
  it('runs the real hire path and reports tx, steps and the signed result', async () => {
    let seen: any; const app = mk(async (_p: any, i: any) => { seen = i; return paid; });
    const r = await app.request('/x402/demo/run', { method: 'POST', body: '{}' }); expect(r.status).toBe(202);
    const j = await wait(app, ((await r.json()) as any).jobId);
    expect(j.state).toBe('done'); expect(j.result.tx).toBe('b'.repeat(64)); expect(j.steps.every((s: any) => s.status === 'done')).toBe(true);
    expect(seen.task.expectedSha256).toMatch(/^[0-9a-f]{64}$/); expect(seen.workerToken).toBe('1722');
  });
  it('shows a refusal honestly and keeps the daily limit', async () => {
    const app = mk(async () => ({ status: 'refused', stage: 'badge', code: 'x', reason: 'no', retry: false }), 1);
    const r = await app.request('/x402/demo/run', { method: 'POST', body: '{}' });
    const j = await wait(app, ((await r.json()) as any).jobId); expect(j.state).toBe('failed'); expect(j.error).toContain('Nothing moved');
    expect((await app.request('/x402/demo/run', { method: 'POST', body: '{}' })).status).toBe(429);
  });
  it('rejects a bad custom document', async () => {
    const app = mk(async () => paid);
    expect((await app.request('/x402/demo/run', { method: 'POST', body: JSON.stringify({ url: 'http://a', expectedSha256: 'zz' }) })).status).toBe(400);
  });
});
