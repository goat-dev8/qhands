import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEdKey, signDigestHex, signRequest, verifyRequest, VerifierRefusal, type CosignTransferRequest } from '@qhands/chain';
import { HttpVerifier } from '@qhands/api';
import { FakeChain, fakeChainView, ADDR } from '../../api/test/fake-chain.js';
import { FakePolicy } from '../../api/test/fake-policy.js';
import { KeyStore, parseKek, VerifierCore, createVerifierApp, startVerifier } from '../src/index.js';

const KEK = Buffer.alloc(32, 9);
const SECRET = 'test-hmac-secret-0123456789';

describe('KeyStore (encrypted at rest)', () => {
  it('parseKek accepts exactly 64 hex chars and refuses everything else, without echoing the value', () => {
    expect(parseKek('ab'.repeat(32)).length).toBe(32);
    for (const bad of [undefined, '', 'abc', 'zz'.repeat(32), 'ab'.repeat(31)]) expect(() => parseKek(bad as string)).toThrow(/VERIFIER_KEK/);
    try { parseKek('secret-looking-value'); } catch (e) { expect((e as Error).message).not.toContain('secret-looking-value'); }
  });
  it('round trip through a file; the file never contains a private key or plaintext', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ks-')), 'k.json');
    const k1 = new KeyStore(KEK, f).getOrCreate('T-1');
    const raw = readFileSync(f, 'utf8');
    expect(raw).not.toContain(k1.a.signingKey); expect(raw).not.toContain(k1.b.signingKey); expect(raw).not.toContain(k1.a.publicKey);
    expect(new KeyStore(KEK, f).getOrCreate('T-1')).toEqual(k1);
  });
  it('a wrong KEK cannot open the keys', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ks-')), 'k.json'); new KeyStore(KEK, f).getOrCreate('T-1');
    expect(() => new KeyStore(Buffer.alloc(32, 1), f).getOrCreate('T-1')).toThrow();
  });
  it('entries are bound to their task id: swapping two entries fails', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ks-')), 'k.json'); const s = new KeyStore(KEK, f); s.getOrCreate('T-1'); s.getOrCreate('T-2');
    const j = JSON.parse(readFileSync(f, 'utf8')); [j.keys['T-1'], j.keys['T-2']] = [j.keys['T-2'], j.keys['T-1']]; writeFileSync(f, JSON.stringify(j));
    expect(() => new KeyStore(KEK, f).getOrCreate('T-1')).toThrow();
  });
  it('a flipped ciphertext bit is detected (GCM tag)', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ks-')), 'k.json'); new KeyStore(KEK, f).getOrCreate('T-1');
    const j = JSON.parse(readFileSync(f, 'utf8')); const c = j.keys['T-1'].ct as string; j.keys['T-1'].ct = (c[0] === 'a' ? 'b' : 'a') + c.slice(1); writeFileSync(f, JSON.stringify(j));
    expect(() => new KeyStore(KEK, f).getOrCreate('T-1')).toThrow();
  });
  it('the first decision per task is remembered across restarts', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ks-')), 'k.json'); const s = new KeyStore(KEK, f); s.getOrCreate('T-1'); s.decide('T-1', 'release');
    expect(new KeyStore(KEK, f).decision('T-1')).toBe('release');
  });
});

describe('HMAC request signing', () => {
  const sig = (body = '{"a":1}', now = 1_000_000) => signRequest(SECRET, 'POST', '/x', body, now);
  it('accepts a good request, refuses wrong secret, tampered body, wrong path, stale timestamp, missing headers', () => {
    const h = sig();
    expect(verifyRequest(SECRET, 'POST', '/x', '{"a":1}', { ts: h['x-hands-ts'], sig: h['x-hands-sig'] }, 1_000_000).ok).toBe(true);
    expect(verifyRequest('other-secret-0123456789', 'POST', '/x', '{"a":1}', { ts: h['x-hands-ts'], sig: h['x-hands-sig'] }, 1_000_000).ok).toBe(false);
    expect(verifyRequest(SECRET, 'POST', '/x', '{"a":2}', { ts: h['x-hands-ts'], sig: h['x-hands-sig'] }, 1_000_000).ok).toBe(false);
    expect(verifyRequest(SECRET, 'POST', '/y', '{"a":1}', { ts: h['x-hands-ts'], sig: h['x-hands-sig'] }, 1_000_000).ok).toBe(false);
    expect(verifyRequest(SECRET, 'POST', '/x', '{"a":1}', { ts: h['x-hands-ts'], sig: h['x-hands-sig'] }, 1_000_000 + 61_000).ok).toBe(false);
    expect(verifyRequest(SECRET, 'POST', '/x', '{"a":1}', {}, 1_000_000).ok).toBe(false);
  });
});

/** A fake escrow with the verifier's real provisioned keys, a worker and an agent. */
async function setup(o: { now?: () => Date; requirePolicyAttest?: boolean; policy?: import('../src/index.js').PolicyClient } = {}) {
  const chain = new FakeChain(); const store = new KeyStore(KEK);
  const core = new VerifierCore(store, fakeChainView(chain), { requirePolicyAttest: false, ...o });
  const vk = await core.provision('T-1');
  const agent = newEdKey(), worker = newEdKey(), ESC = ADDR.escrows[0];
  chain.accounts.set(ESC, { threshold: 3, keys: { 0: agent.publicKey, 1: worker.publicKey, 2: vk.verifierA, 3: vk.verifierB } });
  const mk = async (kind: 'release' | 'refund', over: Partial<CosignTransferRequest['facts']> = {}, p: { micro?: bigint; recipient?: string; signWith?: string } = {}): Promise<CosignTransferRequest> => {
    const recipient = p.recipient ?? (kind === 'release' ? ADDR.worker : ADDR.agent);
    const params = await chain.prepareTransfer({ sender: ESC, recipient, micro: p.micro ?? 1_500_000n, numSignatures: 3 });
    const digest = await chain.transferDigest(params);
    const partySignature = await signDigestHex(digest, p.signWith ?? (kind === 'release' ? worker.signingKey : agent.signingKey));
    return { taskId: 'T-1', kind, params, digest, partySignature, facts: { reason: kind === 'release' ? 'approved' : 'arbiter_refund', recipient, amountMicro: params.micro, deadline: new Date(Date.now() + 3600_000).toISOString(), autoReleaseGraceHours: 24, proofCiphertextSha256: 'a'.repeat(64), proofPlaintextSha256: 'b'.repeat(64), ...over } };
  };
  return { chain, store, core, vk, agent, worker, ESC, mk };
}
const code = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e) { return e instanceof VerifierRefusal ? e.code : 'OTHER:' + String(e); } };

describe('VerifierCore co-signing (every refusal)', () => {
  it('signs a valid release and a valid refund (one direction per task)', async () => {
    const t = await setup(); const r = await t.core.cosignTransfer(await t.mk('release'));
    expect(r.verifierA).toMatch(/^[0-9a-f]{128}$/); expect(r.verifierB).toMatch(/^[0-9a-f]{128}$/);
    const t2 = await setup(); expect(await code(t2.core.cosignTransfer(await t2.mk('refund')))).toBe('OK');
  });
  it('refuses the opposite direction after a decision', async () => {
    const t = await setup(); await t.core.cosignTransfer(await t.mk('release'));
    expect(await code(t.core.cosignTransfer(await t.mk('refund')))).toBe('already_decided');
  });
  it('refuses an unprovisioned task', async () => {
    const t = await setup(); const req = { ...(await t.mk('release')), taskId: 'T-unknown' };
    expect(await code(t.core.cosignTransfer(req))).toBe('unknown_task');
  });
  it('refuses a wrong recipient, a wrong amount, a wrong signature count and a tampered digest', async () => {
    const t = await setup();
    const a = await t.mk('release'); a.facts.recipient = ADDR.agent; expect(await code(t.core.cosignTransfer(a))).toBe('bad_transfer');
    const b = await t.mk('release'); b.facts.amountMicro = '9'; expect(await code(t.core.cosignTransfer(b))).toBe('bad_transfer');
    const c = await t.mk('release'); c.params.numSignatures = 2; expect(await code(t.core.cosignTransfer(c))).toBe('bad_transfer');
    const d = await t.mk('release'); d.digest = 'f'.repeat(64); expect(await code(t.core.cosignTransfer(d))).toBe('bad_digest');
  });
  it('refuses when the party signature is not by the key the escrow holds on chain', async () => {
    const t = await setup();
    expect(await code(t.core.cosignTransfer(await t.mk('release', {}, { signWith: newEdKey().signingKey })))).toBe('bad_party_signature');
    expect(await code(t.core.cosignTransfer(await t.mk('release', {}, { signWith: t.agent.signingKey })))).toBe('bad_party_signature'); // wrong party for a release
  });
  it('refuses an escrow whose chain keys are not this verifier\'s, or that is not 4 keys at threshold 3', async () => {
    const t = await setup(); const x = await t.mk('release');
    t.chain.accounts.set(t.ESC, { threshold: 3, keys: { 0: t.agent.publicKey, 1: t.worker.publicKey, 2: newEdKey().publicKey, 3: t.vk.verifierB } });
    expect(await code(t.core.cosignTransfer(x))).toBe('bad_escrow');
    t.chain.accounts.set(t.ESC, { threshold: 2, keys: { 0: t.agent.publicKey, 1: t.worker.publicKey, 2: t.vk.verifierA, 3: t.vk.verifierB } });
    expect(await code(t.core.cosignTransfer(x))).toBe('bad_escrow');
  });
  it('refuses when the escrow does not hold the wage on chain', async () => {
    const t = await setup(); t.chain.balances.set(t.ESC, 100n);
    expect(await code(t.core.cosignTransfer(await t.mk('release')))).toBe('insufficient_escrow');
  });
  it('a release needs a proof; a no-show refund needs no proof and a passed deadline; auto-release needs deadline + grace', async () => {
    const t = await setup();
    expect(await code(t.core.cosignTransfer(await t.mk('release', { proofCiphertextSha256: null })))).toBe('no_proof');
    expect(await code(t.core.cosignTransfer(await t.mk('release', { reason: 'auto_release' })))).toBe('too_early');
    const t2 = await setup(); expect(await code(t2.core.cosignTransfer(await t2.mk('refund', { reason: 'no_proof_by_deadline', proofCiphertextSha256: null, proofPlaintextSha256: null })))).toBe('too_early');
    const t3 = await setup(); expect(await code(t3.core.cosignTransfer(await t3.mk('refund', { reason: 'no_proof_by_deadline', deadline: new Date(Date.now() - 1000).toISOString() })))).toBe('has_proof');
    const t4 = await setup(); expect(await code(t4.core.cosignTransfer(await t4.mk('refund', { reason: 'no_proof_by_deadline', deadline: new Date(Date.now() - 1000).toISOString(), proofCiphertextSha256: null, proofPlaintextSha256: null })))).toBe('OK');
    const t5 = await setup({ now: () => new Date(Date.now() + 30 * 3600_000) }); expect(await code(t5.core.cosignTransfer(await t5.mk('release', { reason: 'auto_release', deadline: new Date().toISOString() })))).toBe('OK');
  });
  it('a reason that does not fit the direction is refused', async () => {
    const t = await setup(); expect(await code(t.core.cosignTransfer(await t.mk('release', { reason: 'arbiter_refund' })))).toBe('bad_reason');
  });
  it('requirePolicyAttest (default in M3): refuses without a policy client, and without an attest tx in the request; off only when asked', async () => {
    const a = await setup({ requirePolicyAttest: true }); expect(await code(a.core.cosignTransfer(await a.mk('release')))).toBe('policy_unavailable');
    const fp = new FakePolicy(a.chain);
    const b = await setup({ requirePolicyAttest: true, policy: fp }); expect(await code(b.core.cosignTransfer(await b.mk('release')))).toBe('no_attest');
    const d = await setup(); expect(await code(d.core.cosignTransfer(await d.mk('release')))).toBe('OK');
  });
  it('a refusal does not record a decision (the opposite direction is still possible)', async () => {
    const t = await setup(); await code(t.core.cosignTransfer(await t.mk('release', { proofCiphertextSha256: null })));
    expect(await code(t.core.cosignTransfer(await t.mk('refund')))).toBe('OK');
  });
  it('cosignDeploy refuses a payload without this verifier\'s keys and bad party signatures', async () => {
    const t = await setup(); const agent = newEdKey(), worker = newEdKey();
    const prep: any = { identity: 1, credNumber: 1, address: ADDR.escrows[0], credId: 'x', publicKeys: { agent: agent.publicKey, worker: worker.publicKey, verifierA: t.vk.verifierA, verifierB: t.vk.verifierB }, digestHex: 'cd'.repeat(32), payloadJson: '{}', expirySec: 1 };
    const sigs = { agentSig: await signDigestHex(prep.digestHex, agent.signingKey), workerSig: await signDigestHex(prep.digestHex, worker.signingKey) };
    expect(await code(t.core.cosignDeploy({ taskId: 'T-1', prep, ...sigs }))).toBe('OK');
    expect(await code(t.core.cosignDeploy({ taskId: 'T-1', prep: { ...prep, publicKeys: { ...prep.publicKeys, verifierB: newEdKey().publicKey } }, ...sigs }))).toBe('bad_escrow_payload');
    expect(await code(t.core.cosignDeploy({ taskId: 'T-1', prep, ...sigs, workerSig: await signDigestHex(prep.digestHex, newEdKey().signingKey) }))).toBe('bad_party_signature');
    expect(await code(t.core.cosignDeploy({ taskId: 'T-1', prep, ...sigs, agentSig: 'ab'.repeat(64) }))).toBe('bad_party_signature');
  });
});

describe('verifier HTTP service', () => {
  it('rejects unsigned and replayed requests; the API client round trips; a refusal comes back as VerifierRefusal', async () => {
    const chain = new FakeChain();
    const v = await startVerifier({ port: 0, kek: KEK, hmacSecret: SECRET, chain: fakeChainView(chain) });
    try {
      const raw = await fetch(v.url + '/provision', { method: 'POST', body: JSON.stringify({ taskId: 'T-9' }) });
      expect(raw.status).toBe(401);
      const body = JSON.stringify({ taskId: 'T-9' }); const h = signRequest(SECRET, 'POST', '/provision', body);
      const ok = await fetch(v.url + '/provision', { method: 'POST', body, headers: h }); expect(ok.status).toBe(200);
      const replay = await fetch(v.url + '/provision', { method: 'POST', body, headers: h }); expect(replay.status).toBe(401);
      const wrong = await fetch(v.url + '/provision', { method: 'POST', body, headers: signRequest('another-secret-0123456789', 'POST', '/provision', body) }); expect(wrong.status).toBe(401);
      const client = new HttpVerifier(v.url, SECRET);
      const keys = await client.provision('T-9'); expect(keys.verifierA).toMatch(/^[0-9a-f]{64}$/);
      expect((await client.provision('T-9'))).toEqual(keys); // idempotent
      const bad: CosignTransferRequest = { taskId: 'T-9', kind: 'release', params: { sender: ADDR.escrows[0], recipient: ADDR.worker, micro: '1', nonce: '1', expirySec: 1, numSignatures: 3, sponsor: ADDR.sponsor }, digest: 'ab'.repeat(32), partySignature: 'cd'.repeat(64), facts: { reason: 'approved', recipient: ADDR.worker, amountMicro: '1', deadline: new Date().toISOString(), autoReleaseGraceHours: 24, proofCiphertextSha256: 'a'.repeat(64), proofPlaintextSha256: 'b'.repeat(64) } };
      await expect(client.cosignTransfer(bad)).rejects.toBeInstanceOf(VerifierRefusal);
      expect(JSON.stringify(await (await fetch(v.url + '/health')).json())).not.toMatch(/key|secret/i);
      expect(() => createVerifierApp(v.core, 'short')).toThrow(/at least 16/);
    } finally { await v.close(); }
  });
});
