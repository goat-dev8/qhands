import { describe, it, expect } from 'vitest';
import { VerifierRefusal } from '@qhands/chain';
import { KeyStore, VerifierCore, type V1Port, revealedResidence, holderCredId } from '../src/index.js';
import { FakeChain, fakeChainView, ADDR } from '../../api/test/fake-chain.js';
import { FakePolicy } from '../../api/test/fake-policy.js';

const okAudit = (over: Record<string, unknown> = {}): V1Port => ({
  createRequest: async () => ({ requestJson: { fake: 'request' }, vraTx: 'aa'.repeat(32) }),
  audit: async () => ({ ok: true, vraTx: 'aa'.repeat(32), vaaTx: 'bb'.repeat(32), holderAccount: ADDR.worker, residence: 'DK', validToMs: null, nodeVerified: true, ...over }) as never,
});
const mk = (v1: V1Port) => { const chain = new FakeChain(); const policy = new FakePolicy(chain); return { policy, core: new VerifierCore(new KeyStore(Buffer.alloc(32, 7)), fakeChainView(chain), { policy, v1, requirePolicyAttest: true }) }; };
const code = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e) { return e instanceof VerifierRefusal ? e.code : 'OTHER:' + String(e); } };
const req = (over: Record<string, unknown> = {}) => ({ workerAccount: ADDR.worker, requestJson: { fake: 'request' }, presentationJson: { fake: 'presentation' }, ...over });

describe('recordFromPresentation (V1 path, port faked: UNPROVEN live in this file)', () => {
  it('records the worker with the VAA tx hash, the revealed residence and an expiry, and view_worker shows it', async () => {
    const t = mk(okAudit()); const r = await t.core.recordFromPresentation!(req());
    expect(r).toMatchObject({ mode: 'V1', vaaTx: 'bb'.repeat(32), residence: 'DK' });
    const w = await t.policy.viewWorker(ADDR.worker);
    expect(w).toMatchObject({ ok: true, value: { vaaTx: 'bb'.repeat(32), residence: 'DK' } });
    expect((w as any).value.expiresMs).toBeLessThanOrEqual(Date.now() + 90 * 86_400_000 + 1000);
  });
  it('refuses a presentation made with a credential of another account (holder binding)', async () => {
    const t = mk(okAudit({ holderAccount: ADDR.agent })); expect(await code(t.core.recordFromPresentation!(req()))).toBe('holder_mismatch');
    expect(t.policy.calls).toHaveLength(0);
  });
  it('refuses when the verifier-side check fails (no VAA, e.g. a minor)', async () => {
    const t = mk({ ...okAudit(), audit: async () => ({ ok: false, reason: 'age statement not satisfied' }) }); expect(await code(t.core.recordFromPresentation!(req()))).toBe('presentation_refused');
    expect(t.policy.calls).toHaveLength(0);
  });
  it('refuses without a revealed residence, and clamps the expiry to the credential validity', async () => {
    expect(await code(mk(okAudit({ residence: null })).core.recordFromPresentation!(req()))).toBe('no_residence');
    expect(await code(mk(okAudit({ validToMs: Date.now() - 1 })).core.recordFromPresentation!(req()))).toBe('credential_expired');
    const t = mk(okAudit({ validToMs: Date.now() + 5 * 86_400_000 })); const r = await t.core.recordFromPresentation!(req());
    expect(r.expiresMs).toBeLessThanOrEqual(Date.now() + 5 * 86_400_000 + 1000);
  });
  it('without a V1 port it refuses', async () => {
    const chain = new FakeChain(); const core = new VerifierCore(new KeyStore(Buffer.alloc(32, 7)), fakeChainView(chain), { policy: new FakePolicy(chain) });
    expect(await code(core.recordFromPresentation!(req()))).toBe('v1_unavailable');
  });
  it('extractors read the revealed country and the credential id from a presentation JSON', () => {
    const pj = { verifiableCredential: [{ credentialSubject: { id: 'did:ccd:testnet:cred:' + 'ab'.repeat(48), statement: [{ type: 'AttributeInRange', attributeTag: 'dob' }, { type: 'RevealAttribute', attributeTag: 'countryOfResidence' }] }, proof: { proofValue: [{}, { attribute: 'DK' }] } }] };
    expect(revealedResidence(pj)).toBe('DK'); expect(holderCredId(pj)).toBe('ab'.repeat(48)); expect(revealedResidence({})).toBeNull();
  });
});
