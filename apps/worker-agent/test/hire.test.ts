import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

const CARD = Buffer.from(JSON.stringify({ name: 'w', payment: { payTo: 'PAYTO_ACCOUNT' } }));
const state = { agent: { ok: true, value: { tokenId: '1722', ownerAccount: 'OWNER2', agentWallet: 'PAYTO_ACCOUNT', status: 'Active', agentUri: 'https://card', metadataHashHex: createHash('sha256').update(CARD).digest('hex') } } as any, badge: 'valid' as string, cardBody: CARD };
vi.mock('@qhands/chain', async orig => {
  const m: any = await orig();
  return { ...m, readAgent: async () => state.agent, checkBadge: async () => ({ state: state.badge, reason: state.badge === 'valid' ? 'ok' : 'nope', pqKeyHash: null }), fetchCard: async () => ({ status: 200, body: state.cardBody }) };
});
const { hireAgent } = await import('../src/client.js');
const { ConsentLedger, localKeySigner, newEdKey } = await import('@qhands/chain');

const k = newEdKey();
const payer: any = { token: '1716', fundingAccount: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ', fundingSigners: [localKeySigner(0, k.signingKey)], ownerAccount: '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A', control: { scheme: 'concordium-account', account: 'x', signers: [] } };
const input = (o: object = {}) => ({ endpoint: 'http://worker.test', workerToken: '1722', task: { url: 'https://example.org/d', expectedSha256: 'a'.repeat(64) }, maxPriceMicro: 200000n, deadline: '2026-12-05T10:00:00.000Z', consentLedger: new ConsentLedger(), ...o });
const challenge = (o: any = {}) => {
  const body = { x402Version: 2, error: 'payment required', resource: { url: 'http://worker.test/verify-document-hash' }, accepts: [{ scheme: 'exact', network: 'ccd:4221332d34e1694168c2a0c0b3fd0f27', asset: 'EUDemo', amount: '100000', payTo: 'PAYTO_ACCOUNT', maxTimeoutSeconds: 300, extra: { feePayer: 'X' }, ...o }] };
  return new Response(JSON.stringify(body), { status: 402, headers: { 'payment-required': Buffer.from(JSON.stringify(body)).toString('base64'), 'content-type': 'application/json' } });
};
beforeEach(() => { state.agent = { ok: true, value: { tokenId: '1722', ownerAccount: 'OWNER2', agentWallet: 'PAYTO_ACCOUNT', status: 'Active', agentUri: 'https://card', metadataHashHex: createHash('sha256').update(CARD).digest('hex') } }; state.badge = 'valid'; state.cardBody = CARD; vi.stubGlobal('fetch', vi.fn(async () => challenge())); });

describe('hire_agent checks the worker agent BEFORE any money moves', () => {
  it('refuses to hire itself', async () => { const r: any = await hireAgent(payer, input({ workerToken: '1716' })); expect(r).toMatchObject({ status: 'refused', code: 'self_dealing' }); expect(fetch).not.toHaveBeenCalled(); });
  it('a failed registry read is a retryable refusal, not a verdict', async () => { state.agent = { ok: false, unknown: true, error: '429' }; const r: any = await hireAgent(payer, input()); expect(r).toMatchObject({ status: 'refused', code: 'registry_unknown', retry: true }); expect(fetch).not.toHaveBeenCalled(); });
  it('an unregistered or invalid-badge worker is refused without calling it', async () => {
    state.agent = { ok: true, value: null }; expect(((await hireAgent(payer, input())) as any).code).toBe('not_registered');
    state.agent = { ok: true, value: { tokenId: '1722', ownerAccount: 'O', agentWallet: 'PAYTO_ACCOUNT', status: 'Active', agentUri: 'https://card', metadataHashHex: createHash('sha256').update(CARD).digest('hex') } }; state.badge = 'invalid';
    expect(((await hireAgent(payer, input())) as any).code).toBe('badge_invalid'); expect(fetch).not.toHaveBeenCalled();
    state.badge = 'unknown'; expect(((await hireAgent(payer, input())) as any)).toMatchObject({ code: 'registry_unknown', retry: true });
  });
  it('a card whose bytes do not hash to the on-chain metadata_hash is refused', async () => { state.cardBody = Buffer.from('{"payment":{"payTo":"EVIL"}}'); expect(((await hireAgent(payer, input())) as any).code).toBe('card_hash_mismatch'); expect(fetch).not.toHaveBeenCalled(); });
  it('a card without a payment wallet is refused', async () => { const c = Buffer.from('{"name":"w"}'); state.cardBody = c; state.agent.value.metadataHashHex = createHash('sha256').update(c).digest('hex'); expect(((await hireAgent(payer, input())) as any).code).toBe('no_payment_wallet'); });
  it('a 402 that asks for another wallet than the badge-verified card names is refused', async () => { (fetch as any).mockImplementation(async () => challenge({ payTo: 'ATTACKER' })); expect(((await hireAgent(payer, input())) as any).code).toBe('payto_differs_from_card'); });
  it('refuses to pay unless the card AND the 402 name the payment wallet the registry binds to the worker token (no money moves)', async () => {
    (fetch as any).mockImplementation(async () => challenge());
    state.agent.value.agentWallet = 'REGISTRY_WALLET'; // the registry binds another wallet than the card and the 402 name
    expect(((await hireAgent(payer, input())) as any)).toMatchObject({ status: 'refused', stage: 'worker_card', code: 'card_payto_not_registry_wallet' });
    expect(fetch).not.toHaveBeenCalled();
    state.agent.value.agentWallet = null; expect(((await hireAgent(payer, input())) as any).code).toBe('no_registry_wallet');
    // card and registry agree, but the 402 asks for a third wallet
    state.agent.value.agentWallet = 'PAYTO_ACCOUNT'; (fetch as any).mockImplementation(async () => challenge({ payTo: 'ATTACKER' }));
    expect(((await hireAgent(payer, input())) as any).code).toBe('payto_differs_from_card');
    expect((fetch as any).mock.calls).toHaveLength(1); // only the unpaid challenge request, never a payment
  });
  it('wrong network, wrong asset and a price above our maximum are refused', async () => {
    (fetch as any).mockImplementation(async () => challenge({ network: 'ccd:9dd9ca4d19e9393877d2c44b70f89acb' })); expect(((await hireAgent(payer, input())) as any).code).toBe('wrong_network');
    (fetch as any).mockImplementation(async () => challenge({ asset: 'CCD' })); expect(((await hireAgent(payer, input())) as any).code).toBe('wrong_asset');
    (fetch as any).mockImplementation(async () => challenge({ amount: '200001' })); expect(((await hireAgent(payer, input())) as any).code).toBe('over_max_price');
  });
  it('a price above the owner-consent cap returns consent_required with the exact question, and pays nothing', async () => {
    (fetch as any).mockImplementation(async () => challenge({ amount: '150000' }));
    const r: any = await hireAgent(payer, input({ capMicro: 100000n }));
    expect(r.status).toBe('consent_required'); expect(r.question).toMatchObject({ kind: 'hire_agent', agentToken: '1716', wageMicro: '150000', worker: 'agent:1722:PAYTO_ACCOUNT' });
    expect(r.anchorDataHex.startsWith(Buffer.from('QHC1').toString('hex'))).toBe(true);
    expect((fetch as any).mock.calls).toHaveLength(1); // only the unpaid challenge request
  });
  it('a consent tx that is not an anchor of this question is refused', async () => {
    (fetch as any).mockImplementation(async () => challenge({ amount: '150000' }));
    const r: any = await hireAgent(payer, input({ capMicro: 100000n, consentTx: 'ab'.repeat(32) }));
    expect(r.status).toBe('refused'); expect(r.code).toMatch(/^consent_/);
  });
});
