import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateHybridKeys } from '@qhands/receipt';
import { KeyStore, VerifierCore, type V1Port } from '@qhands/verifier';
import { newEdKey, signControl, localKeySigner, verifyControlWithKeys } from '@qhands/chain';
import { Hands, TaskBook, createApp, DevVerifier } from '../src/index.js';
import { EvidenceStore } from '../src/demo/evidence.js';
import { businessBindingHash, parseDesignation, designationMessage } from '../src/demo/business-proof.js';
import { FakeChain, fakeChainView, fakeRegistry, ADDR } from './fake-chain.js';
import { FakePolicy } from './fake-policy.js';

const OWNER = ADDR.agent; // registry owner of 7002 in the fake registry
const BIZ = '4o7cu7dRyvKkUGUXdaS6L4JvjbqrvwTshHxDxhNwLBoZs8Q8ob';
const REQ = { type: 'ConcordiumVerificationRequestV1', context: { nonce: 'cd' }, credentialStatements: [{ statement: [{ type: 'RevealAttribute', attributeTag: 'legalName' }] }] };
const okAudit: V1Port['audit'] = async () => ({ ok: true, vraTx: 'aa'.repeat(32), vaaTx: 'dd'.repeat(32), holderAccount: BIZ, residence: null, validToMs: null, nodeVerified: true, revealed: { legalName: 'QHands', legalCountry: 'DK' }, issuerIdp: 2 });

function rig(audit: V1Port['audit'] = okAudit) {
  const chain = new FakeChain(); const policy = new FakePolicy(chain);
  const ownerKey = newEdKey(); chain.controlKeys.set(OWNER, ownerKey.publicKey);
  const kinds: (string | undefined)[] = [];
  const v1: V1Port = { createRequest: async o => { kinds.push(o.kind); return { requestJson: structuredClone(REQ), vraTx: 'aa'.repeat(32) }; }, audit };
  const core = new VerifierCore(new KeyStore(Buffer.alloc(32, 7)), fakeChainView(chain), { policy, v1, requirePolicyAttest: true });
  const hands = new Hands({ book: new TaskBook(':memory:'), chain, policy, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: core });
  const app = createApp(hands, { evidence: new EvidenceStore(mkdtempSync(join(tmpdir(), 'qh-biz-'))) });
  const sign = (m: string, key = ownerKey.signingKey) => signControl(OWNER, m, [localKeySigner(0, key)]);
  return { app, chain, policy, sign, kinds };
}
const call = async (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) => {
  const res = await app.fetch(new Request('http://x' + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as any };
};
async function designate(r: ReturnType<typeof rig>) {
  const m = await call(r.app, 'POST', '/agents/7002/business-proof/designation', { businessAccount: BIZ });
  expect(m.status).toBe(200); expect(m.json.signWith).toBe(OWNER);
  const d = await call(r.app, 'POST', '/agents/7002/business-proof/designate', { message: m.json.message, signature: await r.sign(m.json.message) });
  expect(d.status).toBe(200); expect(d.json).toMatchObject({ status: 'designated', businessAccount: BIZ, owner: OWNER });
  return m.json.message as string;
}

describe('business owner proof: /agents/:token/business-proof', () => {
  it('owner designates, the business account reveals its legal name, a QHB1 binding is anchored, and the agent views show it honestly', async () => {
    const r = rig();
    expect((await call(r.app, 'GET', '/agents/7002/business-proof')).json).toMatchObject({ token: '7002', registryOwner: OWNER, businessProof: null, designation: null });
    const message = await designate(r);
    const q = await call(r.app, 'POST', '/agents/7002/business-proof/request', { account: BIZ });
    expect(q.status).toBe(200); expect(q.json.status).toBe('ready'); expect(r.kinds).toEqual(['business']);
    const p = await call(r.app, 'POST', '/agents/7002/business-proof/present', { account: BIZ, request: q.json.request, requestMac: q.json.requestMac, presentation: {} });
    expect(p.status).toBe(200);
    expect(p.json).toMatchObject({ status: 'recorded', legalName: 'QHands', legalCountry: 'DK' });
    const bp = p.json.businessProof;
    expect(bp).toMatchObject({ owner: OWNER, businessAccount: BIZ, legalName: 'QHands', issuerIdp: 2, simulatedIdentity: true, vaaTx: { hash: 'dd'.repeat(32) }, expired: false });
    expect(bp.issuer).toMatch(/simulated business identities/);
    // the binding anchor carries exactly QHB1 + the recomputable binding hash
    const anchored = [...r.chain.anchored.values()].pop()!;
    expect(anchored).toBe(Buffer.from('QHB1').toString('hex') + bp.bindingHash);
    expect(bp.bindingHash).toBe(businessBindingHash({ token: '7002', owner: OWNER, business: BIZ, legalName: 'QHands', legalCountry: 'DK', vaaTx: 'dd'.repeat(32), designationMessage: message, designationSignature: JSON.stringify(bp.designation.signature) }));
    // anyone can re-check the owner's designation signature with the published message and signature
    expect(bp.designation.message).toBe(message);
    expect(r.policy.calls.filter(c => c.method === 'record_worker')).toHaveLength(0);
    expect((await call(r.app, 'GET', '/agents/7002')).json.businessProof.legalName).toBe('QHands');
    expect((await call(r.app, 'GET', '/agents/7002/owner-proof')).json.businessProof.businessAccount).toBe(BIZ);
    const replay = await call(r.app, 'POST', '/agents/7002/business-proof/present', { account: BIZ, request: q.json.request, requestMac: q.json.requestMac, presentation: {} });
    expect(replay.status).toBe(409);
  });
  it('refuses: no designation, a signature by another key, a message for another owner, a stale message', async () => {
    const r = rig();
    expect((await call(r.app, 'POST', '/agents/7002/business-proof/request', { account: BIZ })).json.error).toBe('not_designated');
    const m = (await call(r.app, 'POST', '/agents/7002/business-proof/designation', { businessAccount: BIZ })).json.message as string;
    const forged = await call(r.app, 'POST', '/agents/7002/business-proof/designate', { message: m, signature: await r.sign(m, newEdKey().signingKey) });
    expect(forged.status).toBe(403); expect(forged.json.error).toBe('bad_signature');
    const other = m.replace(`registry owner: ${OWNER}`, `registry owner: ${ADDR.worker}`);
    expect((await call(r.app, 'POST', '/agents/7002/business-proof/designate', { message: other, signature: await r.sign(other) })).json.error).toBe('not_owner');
    const p = parseDesignation(m)!; const old = designationMessage({ ...p, issuedAt: new Date(Date.now() - 31 * 60_000).toISOString() });
    expect((await call(r.app, 'POST', '/agents/7002/business-proof/designate', { message: old, signature: await r.sign(old) })).status).toBe(410);
    expect((await call(r.app, 'POST', '/agents/7002/business-proof/designation', { businessAccount: OWNER })).status).toBe(400);
    expect((await call(r.app, 'GET', '/agents/7002/business-proof')).json.designation).toBeNull();
  });
  it('a presentation without a legal name, or from another account, stores nothing; a worker request MAC is not valid here', async () => {
    const r = rig(async () => ({ ok: true, vraTx: 'aa'.repeat(32), vaaTx: 'ee'.repeat(32), holderAccount: BIZ, residence: 'DK', validToMs: null, nodeVerified: true, revealed: { countryOfResidence: 'DK' }, issuerIdp: 0 }));
    await designate(r);
    const q = await call(r.app, 'POST', '/agents/7002/business-proof/request', { account: BIZ });
    const p = await call(r.app, 'POST', '/agents/7002/business-proof/present', { account: BIZ, request: q.json.request, requestMac: q.json.requestMac, presentation: {} });
    expect(p.status).toBe(403); expect(p.json.error).toBe('no_legal_name');
    expect((await call(r.app, 'GET', '/agents/7002/business-proof')).json.businessProof).toBeNull();
    // a request issued on the worker path for the same account carries a MAC from another domain
    const w = await call(r.app, 'POST', '/worker/verification/request', { account: BIZ });
    const cross = await call(r.app, 'POST', '/agents/7002/business-proof/present', { account: BIZ, request: w.json.request, requestMac: w.json.requestMac, presentation: {} });
    expect(cross.status).toBe(403); expect(cross.json.error).toBe('request_not_issued');
  });
  it('shares the 3-requests-per-account-per-UTC-day limit', async () => {
    const r = rig(); await designate(r);
    for (let i = 0; i < 3; i++) expect((await call(r.app, 'POST', '/agents/7002/business-proof/request', { account: BIZ })).status).toBe(200);
    expect((await call(r.app, 'POST', '/agents/7002/business-proof/request', { account: BIZ })).status).toBe(429);
  });
  it('the designation signature verifies with the SDK check a third party would run', async () => {
    const k = newEdKey(); const m = designationMessage({ token: '1716', owner: OWNER, business: BIZ, issuedAt: '2026-12-05T00:00:00.000Z' });
    const sig = await signControl(OWNER, m, [localKeySigner(0, k.signingKey)]);
    expect(await verifyControlWithKeys(OWNER, m, sig, { 0: k.publicKey }, 1)).toBe(true);
    expect(await verifyControlWithKeys(OWNER, m.replace('1716', '1717'), sig, { 0: k.publicKey }, 1)).toBe(false);
  });
});
