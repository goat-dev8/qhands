import { describe, it, expect } from 'vitest';
import { VerifierRefusal } from '@qhands/chain';
import { VerifiablePresentationV1 } from '@concordium/web-sdk';
const { revealRequestedStatements } = VerifiablePresentationV1 as any;
import { KeyStore, VerifierCore, type V1Port, revealedResidence, holderCredId, credentialValidToMs, canonicalJson, issueRequestMac, checkRequestMac, V1_REQUEST_TTL_MS } from '../src/index.js';
import { FakeChain, fakeChainView, ADDR } from '../../api/test/fake-chain.js';
import { FakePolicy } from '../../api/test/fake-policy.js';

const REQUEST = { type: 'ConcordiumVerificationRequestV1', context: { nonce: 'ab', given: [{ label: 'ConnectionID', context: 'acc' }] }, credentialStatements: [{ type: 'account', statement: [{ type: 'AttributeInRange', attributeTag: 'dob' }, { type: 'RevealAttribute', attributeTag: 'countryOfResidence' }] }], transactionRef: 'aa'.repeat(32) };
const okAudit = (over: Record<string, unknown> = {}, seen: unknown[] = []): V1Port => ({
  createRequest: async () => ({ requestJson: structuredClone(REQUEST), vraTx: 'aa'.repeat(32) }),
  audit: async o => { seen.push(o.requestJson); return ({ ok: true, vraTx: 'aa'.repeat(32), vaaTx: 'bb'.repeat(32), holderAccount: ADDR.worker, residence: 'DK', validToMs: null, nodeVerified: true, ...over }) as never; },
});
const mk = (v1: V1Port, clock = { t: Date.now() }) => {
  const chain = new FakeChain(); const policy = new FakePolicy(chain);
  return { policy, clock, core: new VerifierCore(new KeyStore(Buffer.alloc(32, 7)), fakeChainView(chain), { policy, v1, requirePolicyAttest: true, now: () => new Date(clock.t) }) };
};
const code = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e) { return e instanceof VerifierRefusal ? e.code : 'OTHER:' + String(e); } };
/** asks the verifier for a request (as the API does), then presents it back */
const issued = async (t: ReturnType<typeof mk>, account = ADDR.worker) => {
  const r = await t.core.createV1Request({ workerAccount: account });
  return { workerAccount: account, requestJson: r.requestJson, requestMac: r.requestMac, presentationJson: { fake: 'presentation' } };
};

describe('V1 requestMac (security fix: the verifier records only requests it issued)', () => {
  it('createV1Request returns the anchored request, its VRA tx, a MAC and an expiry 30 minutes ahead', async () => {
    const t = mk(okAudit()); const r = await t.core.createV1Request({ workerAccount: ADDR.worker });
    expect(r.vraTx).toBe('aa'.repeat(32)); expect(r.requestMac).toMatch(/^v1\.\d{13}\.[0-9a-f]{64}$/);
    expect(r.expiresAtMs - t.clock.t).toBe(V1_REQUEST_TTL_MS);
  });
  it('records with a valid MAC, even when the browser re-ordered the JSON keys', async () => {
    const t = mk(okAudit()); const q = await issued(t);
    const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(q.requestJson as object).reverse())));
    expect(canonicalJson(reordered)).toBe(canonicalJson(q.requestJson));
    expect(await t.core.recordFromPresentation({ ...q, requestJson: reordered })).toMatchObject({ mode: 'V1', vaaTx: 'bb'.repeat(32), residence: 'DK' });
  });
  it('refuses without a MAC, with a malformed MAC and with a forged MAC; no chain call is made', async () => {
    const seen: unknown[] = []; const t = mk(okAudit({}, seen)); const q = await issued(t);
    expect(await code(t.core.recordFromPresentation({ ...q, requestMac: undefined as never }))).toBe('request_not_issued');
    expect(await code(t.core.recordFromPresentation({ ...q, requestMac: 'v1.123.zz' }))).toBe('request_not_issued');
    expect(await code(t.core.recordFromPresentation({ ...q, requestMac: q.requestMac.slice(0, -4) + '0000' }))).toBe('request_not_issued');
    expect(await code(t.core.recordFromPresentation({ ...q, requestMac: issueRequestMac(Buffer.alloc(32, 9), ADDR.worker, t.clock.t, q.requestJson) }))).toBe('request_not_issued');
    expect(seen).toHaveLength(0); expect(t.policy.calls).toHaveLength(0);
  });
  it('refuses a tampered request: easier claims (no age statement) or another nonce, with the original MAC', async () => {
    const seen: unknown[] = []; const t = mk(okAudit({}, seen)); const q = await issued(t);
    const easier = structuredClone(q.requestJson) as typeof REQUEST; easier.credentialStatements[0].statement = [{ type: 'RevealAttribute', attributeTag: 'countryOfResidence' }];
    expect(await code(t.core.recordFromPresentation({ ...q, requestJson: easier }))).toBe('request_not_issued');
    const otherNonce = structuredClone(q.requestJson) as typeof REQUEST; otherNonce.context.nonce = 'cd';
    expect(await code(t.core.recordFromPresentation({ ...q, requestJson: otherNonce }))).toBe('request_not_issued');
    expect(seen).toHaveLength(0);
  });
  it('refuses a MAC issued for another account (a request cannot be moved to a different worker)', async () => {
    const t = mk(okAudit()); const q = await issued(t, ADDR.agent);
    expect(await code(t.core.recordFromPresentation({ ...q, workerAccount: ADDR.worker }))).toBe('request_not_issued');
  });
  it('a presentation made with another account\'s credential is refused BEFORE any audit anchor, names that account, and the request stays usable', async () => {
    const seen: unknown[] = []; let holder = ADDR.agent;
    const t = mk({ ...okAudit({}, seen), holderOf: async () => holder }); const q = await issued(t);
    const err: any = await t.core.recordFromPresentation(q).catch(e => e);
    expect(err.code).toBe('holder_mismatch'); expect(String(err.message)).toContain(ADDR.agent); expect(String(err.message)).toContain(ADDR.worker); expect(String(err.message)).toMatch(/account selector/);
    expect(seen).toHaveLength(0); expect(t.policy.calls).toHaveLength(0);
    holder = ADDR.worker;
    expect(await code(t.core.recordFromPresentation(q))).toBe('OK');
  });
  it('refuses a replay: the same issued request records once only', async () => {
    const t = mk(okAudit()); const q = await issued(t);
    expect(await code(t.core.recordFromPresentation(q))).toBe('OK');
    expect(await code(t.core.recordFromPresentation(q))).toBe('request_replayed');
    expect(t.policy.calls.filter(c => c.method === 'record_worker')).toHaveLength(1);
  });
  it('refuses two parallel presentations of one request (only one reaches the chain)', async () => {
    const t = mk(okAudit()); const q = await issued(t);
    const r = await Promise.all([code(t.core.recordFromPresentation(q)), code(t.core.recordFromPresentation(q))]);
    expect(r.sort()).toEqual(['OK', 'request_replayed']);
  });
  it('refuses an expired request (older than 30 minutes) and one dated in the future', async () => {
    const t = mk(okAudit()); const q = await issued(t);
    t.clock.t += V1_REQUEST_TTL_MS + 1;
    expect(await code(t.core.recordFromPresentation(q))).toBe('request_expired');
    const k = Buffer.alloc(32, 7); const now = Date.now();
    expect(checkRequestMac(k, ADDR.worker, REQUEST, issueRequestMac(k, ADDR.worker, now + 10 * 60_000, REQUEST), now)).toMatchObject({ ok: false, code: 'request_not_issued' });
  });
  it('a failed presentation (no VAA) does not burn the request; it may be retried inside the window', async () => {
    let fail = true; const base = okAudit();
    const t = mk({ ...base, audit: async o => fail ? { ok: false, reason: 'user cancelled' } : base.audit(o) }); const q = await issued(t);
    expect(await code(t.core.recordFromPresentation(q))).toBe('presentation_refused');
    fail = false; expect(await code(t.core.recordFromPresentation(q))).toBe('OK');
  });
});

describe('recordFromPresentation (V1 path, port faked: the live run is in evidence/)', () => {
  it('records the worker with the VAA tx hash, the revealed residence and an expiry, and view_worker shows it', async () => {
    const t = mk(okAudit()); const r = await t.core.recordFromPresentation(await issued(t));
    expect(r).toMatchObject({ mode: 'V1', vaaTx: 'bb'.repeat(32), residence: 'DK' });
    const w = await t.policy.viewWorker(ADDR.worker);
    expect(w).toMatchObject({ ok: true, value: { vaaTx: 'bb'.repeat(32), residence: 'DK' } });
    expect((w as any).value.expiresMs).toBeLessThanOrEqual(Date.now() + 90 * 86_400_000 + 1000);
  });
  it('refuses a presentation made with a credential of another account (holder binding)', async () => {
    const t = mk(okAudit({ holderAccount: ADDR.agent })); expect(await code(t.core.recordFromPresentation(await issued(t)))).toBe('holder_mismatch');
    expect(t.policy.calls).toHaveLength(0);
  });
  it('refuses when the verifier-side check fails (no VAA, e.g. a minor)', async () => {
    const t = mk({ ...okAudit(), audit: async () => ({ ok: false, reason: 'age statement not satisfied' }) }); expect(await code(t.core.recordFromPresentation(await issued(t)))).toBe('presentation_refused');
    expect(t.policy.calls).toHaveLength(0);
  });
  it('refuses without a revealed residence, and clamps the expiry to the credential validity', async () => {
    const a = mk(okAudit({ residence: null })); expect(await code(a.core.recordFromPresentation(await issued(a)))).toBe('no_residence');
    const b = mk(okAudit({ validToMs: Date.now() - 1 })); expect(await code(b.core.recordFromPresentation(await issued(b)))).toBe('credential_expired');
    const t = mk(okAudit({ validToMs: Date.now() + 5 * 86_400_000 })); const r = await t.core.recordFromPresentation(await issued(t));
    expect(r.expiresMs).toBeLessThanOrEqual(Date.now() + 5 * 86_400_000 + 1000);
  });
  it('without a V1 port it refuses', async () => {
    const chain = new FakeChain(); const core = new VerifierCore(new KeyStore(Buffer.alloc(32, 7)), fakeChainView(chain), { policy: new FakePolicy(chain) });
    expect(await code(core.recordFromPresentation({ workerAccount: ADDR.worker, requestJson: {}, requestMac: 'x', presentationJson: {} }))).toBe('v1_unavailable');
    expect(await code(core.createV1Request({ workerAccount: ADDR.worker }))).toBe('v1_unavailable');
  });
  it('extractors read the revealed country and the credential id from a presentation JSON', () => {
    const pj = { verifiableCredential: [{ credentialSubject: { id: 'did:ccd:testnet:cred:' + 'ab'.repeat(48), statement: [{ type: 'AttributeInRange', attributeTag: 'dob' }, ...revealRequestedStatements([{ type: 'RevealAttribute', attributeTag: 'countryOfResidence' }], { countryOfResidence: 'DK' })] }, validUntil: '2027-06-01T00:00:00Z' }] };
    expect(revealedResidence(pj)).toBe('DK'); expect(credentialValidToMs(pj)).toBe(Date.parse('2027-06-01T00:00:00Z')); expect(revealedResidence({ verifiableCredential: [{ credentialSubject: { statement: [{ type: 'AttributeValue', attributeTag: 'countryOfResidence', attributeValue: 'DK ' }] } }] })).toBeNull(); expect(holderCredId(pj)).toBe('ab'.repeat(48)); expect(revealedResidence({})).toBeNull();
  });
});

describe('buildWorkerClaims (real SDK builder, no chain)', () => {
  it('asks for 18+ (dob range) and reveals countryOfResidence, accepting every listed testnet identity provider', async () => {
    const { buildWorkerClaims } = await import('../src/v1-real.js');
    const c = JSON.parse(JSON.stringify(buildWorkerClaims([0, 1, 2])));
    const s = JSON.stringify(c);
    expect(s).toContain('countryOfResidence'); expect(s).toContain('RevealAttribute'); expect(s).toContain('AttributeInRange'); expect(s).toContain('dob');
    expect(s).toContain('did:ccd:testnet:idp:1');
  });
});
