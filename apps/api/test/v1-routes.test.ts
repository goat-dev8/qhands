import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateHybridKeys } from '@qhands/receipt';
import { KeyStore, VerifierCore, type V1Port } from '@qhands/verifier';
import { Hands, TaskBook, createApp, DevVerifier } from '../src/index.js';
import { EvidenceStore } from '../src/demo/evidence.js';
import { FakeChain, fakeChainView, fakeRegistry, ADDR } from './fake-chain.js';
import { FakePolicy } from './fake-policy.js';

const REQ = { type: 'ConcordiumVerificationRequestV1', context: { nonce: 'ab' }, credentialStatements: [{ statement: [{ type: 'AttributeInRange', attributeTag: 'dob' }] }] };
function rig(audit?: V1Port['audit']) {
  const chain = new FakeChain(); const policy = new FakePolicy(chain);
  const v1: V1Port = {
    createRequest: async () => ({ requestJson: structuredClone(REQ), vraTx: 'aa'.repeat(32) }),
    audit: audit ?? (async () => ({ ok: true, vraTx: 'aa'.repeat(32), vaaTx: 'bb'.repeat(32), holderAccount: ADDR.worker, residence: 'DK', validToMs: null, nodeVerified: true })),
  };
  const core = new VerifierCore(new KeyStore(Buffer.alloc(32, 7)), fakeChainView(chain), { policy, v1, requirePolicyAttest: true });
  const hands = new Hands({ book: new TaskBook(':memory:'), chain, policy, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: core });
  const app = createApp(hands, { evidence: new EvidenceStore(mkdtempSync(join(tmpdir(), 'qh-v1-'))) });
  return { app, policy };
}
const call = async (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) => {
  const res = await app.fetch(new Request('http://x' + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as any };
};

describe('API V1 routes: /worker/verification/request and /present', () => {
  it('request -> present -> /worker/:account shows V1 from the live contract record', async () => {
    const { app } = rig();
    expect((await call(app, 'GET', `/worker/${ADDR.worker}`)).json.verification.level).toBe('DEV');
    const r = await call(app, 'POST', '/worker/verification/request', { account: ADDR.worker });
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ status: 'ready', vraTx: { hash: 'aa'.repeat(32) } }); expect(r.json.requestMac).toMatch(/^v1\./);
    expect(r.json.vraTx.explorer).toMatch(/^https:\/\/ccdexplorer\.io\/testnet\/transaction\//);
    const p = await call(app, 'POST', '/worker/verification/present', { account: ADDR.worker, request: r.json.request, requestMac: r.json.requestMac, presentation: { p: 1 } });
    expect(p.status).toBe(200); expect(p.json).toMatchObject({ status: 'recorded', residence: 'DK', vaaTx: { hash: 'bb'.repeat(32) } });
    const w = await call(app, 'GET', `/worker/${ADDR.worker}`);
    expect(w.json.verification).toMatchObject({ level: 'V1', ok: true, record: { vaaTx: 'bb'.repeat(32), residence: 'DK' } }); expect(w.json.verification.source).toMatch(/LIVE/);
  });
  it('maps refusals: tampered request 403, replay 409, no MAC 400; the contract is never called', async () => {
    const { app, policy } = rig();
    const r = await call(app, 'POST', '/worker/verification/request', { account: ADDR.worker });
    const tampered = { ...r.json.request, credentialStatements: [] };
    const t = await call(app, 'POST', '/worker/verification/present', { account: ADDR.worker, request: tampered, requestMac: r.json.requestMac, presentation: {} });
    expect(t.status).toBe(403); expect(t.json).toMatchObject({ error: 'request_not_issued', refused: true });
    expect((await call(app, 'POST', '/worker/verification/present', { account: ADDR.worker, request: r.json.request, presentation: {} })).status).toBe(400);
    expect(policy.calls).toHaveLength(0);
    const ok = { account: ADDR.worker, request: r.json.request, requestMac: r.json.requestMac, presentation: {} };
    expect((await call(app, 'POST', '/worker/verification/present', ok)).status).toBe(200);
    const again = await call(app, 'POST', '/worker/verification/present', ok); expect(again.status).toBe(409); expect(again.json.error).toBe('request_replayed');
  });
  it('rate limit: 3 requests per account per UTC day, then 429', async () => {
    const { app } = rig();
    for (let i = 0; i < 3; i++) expect((await call(app, 'POST', '/worker/verification/request', { account: ADDR.worker })).status).toBe(200);
    const r = await call(app, 'POST', '/worker/verification/request', { account: ADDR.worker }); expect(r.status).toBe(429); expect(r.json.error).toBe('rate_limited');
    expect((await call(app, 'POST', '/worker/verification/request', { account: ADDR.agent })).status).toBe(200);
  });
  it('a refused presentation (minor) answers 403 presentation_refused', async () => {
    const { app } = rig(async () => ({ ok: false, reason: 'age statement not satisfied' }));
    const r = await call(app, 'POST', '/worker/verification/request', { account: ADDR.worker });
    const p = await call(app, 'POST', '/worker/verification/present', { account: ADDR.worker, request: r.json.request, requestMac: r.json.requestMac, presentation: {} });
    expect(p.status).toBe(403); expect(p.json.error).toBe('presentation_refused');
  });
});
