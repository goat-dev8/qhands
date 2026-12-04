import { describe, it, expect, vi } from 'vitest';
import { encodePaymentSignatureHeader } from '@x402/core/http';
import { newEdKey, localKeySigner, signControl, verifyControlWithKeys, newEvmKey, evmPersonalSign, type AgentRecord, type BadgeReport } from '@qhands/chain';
import { generateHybridKeys, hybridSign } from '@qhands/receipt';
import { NonceStore, verifyAgentProof, proofMessage, encodeProof, freshNonce, PROOF_HEADER, type AgentProof, type IdentityDeps, type PaymentBinding } from '../src/identity.js';
import { createWorkerAgentApp, SERVICE_PATH } from '../src/server.js';
import { NINE_CHECKS } from '../src/facilitator.js';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const WALLET = '4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv';
const SENDER = '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ';
const PAYTO = '3eAzyCorFN1Sib4SG9kghjBpcHHz6L3ugMcvS6rCL7G2Y93eVN';
const NET = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
const binding: PaymentBinding = { sender: SENDER, payTo: PAYTO, amount: '100000', asset: 'EUDemo', resource: SERVICE_PATH };

const agentRec = (o: Partial<AgentRecord> = {}): AgentRecord => ({ tokenId: '1716', ownerAccount: OWNER, status: 'Active', agentUri: 'https://x/card', agentWallet: null, metadataHashHex: 'aa', registeredAt: '2026-01-01T00:00:00Z', revokedAt: null, ...o });
const badge = (state: BadgeReport['state'], reason = 'ok'): BadgeReport => ({ state, token: '1716', reason, checks: {} as never, agent: null, cardSha256: null, card: null, pqKeyHash: null });

function rig(over: Partial<IdentityDeps> = {}) {
  const ownerKey = newEdKey();
  const deps: IdentityDeps = {
    readAgent: async () => ({ ok: true, value: agentRec() }),
    checkBadge: async () => badge('valid'),
    readExternalKey: async () => ({ ok: true, value: null }),
    verifyControl: async (a, m, s) => ({ ok: await verifyControlWithKeys(a, m, s as never, { 0: ownerKey.publicKey }, 1) }),
    now: () => Date.now(), ...over,
  };
  const base = { v: 1 as const, nonce: freshNonce(), expiresAt: Math.floor(Date.now() / 1000) + 200, binding };
  const sign = async (p0: any = { ...base, scheme: 'concordium-account', token: '1716', controller: OWNER }): Promise<AgentProof> => ({ ...p0, signature: await signControl(OWNER, proofMessage(p0), [localKeySigner(0, ownerKey.signingKey)]) });
  return { deps, sign, ownerKey, base, nonces: new NonceStore() };
}
const verify = (r: ReturnType<typeof rig>, proof: AgentProof | null, extra: object = {}) => verifyAgentProof(proof, { expected: binding, ownToken: '1722', nonces: r.nonces, deps: r.deps, ...extra });
const code = (v: any) => (v.ok ? 'ok' : v.code);

describe('payer identity proof (the worker checks the paying agent)', () => {
  it('accepts a controller-signed proof bound to this payment', async () => { const r = rig(); const v = await verify(r, await r.sign()); expect(code(v)).toBe('ok'); });
  it('accepts a proof signed by the registered agent wallet', async () => {
    const r = rig({ readAgent: async () => ({ ok: true, value: agentRec({ agentWallet: WALLET }) }) });
    const p0 = { ...r.base, scheme: 'concordium-account', token: '1716', controller: WALLET };
    const sig = await signControl(WALLET, proofMessage(p0 as never), [localKeySigner(0, r.ownerKey.signingKey)]);
    expect(code(await verify(r, { ...(p0 as object), signature: sig } as AgentProof))).toBe('ok');
  });
  it('refuses: missing proof, wrong binding (each field), expired, too long lived, bad nonce, bad token', async () => {
    const r = rig();
    expect(code(await verify(r, null))).toBe('proof_missing');
    for (const k of ['sender', 'payTo', 'amount', 'asset', 'resource'] as const) expect(code(await verify(r, await r.sign({ ...r.base, binding: { ...binding, [k]: 'other' }, scheme: 'concordium-account', token: '1716', controller: OWNER })))).toBe('binding_mismatch');
    expect(code(await verify(r, await r.sign({ ...r.base, expiresAt: Math.floor(Date.now() / 1000) - 5, scheme: 'concordium-account', token: '1716', controller: OWNER })))).toBe('proof_expired');
    expect(code(await verify(r, await r.sign({ ...r.base, expiresAt: Math.floor(Date.now() / 1000) + 4000, scheme: 'concordium-account', token: '1716', controller: OWNER })))).toBe('proof_ttl');
    expect(code(await verify(r, await r.sign({ ...r.base, nonce: 'zz', scheme: 'concordium-account', token: '1716', controller: OWNER })))).toBe('nonce_format');
    expect(code(await verify(r, await r.sign({ ...r.base, scheme: 'concordium-account', token: '17x', controller: OWNER })))).toBe('token_format');
  });
  it('refuses a replayed proof, but a failed check does not burn the nonce', async () => {
    const r = rig(); const p = await r.sign();
    expect(code(await verify(r, p))).toBe('ok'); expect(code(await verify(r, p))).toBe('replayed');
    const r2 = rig({ checkBadge: async () => badge('invalid', 'card hash differs') }); const p2 = await r2.sign();
    expect(code(await verify(r2, p2))).toBe('badge_invalid');
    r2.deps.checkBadge = async () => badge('valid'); expect(code(await verify(r2, p2))).toBe('ok');
  });
  it('refuses the worker\'s own token (self-dealing) unless the loopback is explicit', async () => {
    const r = rig(); const p0 = { ...r.base, scheme: 'concordium-account', token: '1722', controller: OWNER };
    const p = { ...p0, signature: await signControl(OWNER, proofMessage(p0 as never), [localKeySigner(0, r.ownerKey.signingKey)]) } as AgentProof;
    expect(code(await verify(r, p))).toBe('self_dealing');
    expect(code(await verify(r, p, { allowSameAgent: true }))).toBe('ok'); // explicit loopback only (labelled in evidence)
  });
  it('refuses: unregistered, revoked, a signer that does not control the token, a forged signature', async () => {
    expect(code(await verify(rig({ readAgent: async () => ({ ok: true, value: null }) }), await rig().sign()))).toBe('not_registered');
    const rv = rig({ readAgent: async () => ({ ok: true, value: agentRec({ status: 'Revoked' }) }) }); expect(code(await verify(rv, await rv.sign()))).toBe('not_active');
    const r = rig(); const p0 = { ...r.base, scheme: 'concordium-account', token: '1716', controller: WALLET };
    expect(code(await verify(r, { ...p0, signature: {} } as unknown as AgentProof))).toBe('not_controller');
    const forged = await r.sign(); (forged as any).signature = await signControl(OWNER, proofMessage(forged), [localKeySigner(0, newEdKey().signingKey)]);
    expect(code(await verify(r, forged))).toBe('bad_signature');
  });
  it('a failed registry read is UNKNOWN (retry), never invalid', async () => {
    const r = rig({ readAgent: async () => ({ ok: false, unknown: true, error: 'HTTP 429' }) }); const v: any = await verify(r, await r.sign());
    expect(v.ok).toBe(false); expect(v.status).toBe('unknown'); expect(v.code).toBe('registry_unknown');
    const b = rig({ checkBadge: async () => badge('unknown', 'card host answered 429') }); const vb: any = await verify(b, await b.sign());
    expect(vb.status).toBe('unknown');
  });
  it('EVM scheme: accepted only when CIS-8 binds the key to the token owner', async () => {
    const evm = newEvmKey(); const r = rig();
    const mk = (kk = evm) => { const p0 = { ...r.base, scheme: 'evm-secp256k1', token: '1716', controller: kk.publicKeyCompressedHex }; return { ...p0, signature: evmPersonalSign(Buffer.from(proofMessage(p0 as never), 'utf8'), kk.secretKeyHex).toString('hex') } as AgentProof; };
    const reg = (owner: string, status: 'Active' | 'Revoked' = 'Active') => ({ ok: true as const, value: { owner, namespace: 'eip155:1', keyType: 'secp256k1-compressed', publicKeyHex: evm.publicKeyCompressedHex, proofScheme: 'ethereum-personal-sign', metadata: {}, status, lastUpdatedMs: 0 } });
    const mkdeps = (rd: any) => ({ ...r.deps, readExternalKey: async () => rd });
    expect(code(await verifyAgentProof(mk(), { expected: binding, nonces: new NonceStore(), deps: mkdeps(reg(OWNER)) }))).toBe('ok');
    expect(code(await verifyAgentProof(mk(), { expected: binding, nonces: new NonceStore(), deps: mkdeps(reg(WALLET)) }))).toBe('evm_binding_owner');
    expect(code(await verifyAgentProof(mk(), { expected: binding, nonces: new NonceStore(), deps: mkdeps(reg(OWNER, 'Revoked')) }))).toBe('evm_not_bound');
    expect(code(await verifyAgentProof(mk(), { expected: binding, nonces: new NonceStore(), deps: mkdeps({ ok: true, value: null }) }))).toBe('evm_not_bound');
    expect(((await verifyAgentProof(mk(), { expected: binding, nonces: new NonceStore(), deps: mkdeps({ ok: false, unknown: true, error: 'x' }) })) as any).status).toBe('unknown');
    const stranger = newEvmKey(); const forged = { ...mk(), controller: stranger.publicKeyCompressedHex } as AgentProof; // signed by evm, claims stranger's key
    expect(code(await verifyAgentProof(forged, { expected: binding, nonces: new NonceStore(), deps: mkdeps(reg(OWNER)) }))).toBe('bad_signature');
  });
  it('the post-quantum envelope is optional: absent is fine, present must verify and match the message', async () => {
    const r = rig(); const hk = generateHybridKeys();
    const p = await r.sign(); const ok = await verify(r, { ...p, nonce: p.nonce, pq: hybridSign(proofMessage(p), hk, 'QHANDS-A2A-V1\n') } as AgentProof);
    expect((ok as any).pq).toBe('verified'); expect((await verify(rig(), await rig().sign()) as any).pq).toBeUndefined;
    const r2 = rig(); const p2 = await r2.sign(); const tampered = hybridSign('some other message', hk, 'QHANDS-A2A-V1\n');
    expect(code(await verify(r2, { ...p2, pq: tampered } as AgentProof))).toBe('pq_invalid');
  });
});

describe('x402 server of the worker-agent (fake facilitator, no chain)', () => {
  const keys = generateHybridKeys();
  async function rigServer(over: { identity?: Partial<IdentityDeps>; fetchBytes?: (u: string) => Promise<Buffer>; settleOk?: boolean } = {}) {
    const calls = { verify: 0, settle: 0 };
    const facilitator = {
      getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: NET, extra: { feePayer: WALLET } }], extensions: [], signers: { 'ccd:*': [WALLET] } }),
      verify: async () => { calls.verify++; return { isValid: true, payer: SENDER }; },
      settle: async () => { calls.settle++; return over.settleOk === false ? { success: false, errorReason: 'x', transaction: '', network: NET } : { success: true, transaction: 'cd'.repeat(32), network: NET, payer: SENDER }; },
    };
    const r = rig(over.identity);
    const app = await createWorkerAgentApp({ token: '1722', payTo: PAYTO, priceMicro: '100000', facilitator: facilitator as never, keys, identityDeps: r.deps, fetchBytes: over.fetchBytes ?? (async () => Buffer.from('hello')) });
    const body = JSON.stringify({ url: 'https://example.org/doc', expectedSha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824' });
    const post = (headers: Record<string, string> = {}) => app.request(SERVICE_PATH, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
    const pay = async (proof?: AgentProof | null) => {
      const ch = await post(); const required = JSON.parse(Buffer.from(ch.headers.get('payment-required')!, 'base64').toString());
      const payload = { x402Version: 2, accepted: required.accepts[0], payload: { signedTransaction: { header: { sender: SENDER } } } };
      return post({ 'payment-signature': encodePaymentSignatureHeader(payload as never), ...(proof ? { [PROOF_HEADER]: encodeProof(proof) } : {}) });
    };
    return { app, r, calls, post, pay };
  }
  it('answers 402 with exactly one EUDemo option naming the wallet and the facilitator fee payer', async () => {
    const s = await rigServer(); const res = await s.post(); expect(res.status).toBe(402);
    const req = JSON.parse(Buffer.from(res.headers.get('payment-required')!, 'base64').toString());
    expect(req.accepts).toHaveLength(1); expect(req.accepts[0]).toMatchObject({ scheme: 'exact', network: NET, payTo: PAYTO, amount: '100000', asset: 'EUDemo' });
    expect(req.accepts[0].extra.feePayer).toBe(WALLET); expect(s.calls.verify + s.calls.settle).toBe(0);
  });
  it('a paying agent with a valid identity proof gets the work and a signed attestation; the payment settles once', async () => {
    const s = await rigServer(); const res = await s.pay(await s.r.sign()); expect(res.status).toBe(200);
    const j: any = await res.json(); expect(j.result).toMatchObject({ match: true, payerToken: '1716', workerToken: '1722' });
    expect(j.attestation.alg).toEqual(['Ed25519', 'ML-DSA-65']); expect(j.settlement.transaction).toBe('cd'.repeat(32)); expect(s.calls.settle).toBe(1);
  });
  it('no identity proof: refused before the facilitator is asked anything', async () => {
    const s = await rigServer(); const res = await s.pay(null); expect(res.status).toBe(403);
    expect(((await res.json()) as any).code).toBe('proof_missing'); expect(s.calls.verify + s.calls.settle).toBe(0);
  });
  it('a payer with an invalid badge is refused (403) and a failed read is 503 retry, both without any payment step', async () => {
    const bad = await rigServer({ identity: { checkBadge: async () => badge('invalid', 'revoked') } }); const r1 = await bad.pay(await bad.r.sign());
    expect(r1.status).toBe(403); expect(bad.calls.verify + bad.calls.settle).toBe(0);
    const unk = await rigServer({ identity: { readAgent: async () => ({ ok: false, unknown: true, error: '429' }) } }); const r2 = await unk.pay(await unk.r.sign());
    expect(r2.status).toBe(503); expect(((await r2.json()) as any).retry).toBe(true); expect(unk.calls.settle).toBe(0);
  });
  it('if the work fails nothing is charged; if settlement fails the result is not delivered', async () => {
    const down = await rigServer({ fetchBytes: async () => { throw new Error('unreachable'); } }); const r1 = await down.pay(await down.r.sign());
    expect(r1.status).toBe(502); expect(down.calls.settle).toBe(0);
    const fail = await rigServer({ settleOk: false }); const r2 = await fail.pay(await fail.r.sign()); expect(r2.status).not.toBe(200);
    expect(JSON.stringify(await r2.json())).not.toContain('attestation');
  });
  it('a replayed identity proof is refused on the second call', async () => {
    const s = await rigServer(); const p = await s.r.sign();
    expect((await s.pay(p)).status).toBe(200); expect((await s.pay(p)).status).toBe(403);
  });
});

describe('facilitator documentation', () => { it('lists the nine checks of the exact scheme', () => { expect(NINE_CHECKS).toHaveLength(9); vi.fn(); }); });
