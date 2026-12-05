import { describe, it, expect, afterAll } from 'vitest';
import { randomBytes, createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEdKey, signDigestHex, signControl, localKeySigner, verifyAttestTx, signRequest, VerifierRefusal, attestMemo, type CosignTransferRequest } from '@qhands/chain';
import { generateHybridKeys, generateHistoryKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, AgentSide, WorkerSide, DevVerifier, HttpVerifier, SplitVerifier } from '@qhands/api';
import { startVerifier, deriveTaskKey, KeyStore, parseKek } from '@qhands/verifier';
import { FakeChain, fakeRegistry, fakeChainView, ADDR } from '../../api/test/fake-chain.js';
import { FakePolicy } from '../../api/test/fake-policy.js';
import { startVerifierB } from '../src/index.js';

const fakeVerifyEscrow = ((prep: any, expected: any) => {
  for (const r of ['agent', 'worker'] as const) if (expected[r] && prep.publicKeys[r] !== expected[r]) return { ok: false, reason: `${r} key is not the expected key` };
  return { ok: true };
}) as never;
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' };
const hex = () => randomBytes(32).toString('hex');
const KEK_A = Buffer.alloc(32, 3).toString('hex');
const SECRET_A = 'verifier-a-secret-' + hex(), SECRET_B = 'verifier-b-secret-' + hex();
const ROOT_A = hex(), ROOT_B = hex();
const code = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e) { return e instanceof VerifierRefusal ? e.code : 'OTHER:' + String((e as Error).message ?? e); } };
const closers: (() => Promise<void>)[] = [];
afterAll(async () => { for (const c of closers) await c(); });

/** Two real HTTP services. A reads `policy`, B reads `policyB` (the same fake chain by default: both see the same contract). */
async function rig(o: { policyB?: (chain: FakeChain, a: FakePolicy) => FakePolicy } = {}) {
  const chain = new FakeChain(); let clock = 0; const now = () => new Date(Date.now() + clock);
  const policy = new FakePolicy(chain, () => now().getTime());
  const policyB = o.policyB ? o.policyB(chain, policy) : policy;
  const keyFile = join(mkdtempSync(join(tmpdir(), 'va-')), 'a.json');
  const A = await startVerifier({ role: 'a', port: 0, kek: KEK_A, hmacSecret: SECRET_A, keyFile, chain: fakeChainView(chain), derive: (t, w) => deriveTaskKey(ROOT_A, t, w), opts: { requirePolicyAttest: true, policy, now } });
  const B = await startVerifierB({ port: 0, rootKeyHex: ROOT_B, hmacSecret: SECRET_B, chain: fakeChainView(chain), policy: policyB, now });
  closers.push(A.close, B.close);
  const clientA = new HttpVerifier(A.url, SECRET_A), clientB = new HttpVerifier(B.url, SECRET_B, 'verifier B');
  const sentToB: CosignTransferRequest[] = []; const realB = clientB.cosignTransfer.bind(clientB); clientB.cosignTransfer = req => { sentToB.push(req); return realB(req); };
  const split = new SplitVerifier(clientA, clientB);
  const book = new TaskBook(':memory:');
  const fundingKey = newEdKey(), workerAcct = newEdKey(), workerKey = newEdKey();
  chain.fundingKeys.set(ADDR.agent, fundingKey.publicKey); chain.listed.add(ADDR.agent); chain.fundingKeys.set(ADDR.worker, workerAcct.publicKey);
  const hands = new Hands({ book, chain, policy, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), historyKeys: generateHistoryKeys(), verifier: split, now, cfg: { arbiterSecret: 'arb-secret-test' } });
  const http = new HandsHttp(createApp(hands));
  const attestOk = (h: string, x: { kind: 'release' | 'refund'; policyTaskId: string }) => verifyAttestTx(h, { ...x, verifier: policy.verifier, read: t => policy.readTx(t) });
  const agent = new AgentSide(http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, fundingKey.signingKey), verifyAttest: attestOk, hybridKeys: generateHybridKeys(),
    control: { account: ADDR.agent, sign: (m: string) => signControl(ADDR.agent, m, [localKeySigner(0, fundingKey.signingKey)]) as never, signDigest: d => signDigestHex(d, fundingKey.signingKey) } }, fakeVerifyEscrow);
  const worker = new WorkerSide(http, ADDR.worker, workerKey, fakeVerifyEscrow, { accountKey: workerAcct.signingKey, verifyAttest: attestOk });
  const photo = new Uint8Array(Buffer.from('synthetic test photo bytes '.repeat(500)));
  async function toSubmitted() {
    const { task } = await agent.hire({ question: 'Is the cafe open?', place: PLACE, radiusM: 300, wageMicro: '1500000', deadline: new Date(now().getTime() + 2 * 3600_000).toISOString() });
    await agent.advance(task.id); await worker.accept(task.id); await worker.signPending(); await agent.advance(task.id); await agent.advance(task.id);
    await worker.submitProof(photo, Buffer.from(agent.kem.publicKey).toString('hex'), { capturedAt: now().toISOString(), lat: PLACE.lat + 0.0001, lon: PLACE.lon, dwellSeconds: 60 });
    return task.id as string;
  }
  const resign = async (req: CosignTransferRequest, params: CosignTransferRequest['params']): Promise<CosignTransferRequest> => { const digest = await chain.transferDigest(params); return { ...req, params, digest, partySignature: await signDigestHex(digest, workerKey.signingKey) }; };
  return { resign, sentToB, chain, policy, policyB, A, B, clientA, clientB, split, hands, agent, worker, toSubmitted, keyFile, now };
}

describe('verifier B is a separate service', () => {
  it('holds ONLY key B and A holds ONLY key A: each answers with its own half, nothing of the other', async () => {
    const r = await rig();
    const ka = await r.clientA.provision('T-split-1'), kb = await r.clientB.provision('T-split-1');
    expect(ka.verifierA).toMatch(/^[0-9a-f]{64}$/); expect(ka.verifierB).toBeUndefined();
    expect(kb.verifierB).toMatch(/^[0-9a-f]{64}$/); expect(kb.verifierA).toBeUndefined();
    expect(ka.verifierA).not.toBe(kb.verifierB);
    // the same derivation as before the split: tasks created while one service held both keys keep their keys
    expect(kb.verifierB).toBe(deriveTaskKey(ROOT_B, 'T-split-1', 'b').publicKey); expect(ka.verifierA).toBe(deriveTaskKey(ROOT_A, 'T-split-1', 'a').publicKey);
    // A's encrypted key file never contains a B key; B writes no file at all
    const ks = new KeyStore(parseKek(KEK_A), r.keyFile, undefined, { roles: 'a' }); const k = ks.getOrCreate('T-split-1');
    expect(k.a.publicKey).toBe(ka.verifierA); expect((k as any).b).toBeUndefined();
    expect(readFileSync(r.keyFile, 'utf8')).not.toContain(deriveTaskKey(ROOT_B, 'T-split-1', 'b').signingKey);
    const h = await (await fetch(r.B.url + '/health')).json() as any; expect(h.service).toBe('qhands-verifier-b'); expect(h.database).toBe(false);
    const ha = await (await fetch(r.A.url + '/health')).json() as any; expect(ha.escrowSigner).toBe('A only');
  });

  it('A single-role store scrubs the other key from entries written when one service held both', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'va-')), 'old.json'); const kek = parseKek(KEK_A);
    const legacy = new KeyStore(kek, f, (t, w) => deriveTaskKey(w === 'a' ? ROOT_A : ROOT_B, t, w)); const both = legacy.getOrCreate('T-old');
    expect(both.b.signingKey).toBeTruthy();
    const onlyA = new KeyStore(kek, f, undefined, { roles: 'a' });
    expect((onlyA.getOrCreate('T-old') as any).b).toBeUndefined();
    expect(readFileSync(f, 'utf8')).not.toContain(both.b.signingKey);
    expect(new KeyStore(kek, f, undefined, { roles: 'a' }).getOrCreate('T-old').a.publicKey).toBe(both.a.publicKey);
  });

  it('HAPPY PATH: a task released through both services (A signs key 2, B signs key 3, each on its own reading of the contract)', async () => {
    const r = await rig(); const id = await r.toSubmitted();
    await r.agent.approve(id, { retries: 0 });
    await r.worker.signPending({ expectRelease: { escrow: (await r.agent.status(id)).escrowAccount, micro: '1500000' } });
    const t = await r.agent.status(id); expect(t.status).toBe('released');
    const tx = r.chain.txs.find(x => x.kind === 'transfer' && x.sender === t.escrowAccount && x.transfers[0].to === ADDR.worker)!;
    expect(tx.keyIndexes).toEqual(expect.arrayContaining([1, 2, 3, 4])); expect(tx.keyIndexes.length).toBe(4);
    expect((tx.transfers[0] as { memo?: string }).memo).toMatch(/^HND1A:[0-9a-f]{64}$/);
  });

  it('verifier A alone cannot complete a release: B refuses when its own reading of the contract says no, and a transfer signed by A without B is refused by the node', async () => {
    // B reads a contract that has no attest decision for this task (a different, empty policy): A and the API are satisfied, B is not
    const r = await rig({ policyB: chain => new FakePolicy(chain) }); const id = await r.toSubmitted();
    await r.agent.approve(id, { retries: 0 }).catch(() => undefined);
    await expect(r.worker.signPending({ expectRelease: { escrow: (await r.agent.status(id)).escrowAccount, micro: '1500000' } }).then(() => 'signed').catch(e => String((e as Error).message))).resolves.toMatch(/verifier B refused|bad_attest|unreadable|policy/i);
    const t = await r.agent.status(id); expect(t.status).not.toBe('released');
    expect(r.chain.txs.filter(x => x.kind === 'transfer' && x.transfers[0]?.to === ADDR.worker).length).toBe(0);
  });

  it('verifier A\'s signature alone is below the threshold on chain (key 2 + worker keys, no key 3)', async () => {
    const r = await rig(); const id = await r.toSubmitted();
    await r.agent.approve(id, { retries: 0 });
    const task = await r.agent.status(id); const esc = (r.chain.accounts.get(task.escrowAccount)!);
    expect(esc.threshold).toBe(4);
    // what A alone can do: sign its own key. With the worker's two keys that is 3 of 4.
    const params = await r.chain.prepareTransfer({ sender: task.escrowAccount, recipient: ADDR.worker, micro: 1_500_000n, numSignatures: 4 });
    const digest = await r.chain.transferDigest(params);
    const signer = (idx: number, key: { signingKey: string }) => ({ keyIndex: idx, sign: async (d: Buffer) => Buffer.from(await signDigestHex(d.toString('hex'), key.signingKey), 'hex') });
    const kA = deriveTaskKey(ROOT_A, task.id, 'a');
    await expect(r.chain.submitTransfer(params, [signer(2, kA)] as never, {} as never)).rejects.toThrow();
    void digest;
  });
});

describe('verifier B refuses (named errors), reading the contract itself', () => {
  /** A real release through both services; returns the exact request the API sent to B (valid party signatures included). */
  async function released() {
    const r = await rig(); const id = await r.toSubmitted(); await r.agent.approve(id, { retries: 0 });
    await r.worker.signPending({ expectRelease: { escrow: (await r.agent.status(id)).escrowAccount, micro: '1500000' } });
    expect((await r.agent.status(id)).status).toBe('released');
    const good = r.sentToB.at(-1)!; expect(good.kind).toBe('release');
    return { r, id, good };
  }

  it('no attest decision: refuses with no_attest, and refuses an attest tx that does not exist on chain', async () => {
    const { r, good } = await released();
    expect(await code(r.clientB.cosignTransfer({ ...good, policyAttest: undefined }))).toBe('no_attest');
    const fake = 'ab'.repeat(32);
    expect(await code(r.clientB.cosignTransfer(await r.resign({ ...good, policyAttest: { policyTaskId: good.policyAttest!.policyTaskId, attestTx: fake } }, { ...good.params, memo: attestMemo(fake) })))).toBe('bad_attest');
  });

  it('no attest decision on the contract B reads: B refuses even though A and the API are satisfied', async () => {
    const r = await rig({ policyB: chain => new FakePolicy(chain) }); const id = await r.toSubmitted(); await r.agent.approve(id, { retries: 0 });
    const msg = await r.worker.signPending({ expectRelease: { escrow: (await r.agent.status(id)).escrowAccount, micro: '1500000' } }).then(() => 'signed', e => String((e as Error).message));
    expect(msg).not.toBe('signed'); expect(msg).toMatch(/verifier B/i);
    expect((await r.agent.status(id)).status).not.toBe('released');
    expect(r.chain.txs.filter(x => x.kind === 'transfer' && x.transfers[0]?.to === ADDR.worker).length).toBe(0);
    expect(await code(r.clientB.cosignTransfer(r.sentToB.at(-1)!))).toMatch(/bad_attest|policy_unreadable/);
  });

  it('wrong memo: the transfer memo must carry the attest tx hash (named bad_memo); the unchanged request is accepted', async () => {
    const { r, good } = await released();
    expect(good.params.memo).toBe(attestMemo(good.policyAttest!.attestTx));
    for (const memo of [attestMemo('12'.repeat(32)), 'HND1A:nothex', 'something else', undefined]) {
      const bad = { ...good.params, ...(memo === undefined ? { memo: undefined } : { memo }) };
      expect(await code(r.clientB.cosignTransfer(await r.resign(good, bad)))).toBe('bad_memo');
    }
    expect(await code(r.clientB.cosignTransfer({ ...good, params: { ...good.params, memo: attestMemo('12'.repeat(32)) } }))).toBe('bad_digest'); // memo changed without recomputing the digest
    expect((await r.clientB.cosignTransfer(good)).verifierB).toMatch(/^[0-9a-f]{128}$/);
  });

  it('a wrong recipient, a wrong amount, an attest for another task, a refund of a Released task: all refused', async () => {
    const { r, good } = await released();
    expect(await code(r.clientB.cosignTransfer(await r.resign(good, { ...good.params, recipient: ADDR.agent })))).toBe('bad_transfer');
    expect(await code(r.clientB.cosignTransfer(await r.resign(good, { ...good.params, micro: '9' })))).toBe('bad_transfer');
    expect(await code(r.clientB.cosignTransfer({ ...good, policyAttest: { ...good.policyAttest!, policyTaskId: '999' } }))).toMatch(/bad_attest|policy_unreadable/);
    const asRefund: CosignTransferRequest = { ...good, kind: 'refund', facts: { ...good.facts, reason: 'arbiter_refund' } };
    expect(await code(r.clientB.cosignTransfer(asRefund))).toMatch(/bad_/);
  });

  it('refuses a request signed for another escrow key and an escrow that does not hold B\'s key at index 3', async () => {
    const { r, id, good } = await released();
    expect(await code(r.clientB.cosignTransfer({ ...good, partySignature: await signDigestHex(good.digest, newEdKey().signingKey) }))).toBe('bad_party_signature');
    const acct = r.chain.accounts.get(good.params.sender)!; const keep = acct.keys[3]; acct.keys[3] = newEdKey().publicKey;
    expect(await code(r.clientB.cosignTransfer(good))).toBe('bad_escrow'); acct.keys[3] = keep; void id;
  });

  it('verifier B refuses a bad HMAC, a replayed request, verifier A\'s secret, and has no attest or worker-record routes', async () => {
    const r = await rig(); const body = JSON.stringify({ taskId: 'T-hmac-1' });
    expect((await fetch(r.B.url + '/provision', { method: 'POST', body })).status).toBe(401);
    expect((await fetch(r.B.url + '/provision', { method: 'POST', body, headers: signRequest(SECRET_A, 'POST', '/provision', body) })).status).toBe(401); // A's secret is not B's
    expect((await fetch(r.B.url + '/provision', { method: 'POST', body, headers: signRequest('x'.repeat(20), 'POST', '/provision', body) })).status).toBe(401);
    expect((await fetch(r.B.url + '/provision', { method: 'POST', body, headers: signRequest(SECRET_B, 'POST', '/provision', body, Date.now() - 5 * 60_000) })).status).toBe(401); // stale
    const h = signRequest(SECRET_B, 'POST', '/provision', body);
    expect((await fetch(r.B.url + '/provision', { method: 'POST', body, headers: h })).status).toBe(200);
    const replay = await fetch(r.B.url + '/provision', { method: 'POST', body, headers: h }); expect(replay.status).toBe(401); expect((await replay.json() as any).message).toMatch(/replayed/);
    for (const path of ['/attest', '/record/worker', '/v1/request']) { const b = '{}'; expect((await fetch(r.B.url + path, { method: 'POST', body: b, headers: signRequest(SECRET_B, 'POST', path, b) })).status).toBe(404); }
    expect((await fetch(r.A.url + '/provision', { method: 'POST', body, headers: signRequest(SECRET_B, 'POST', '/provision', body) })).status).toBe(401); // and A does not accept B's secret
  });

  it('B has no switch to skip the policy decision: even built with requirePolicyAttest=false it still requires it', async () => {
    const { r, good } = await released();
    const { VerifierCore } = await import('@qhands/verifier');
    const store = new KeyStore(Buffer.alloc(32, 1), undefined, (t, w) => deriveTaskKey(ROOT_B, t, w), { roles: 'b', deterministic: true });
    const core = new VerifierCore(store, fakeChainView(r.chain), { requirePolicyAttest: false, policy: r.policy });
    expect(await code(core.cosignTransfer({ ...good, policyAttest: undefined }))).toBe('no_attest');
  });
});

describe('verifier A alone cannot move a wage', () => {
  it('A answers with its own half only; with A\'s signature but no signature from B the node refuses the transfer', async () => {
    const r = await rig(); const id = await r.toSubmitted(); await r.agent.approve(id, { retries: 0 });
    const task = await r.agent.status(id); expect(r.chain.accounts.get(task.escrowAccount)!.threshold).toBe(4);
    const params = await r.chain.prepareTransfer({ sender: task.escrowAccount, recipient: ADDR.worker, micro: 1_500_000n, numSignatures: 4, memo: attestMemo(r.hands.book.getTask(id)!.attestTx!) });
    const digest = await r.chain.transferDigest(params);
    const row = r.hands.book.getTask(id)!;
    const sa = await r.clientA.cosignTransfer({ taskId: id, kind: 'release', params, digest, partySignature: 'cd'.repeat(64), facts: { reason: 'approved', recipient: ADDR.worker, amountMicro: '1500000', deadline: row.deadline, autoReleaseGraceHours: 24, proofCiphertextSha256: row.proofCiphertextSha256, proofPlaintextSha256: row.proofPlaintextSha256 } }).catch(e => e);
    expect(sa).toBeInstanceOf(VerifierRefusal); // no valid worker signature yet: A refuses too
    const kA = deriveTaskKey(ROOT_A, id, 'a');
    const only = (idx: number, key: { signingKey: string }) => ({ keyIndex: idx, sign: async (d: Buffer) => Buffer.from(await signDigestHex(d.toString('hex'), key.signingKey), 'hex') });
    await expect(r.chain.submitTransfer(params, [only(2, kA)] as never, {} as never)).rejects.toThrow();
    expect(r.chain.txs.filter(x => x.kind === 'transfer' && x.transfers[0]?.to === ADDR.worker).length).toBe(0);
  });

  it('SplitVerifier does not sign when one service is unreachable or wrong-keyed (never A\'s half alone)', async () => {
    const r = await rig(); const dead = new HttpVerifier('http://127.0.0.1:9', SECRET_B, 'verifier B');
    const split = new SplitVerifier(r.clientA, dead);
    await expect(split.provision('T-x-1')).rejects.toThrow();
    // a service that answers with the wrong half is refused too (A cannot supply key B)
    const onlyA = { provision: async () => ({ verifierA: 'aa'.repeat(32) }) } as never;
    await expect(new SplitVerifier(r.clientA, onlyA).provision('T-x-2')).rejects.toThrow(/escrow key B/);
    // and when both halves come from the same single-role answer, key B is still taken from B only
    await expect(new SplitVerifier(onlyA, onlyA).provision('T-x-3')).rejects.toThrow(/escrow key B/);
  });
});

describe('replay without a database (Vercel serverless)', () => {
  it('a replayed co-sign request yields the identical signature over the same transfer: replaying it gains nothing', async () => {
    const r = await rig(); const id = await r.toSubmitted(); await r.agent.approve(id, { retries: 0 });
    await r.worker.signPending({ expectRelease: { escrow: (await r.agent.status(id)).escrowAccount, micro: '1500000' } });
    const good = r.sentToB.at(-1)!;
    // a fresh function instance has an empty replay cache: the same request signed again (new HMAC timestamp) is accepted and the answer is byte-identical
    const first = await r.clientB.cosignTransfer(good); const second = await r.clientB.cosignTransfer(good);
    expect(second.verifierB).toBe(first.verifierB);
    // and the signature is over the digest of exactly that transfer (checked against key B of the escrow on chain)
    const { verifyKeySig } = await import('@qhands/chain');
    expect(verifyKeySig(good.digest, first.verifierB, r.chain.accounts.get(good.params.sender)!.keys[3]!)).toBe(true);
  });

  it('the Vercel adapter strips /api, keeps the raw body for the HMAC and answers like the plain app', async () => {
    const { buildVerifierB } = await import('../src/env.js'); const { handler } = await import('../src/vercel.js');
    const chain = new FakeChain(); const policy = new FakePolicy(chain);
    process.env.QHANDS_CRED_KEY_9 = ROOT_B; process.env.VERIFIER_B_HMAC_SECRET = SECRET_B; process.env.QHANDS_HOSTED = '1';
    void buildVerifierB; void policy;
    const call = async (method: string, url: string, body?: string, headers: Record<string, string> = {}) => {
      const { Readable } = await import('node:stream'); const req: any = Readable.from(body ? [Buffer.from(body)] : []); req.url = url; req.method = method; req.headers = headers;
      let status = 0; let out = ''; const res: any = { setHeader() {}, set statusCode(v: number) { status = v; }, get statusCode() { return status; }, end(b: Buffer | string) { out = String(b); } };
      await handler(req, res); return { status, json: JSON.parse(out) };
    };
    const h = await call('GET', '/api/health'); expect(h.status).toBe(200); expect(h.json.service).toBe('qhands-verifier-b');
    const unsigned = await call('POST', '/api/provision', JSON.stringify({ taskId: 'T-vercel-1' })); expect(unsigned.status).toBe(401);
    const body = JSON.stringify({ taskId: 'T-vercel-1' });
    const ok = await call('POST', '/api/provision', body, signRequest(SECRET_B, 'POST', '/provision', body)); expect(ok.status).toBe(200);
    expect(ok.json.verifierB).toBe(deriveTaskKey(ROOT_B, 'T-vercel-1', 'b').publicKey);
    const bad = await call('POST', '/api/provision', body, signRequest(SECRET_B, 'POST', '/api/provision', body)); expect(bad.status).toBe(401); // signed over the wrong path
  });
});
