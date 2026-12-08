import { describe, it, expect } from 'vitest';
import { newEdKey, signDigestHex, signControl, localKeySigner, verifyAttestTx, attestMemo, approvalDigestHex, presignedRefundMemo, presignedRefundMemoV3 } from '@qhands/chain';
import { generateHybridKeys, signHire, verifyQSeal, verifyDay, generateHistoryKeys, pqKeyHash, type HybridKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, ApiError, AgentSide, WorkerSide, DevVerifier } from '../src/index.js';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from './fake-chain.js';
import { FakePolicy } from './fake-policy.js';
import { Hono } from 'hono';
import { createHash } from 'node:crypto';
import { sealProof } from '@qhands/receipt';
import { mountPhoneRoutes, captureDigest } from '../src/demo/phone.js';

const ARBITER = 'arbiter-test-secret';
/** A registry owner account distinct from the agent's funding account (ADDR.agent). */
const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const fakeVerifyEscrow = ((prep: any, expected: any) => {
  for (const r of ['agent', 'worker'] as const) if (expected[r] && prep.publicKeys[r] !== expected[r]) return { ok: false, reason: `${r} key is not the expected key` };
  return { ok: true };
}) as never;
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' };

/** Policy-mode rig: the contract (fake) is the source of truth; the verifier reads it and attests before it co-signs. */
class PRig {
  chain = new FakeChain(); offsetMs = 0;
  fundingKey = newEdKey(); workerAcct = newEdKey(); workerKey = newEdKey(); agentPq: HybridKeys = generateHybridKeys();
  registryPq: string | null = null;
  book = new TaskBook(':memory:');
  policy = new FakePolicy(this.chain, () => this.now().getTime());
  vf = fakeVerifier(this.chain, { now: () => this.now(), policy: this.policy });
  hands: Hands; http: HandsHttp; agent: AgentSide; worker: WorkerSide; v3: boolean;
  /** Registry owner that posts the task when `separateOwner` is set (the hosted setup: the owner posts, the agent's funding account pays). */
  ownerKey = newEdKey();
  constructor(cfg: Partial<import('../src/service.js').HandsConfig> = {}, o: { agentPq?: boolean; separateOwner?: boolean } = {}) {
    this.v3 = !!cfg.custodyV3;
    this.chain.fundingKeys.set(ADDR.agent, this.fundingKey.publicKey); this.chain.listed.add(ADDR.agent);
    this.chain.fundingKeys.set(ADDR.worker, this.workerAcct.publicKey);
    const controlAccount = o.separateOwner ? OWNER : ADDR.agent, controlKey = o.separateOwner ? this.ownerKey : this.fundingKey;
    if (o.separateOwner) this.chain.controlKeys.set(OWNER, this.ownerKey.publicKey);
    const reg = fakeRegistry({ '7002': 'valid' }, controlAccount);
    this.hands = new Hands({ book: this.book, chain: this.chain, policy: this.policy, registry: { checkBadge: async t => ({ ...(await reg.checkBadge(t)), pqKeyHash: this.registryPq }) }, workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(),
      historyKeys: generateHistoryKeys(), verifier: this.vf.core, now: () => this.now(), cfg: { arbiterSecret: ARBITER, ...cfg } });
    this.http = new HandsHttp(createApp(this.hands));
    const attestOk = (h: string, x: { kind: 'release' | 'refund'; policyTaskId: string }) => verifyAttestTx(h, { ...x, verifier: this.policy.verifier, read: t => this.policy.readTx(t) });
    this.agent = new AgentSide(this.http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, this.fundingKey.signingKey), verifyAttest: attestOk,
      control: { account: controlAccount, sign: (m: string) => signControl(controlAccount, m, [localKeySigner(0, controlKey.signingKey)]) as never, signDigest: d => signDigestHex(d, controlKey.signingKey) },
      ...(o.agentPq === false ? {} : { hybridKeys: this.agentPq }) }, fakeVerifyEscrow);
    this.worker = new WorkerSide(this.http, ADDR.worker, this.workerKey, fakeVerifyEscrow, { accountKey: this.workerAcct.signingKey, verifyAttest: attestOk });
  }
  now() { return new Date(Date.now() + this.offsetMs); }
  hire(over: { hours?: number; country?: string } = {}) {
    return this.agent.hire({ question: 'Is the cafe open, and what is the special?', place: PLACE, radiusM: 300, wageMicro: '1500000', deadline: new Date(this.now().getTime() + (over.hours ?? 2) * 3600_000).toISOString(), ...(over.country ? { country: over.country } : {}) });
  }
  async toPosted(over: Parameters<PRig['hire']>[0] = {}) { const { task } = await this.hire(over); expect(await this.agent.advance(task.id)).toEqual(['policy_post']); return task.id as string; }
  async toFunded(over: Parameters<PRig['hire']>[0] = {}) {
    const id = await this.toPosted(over);
    await this.worker.accept(id);
    expect((await this.worker.signPending()).sort()).toEqual(['escrow_deploy', 'policy_accept', 'refund_presign']);
    if (!this.v3) expect(await this.agent.advance(id)).toEqual(['escrow_deploy']); // custody v3: the hirer signs nothing about the escrow
    expect(await this.agent.advance(id)).toEqual(['fund']);
    return id;
  }
  photo = new Uint8Array(Buffer.from('synthetic test photo bytes '.repeat(500)));
  submit() { return this.worker.submitProof(this.photo, Buffer.from(this.agent.kem.publicKey).toString('hex'), { capturedAt: this.now().toISOString(), lat: PLACE.lat + 0.0001, lon: PLACE.lon, dwellSeconds: 60 }); }
  async toSubmitted(over: Parameters<PRig['hire']>[0] = {}) { const id = await this.toFunded(over); await this.submit(); return id; }
  async release(id: string) { await this.agent.approve(id, { retries: 0 }); return this.worker.signPending({ expectRelease: { escrow: (await this.agent.status(id)).escrowAccount, micro: '1500000' } }); }
}
const code = async (p: Promise<unknown>) => { try { await p; return 'NO ERROR'; } catch (e) { return e instanceof ApiError ? (e.body.error as string) : String(e); } };

describe('policy mode: the contract is the source of truth', () => {
  it('happy path through the contract: post_task, record_worker, accept, submit_proof, attest_release, memo transfer, replay all checks', async () => {
    const r = new PRig();
    const id = await r.toSubmitted();
    expect((await r.agent.status(id)).policy.taskId).toBe('1');
    expect(await r.release(id)).toEqual(['release']);
    const t = await r.agent.status(id);
    expect(t.status).toBe('released');
    expect(r.policy.calls.map(c => c.method)).toEqual(['post_task', 'record_worker', 'accept', 'submit_proof', 'attest_release']);
    expect(r.policy.calls.every(c => c.ok)).toBe(true);
    expect((await r.policy.viewTask('1') as any).value.status).toBe('Released');
    // the PLT transfer memo carries the attest tx hash
    const rel = await r.chain.readTransfer(t.txs.release.hash);
    expect((rel.transfers[0] as any).memo).toBe(attestMemo(t.policy.txs.attest.hash));
    const rep = await r.http.get(`/replay?agent=7002&date=${new Date().toISOString().slice(0, 10)}`);
    const lines = rep.tasks[0].lines.map((l: any) => `${l.ok ? 'OK ' : 'BAD'} ${l.check}`);
    expect(lines.filter((l: string) => l.startsWith('BAD')), lines.join('\n')).toEqual([]);
    for (const k of ['post_task tx on chain', 'record_worker tx on chain', 'accept tx on chain', 'submit_proof tx on chain', 'attest_release tx on chain', 'contract view_task status is Released', 'transfer memo on chain carries the attest tx hash', 'Q-Seals recomputed']) expect(lines.some((l: string) => l.includes(k)), k).toBe(true);
    expect(rep.allOk).toBe(true);
  });

  it('a task is not visible to workers until post_task succeeded on the contract', async () => {
    const r = new PRig(); const { task } = await r.hire();
    expect(r.hands.nearby(PLACE.lat, PLACE.lon)).toEqual([]);
    expect(await code(r.worker.accept(task.id))).toBe('policy_pending');
    await r.agent.advance(task.id);
    expect(r.hands.nearby(PLACE.lat, PLACE.lon)).toHaveLength(1);
  });

  it('post_task is refused before anything is stored when the contract says the sender does not control the token', async () => {
    const r = new PRig(); r.policy.controllers.set('7002', new Set(['someone-else']));
    expect(await code(r.hire())).toBe('policy_refused');
    expect(r.book.listTasks()).toHaveLength(0);
  });

  it('on-chain refusal: a worker whose record expired has accept rejected by the contract and the task is cancelled', async () => {
    const r = new PRig({ policyPreflight: false });
    const id = await r.toPosted();
    // an expired record already exists on the contract
    await r.policy.send('record_worker', (await import('@qhands/chain')).policyParams.recordWorker({ worker: ADDR.worker, vaaTx: 'ab'.repeat(32), expiresMs: Date.now() - 1000, residence: 'DK' }).toString('hex'));
    await r.worker.accept(id);
    expect(await code(r.worker.signPending())).toBe('policy_refused');
    expect((await r.policy.calls.at(-1))).toMatchObject({ method: 'accept', ok: false, reject: 'WorkerExpired' });
    expect((await r.agent.status(id)).status).toBe('cancelled');
  });

  it('preflight refuses an expired worker before any state is stored', async () => {
    const r = new PRig(); const id = await r.toPosted();
    await r.policy.send('record_worker', (await import('@qhands/chain')).policyParams.recordWorker({ worker: ADDR.worker, vaaTx: 'ab'.repeat(32), expiresMs: Date.now() - 1000, residence: 'DK' }).toString('hex'));
    expect(await code(r.worker.accept(id))).toBe('policy_refused');
    expect((await r.agent.status(id)).status).toBe('posted');
  });

  it('wrong residence is refused by the contract', async () => {
    const r = new PRig(); const id = await r.toPosted({ country: 'DE' });
    // the DEV record would be written with the task country, so write a DK record first
    await r.policy.send('record_worker', (await import('@qhands/chain')).policyParams.recordWorker({ worker: ADDR.worker, vaaTx: 'ab'.repeat(32), expiresMs: Date.now() + 86400_000, residence: 'DK' }).toString('hex'));
    expect(await code(r.worker.accept(id))).toBe('policy_refused');
  });

  it('approve needs the proof hash on chain first, and the agent approval signature', async () => {
    const r = new PRig(); const id = await r.toFunded();
    expect(await code(r.agent.approve(id, { retries: 0 }))).not.toBe('NO ERROR'); // nothing submitted yet
    await r.worker.submitProof(r.photo, Buffer.from(r.agent.kem.publicKey).toString('hex'), { capturedAt: r.now().toISOString(), lat: PLACE.lat, lon: PLACE.lon, dwellSeconds: 60 });
    // no approvalSig
    const bad = await code(r.http.post(`/tasks/${id}/approve`, {}, { 'x-agent-key': (r.agent as any).keys.get(id) }));
    expect(bad).toBe('approval_signature_required');
    // a signature over another proof hash
    const wrong = await signDigestHex(approvalDigestHex('1', 'ff'.repeat(32)), r.agent.escrowKey.signingKey);
    expect(await code(r.http.post(`/tasks/${id}/approve`, { approvalSig: wrong }, { 'x-agent-key': (r.agent as any).keys.get(id) }))).toBe('approval_signature_required');
  });

  it('approve answers policy_pending until the worker has signed submit_proof', async () => {
    const r = new PRig(); const id = await r.toFunded();
    const { sealProof } = await import('@qhands/receipt'); const sealed = sealProof(r.photo, r.agent.kem.publicKey, id); r.worker.proofSha256 = sealed.plaintextSha256;
    await r.http.post(`/tasks/${id}/proof`, { sealed, meta: { nonceWord: r.worker.nonceWord, capturedAt: r.now().toISOString(), lat: PLACE.lat, lon: PLACE.lon, dwellSeconds: 60 } }, { 'x-worker-key': r.worker.workerKey });
    expect(await code(r.agent.approve(id, { retries: 0 }))).toBe('policy_pending');
    await r.worker.signPending();
    await expect(r.agent.approve(id, { retries: 0 })).resolves.toBeTruthy();
  });

  it('verifier: no co-signature without the attest, and none for a memo that names another tx', async () => {
    const r = new PRig(); const id = await r.toSubmitted();
    const row = r.hands.taskRow(id);
    // the verifier core refuses a release request without policyAttest
    await r.agent.approve(id, { retries: 0 });
    const act = r.book.actionsForTask(id).find(a => a.kind === 'release')!;
    const params = JSON.parse(act.paramsJson);
    const sig = await signDigestHex(act.digest, r.workerKey.signingKey);
    const base = { taskId: id, kind: 'release' as const, params, digest: act.digest, partySignature: sig, facts: { reason: 'approved' as const, recipient: ADDR.worker, amountMicro: row.wageMicro, deadline: row.deadline, autoReleaseGraceHours: 24, proofCiphertextSha256: row.proofCiphertextSha256, proofPlaintextSha256: row.proofPlaintextSha256 } };
    await expect(r.vf.core.cosignTransfer(base as never)).rejects.toMatchObject({ code: 'no_attest' });
    await expect(r.vf.core.cosignTransfer({ ...base, policyAttest: { policyTaskId: '1', attestTx: 'cd'.repeat(32) } } as never)).rejects.toMatchObject({ code: 'bad_memo' });
  });

  it('verifier: a refund attest is refused before deadline + 24 h and for a task with a proof; a release attest is refused without the agent approval', async () => {
    const r = new PRig(); const id = await r.toFunded();
    await expect(r.vf.core.attest({ taskId: id, policyTaskId: '1', kind: 'refund', reason: 'no_proof_by_deadline' })).rejects.toMatchObject({ code: 'policy_refused' }); // the CONTRACT answers RefundNotDue
    expect(r.policy.calls.at(-1)).toMatchObject({ method: 'attest_refund', ok: false, reject: 'RefundNotDue' });
    await r.submit();
    await expect(r.vf.core.attest({ taskId: id, policyTaskId: '1', kind: 'release', reason: 'approved' })).rejects.toMatchObject({ code: 'no_agent_approval' });
  });

  it('release re-checks the worker identity record at release time: an expired or missing record is refused before any attest', async () => {
    const r = new PRig(); const id = await r.toSubmitted();
    const [acct, rec] = [...(r.policy as any).workers.entries()][0];
    (r.policy as any).workers.set(acct, { ...rec, expiresMs: 1 });
    await expect(r.vf.core.attest({ taskId: id, policyTaskId: '1', kind: 'release', reason: 'approved' })).rejects.toMatchObject({ code: 'worker_record_expired' });
    (r.policy as any).workers.set(acct, { ...rec, residence: 'XX' });
    await expect(r.vf.core.attest({ taskId: id, policyTaskId: '1', kind: 'release', reason: 'approved' })).rejects.toMatchObject({ code: expect.stringMatching(/worker_residence_mismatch|no_agent_approval/) });
    (r.policy as any).workers.delete(acct);
    await expect(r.vf.core.attest({ taskId: id, policyTaskId: '1', kind: 'release', reason: 'approved' })).rejects.toMatchObject({ code: 'worker_record_missing' });
  });

  it('no-show: refund attested only after deadline + 24 h, memo carries the attest, agent gets the wage back', async () => {
    const r = new PRig(); const id = await r.toFunded({ hours: 1 });
    r.offsetMs = 3 * 3600_000; expect(await r.hands.sweepTimeouts()).toEqual([]); // past the deadline but inside the 24 h grace: the contract would refuse
    r.offsetMs = 26 * 3600_000; expect(await r.hands.sweepTimeouts()).toEqual([{ taskId: id, rule: 'refund_no_show' }]);
    expect(await r.agent.advance(id)).toEqual(['refund']);
    const t = await r.agent.status(id);
    expect(t.status).toBe('refunded'); expect((await r.policy.viewTask('1') as any).value.status).toBe('Refunded');
    // custody v2: the refund is the transfer the worker pre-signed at accept, so its memo is fixed (QHR2:<taskId>); the verifier still required the attest tx
    expect(t.policy.txs.attest.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(((await r.chain.readTransfer(t.txs.refund.hash)).transfers[0] as any).memo).toBe(presignedRefundMemo(id));
  });

  it('the worker client refuses to sign a release whose memo does not point at a valid attest tx', async () => {
    const r = new PRig(); const id = await r.toSubmitted();
    await r.agent.approve(id, { retries: 0 });
    const act = r.book.actionsForTask(id).find(a => a.kind === 'release')!; const p = JSON.parse(act.paramsJson);
    // tamper the stored request memo: the digest stays what the server stored, but the client checks the memo itself
    r.book.updateAction(act.id, { paramsJson: JSON.stringify({ ...p, memo: attestMemo('ee'.repeat(32)) }) });
    await expect(r.worker.signPending({ expectRelease: { escrow: p.sender, micro: '1500000' } })).rejects.toThrow(/refusing to sign release/);
  });
});

describe('Q1 agent hybrid signature on hire requests', () => {
  it('a signed hire is accepted, who shows pq_signed and the ML-DSA key hash, and the registry key must match', async () => {
    const r = new PRig(); const id = await r.toPosted();
    const who = await r.http.get(`/tasks/${id}/who`);
    expect(who).toMatchObject({ pq_signed: true, ml_dsa_key_hash: pqKeyHash(r.agentPq.mldsa65.publicKey), pq_registry_match: 'not_in_registry' });
    r.registryPq = pqKeyHash(r.agentPq.mldsa65.publicKey);
    const r2 = new PRig(); r2.registryPq = pqKeyHash(r2.agentPq.mldsa65.publicKey);
    const id2 = await r2.toPosted(); expect((await r2.http.get(`/tasks/${id2}/who`)).pq_registry_match).toBe('match');
  });
  it('a key that differs from the registry metadata key is refused', async () => {
    const r = new PRig(); r.registryPq = 'aa'.repeat(32);
    expect(await code(r.hire())).toBe('pq_key_mismatch');
  });
  it('a tampered body or a broken signature half is refused; an unsigned hire still works unless required', async () => {
    const r = new PRig();
    const { task } = await r.hire(); expect(task.status).toBe('posted');
    const mk = (over: Record<string, unknown>, mut?: (h: any) => void) => {
      const body: any = { agentToken: '7002', agentAccount: ADDR.agent, agentPublicKey: r.agent.escrowKey.publicKey, agentKemPublicKey: Buffer.from(r.agent.kem.publicKey).toString('hex'), question: 'Is the cafe open?', place: { ...PLACE }, radiusM: 300, wageMicro: '1500000', deadline: new Date(Date.now() + 7200_000).toISOString(), ...over };
      body.hybrid = signHire(JSON.parse(JSON.stringify(body)), '7002', r.agentPq); mut?.(body.hybrid); return body;
    };
    expect(await code(r.http.post('/tasks', mk({}, h => { h.receipt.bodyHash = '00'.repeat(32); })))).toBe('hire_signature_invalid');
    const tampered = mk({}); tampered.wageMicro = '9000000';
    expect(await code(r.http.post('/tasks', tampered))).toBe('hire_signature_invalid');
    expect(await code(r.http.post('/tasks', mk({}, h => { h.mldsa65.sig = '00'.repeat(h.mldsa65.sig.length / 2); })))).toBe('hire_signature_invalid');
    const strict = new PRig({ requireAgentPq: true }, { agentPq: false });
    expect(await code(strict.hire())).toBe('hire_signature_required');
  });
});

describe('Q2 Q-Seals and Q3 daily history root', () => {
  it('every lifecycle step is sealed (post, accept, proof, attest, release) and the seals verify', async () => {
    const r = new PRig(); const id = await r.toSubmitted(); await r.release(id);
    const page = await r.agent.proofPage(id, false);
    expect(page.qseals.map((q: any) => q.kind)).toEqual(expect.arrayContaining(['post', 'accept', 'proof', 'attest', 'release']));
    expect(page.qseals.every((q: any) => q.ok && q.ed25519 && q.mldsa65)).toBe(true);
    const serviceMlDsaSha256 = pqKeyHash(r.hands.keys.mldsa65.publicKey);
    expect(page.qseals.every((q: any) => verifyQSeal(q.envelope, { mldsa65PkSha256: serviceMlDsaSha256 }).ok)).toBe(true);
  });
  it('closing the day builds an SLH-DSA signed root over the seals that verifies without Ed25519, anchors it, and chains the next day', async () => {
    const r = new PRig(); const id = await r.toSubmitted(); await r.release(id);
    const day = new Date().toISOString().slice(0, 10);
    const b = await r.hands.closeDay(day);
    expect(b.anchor?.txHash).toBeTruthy();
    expect(verifyDay(b, { pinnedHistoryKeySha256: b.historyKeySha256, pinnedServiceMldsaSha256: b.serviceMlDsaSha256 }).ok).toBe(true);
    expect((await r.chain.readAnchor(b.anchor!.txHash, '51483152' + (await import('@qhands/receipt')).recordHash(b.signed))).matches).toBe(true);
    // a second day, one day later
    r.offsetMs = 24 * 3600_000; const id2 = await r.toPosted();
    const day2 = r.now().toISOString().slice(0, 10);
    const b2 = await r.hands.closeDay(day2);
    expect(b2.signed.record.prevAnchor?.txHash).toBe(b.anchor!.txHash);
    expect(verifyDay(b2).ok).toBe(true);
    // idempotent: the closed root is immutable
    expect((await r.hands.closeDay(day2)).signed.sig).toBe(b2.signed.sig);
    void id2;
  }, 60_000);
});

describe('phone capture: the photo is taken on a separate device through a link bound to the worker\'s signed hand-over', () => {
  const sha = (x: string) => createHash('sha256').update(x).digest('hex');
  it('assigned worker only; no upload without the hand-over; hand-over needs the worker key signature; one upload only', async () => {
    const r = new PRig(); const app = new Hono(); app.onError((err, c) => c.json({ error: (err as any).code ?? 'internal', message: String(err) }, ((err as any).httpStatus ?? 500) as 400)); mountPhoneRoutes(app, r.hands);
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => { const res = await app.request(path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, body: await res.json().catch(() => ({})) as any }; };
    const secret = 'phone-secret-1'; const sid = (await call('POST', '/phone/sessions', { secretHash: sha(secret) })).body.sid; const H = { 'x-session-secret': secret };
    expect((await call('GET', `/phone/sessions/${sid}`, undefined, { 'x-session-secret': 'nope' })).status).toBe(401);
    expect((await call('POST', `/phone/sessions/${sid}/location`, { lat: PLACE.lat, lon: PLACE.lon, accuracyM: 20 }, H)).status).toBe(200);
    expect((await call('POST', `/phone/sessions/${sid}/location`, { lat: 1, lon: 1, accuracyM: 20 }, H)).status).toBe(409); // asked once
    const id = await r.toPosted(); // PRig posts at PLACE
    expect((await call('POST', `/phone/sessions/${sid}/task`, { taskId: id, assignedWorker: ADDR.worker }, H)).status).toBe(200);
    await expect(r.hands.accept(id, { workerAccount: ADDR.agent, workerPublicKey: r.workerKey.publicKey })).rejects.toMatchObject({ code: 'not_assigned' });
    await r.worker.accept(id); await r.worker.signPending(); await r.agent.advance(id); await r.agent.advance(id);
    const t = (await r.agent.status(id)); expect(t.status).toBe('escrow_funded');
    const info = (await call('GET', `/tasks/${id}/capture-info`)).body; expect(info.phoneSession).toBe(true); expect(info.acceptTx.hash).toHaveLength(64); expect(info.handOver).toBeNull();
    const proof = () => ({ sealed: sealProof(new Uint8Array(Buffer.from('phone photo '.repeat(400))), r.agent.kem.publicKey, id), meta: { nonceWord: r.worker.nonceWord, capturedAt: r.now().toISOString(), lat: PLACE.lat, lon: PLACE.lon, dwellSeconds: 60 } });
    expect((await call('POST', `/tasks/${id}/proof-capture`, proof(), { 'x-capture-token': 'x'.repeat(48) })).status).toBe(401); // no hand-over yet
    // hand-over: wrong worker key secret, wrong signature, then the real one
    expect((await call('POST', `/tasks/${id}/capture-grant`, { signature: '0'.repeat(128) }, { 'x-worker-key': 'bad' })).status).toBe(401);
    expect((await call('POST', `/tasks/${id}/capture-grant`, { signature: '0'.repeat(128) }, { 'x-worker-key': r.worker.workerKey })).status).toBe(403);
    const sig = await signDigestHex(captureDigest(id, info.acceptTx.hash, sid), r.workerKey.signingKey);
    const gr = await call('POST', `/tasks/${id}/capture-grant`, { signature: sig }, { 'x-worker-key': r.worker.workerKey }); expect(gr.body.message ?? gr.status).toBe(gr.status === 200 ? gr.status : 'ok'); expect(gr.status).toBe(200);
    const sv = (await call('GET', `/phone/sessions/${sid}`, undefined, H)).body; expect(sv.grantReady).toBe(true); expect(sv.nonceWord).toBe(r.worker.nonceWord);
    expect((await call('POST', `/tasks/${id}/proof-capture`, proof(), { 'x-capture-token': 'y'.repeat(48) })).status).toBe(401);
    const up = await call('POST', `/tasks/${id}/proof-capture`, proof(), { 'x-capture-token': sv.captureToken }); expect(up.status).toBe(201);
    expect((await call('POST', `/tasks/${id}/proof-capture`, proof(), { 'x-capture-token': sv.captureToken })).status).toBe(409);
    expect((await call('GET', `/tasks/${id}/capture-info`)).body.photo.takenAt).toBeTruthy();
    expect((await r.agent.status(id)).status).toBe('proof_submitted');
    // custody v2 on the phone path: the refund was pre-signed at accept, and the release carries 4 signatures [worker, verifierA, verifierB, workerB]
    expect(r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')?.state).toBe('done');
    (r.worker as any).proofSha256 = (await r.agent.status(id)).proof.plaintextSha256; // the phone sealed it; the worker page checks the hash it shows
    expect(await r.worker.signPending()).toEqual(['policy_submit_proof']); // the worker's own submit_proof call (the wallet in the web app)
    expect(await r.release(id)).toEqual(['release']);
    const done = await r.agent.status(id); expect(done.status).toBe('released'); expect(done.custody.version).toBe(2);
    expect((await r.chain.readSignerSet(done.txs.release.hash))!.senderKeyIndexes).toEqual([1, 2, 3, 4]);
  });
});

describe('proof labels follow the escrow version', () => {
  it('v2: 5 keys, threshold 4, index 4 = workerB; v1: 4 keys, threshold 3', async () => {
    const r2 = new PRig(); const id2 = await r2.toFunded();
    const p2: any = await r2.hands.proofPage(id2, false);
    expect(p2.escrow).toMatchObject({ custodyVersion: 2, keys: 5, credentialThreshold: 4 }); expect(p2.escrow.keyRoles['4']).toBe('workerB'); expect(p2.escrow.design).toMatch(/5 keys.*threshold 4/);
    const r1 = new PRig({ custodyV2: false }); const id1 = await r1.toPosted();
    const p1: any = await r1.hands.proofPage(id1, false);
    expect(p1.escrow).toMatchObject({ custodyVersion: 1, keys: 4, credentialThreshold: 3 }); expect(p1.escrow.keyRoles['4']).toBeUndefined();
  });
});

describe('identity at payment time (API side)', () => {
  it('the API re-reads the worker record before the release attest, refuses a lapsed record, and the proof page shows the check', async () => {
    const r = new PRig(); const id = await r.toSubmitted();
    const [acct, rec] = [...(r.policy as any).workers.entries()][0];
    (r.policy as any).workers.set(acct, { ...rec, expiresMs: 1 });
    const attestsBefore = r.policy.calls.filter((c: any) => /^attest_/.test(c.method)).length;
    await expect((r.hands as any).attestOrThrow(r.hands.taskRow(id), 'release', 'approved', 'ab'.repeat(64))).rejects.toMatchObject({ code: 'worker_identity_lapsed' });
    expect(r.policy.calls.filter((c: any) => /^attest_/.test(c.method)).length).toBe(attestsBefore);
    let p: any = await r.hands.proofPage(id, false);
    expect(p.identityAtRelease).toMatchObject({ ok: false, worker: acct }); expect(p.identityAtRelease.reason).toMatch(/expired/);
    (r.policy as any).workers.set(acct, rec);
    await (r.hands as any).recheckWorkerIdentity(r.hands.taskRow(id));
    p = await r.hands.proofPage(id, false);
    expect(p.identityAtRelease).toMatchObject({ ok: true, reason: null, residence: rec.residence }); expect(p.identityAtRelease.source).toMatch(/view_worker/);
    expect(p.identityAtRelease.anchorTx).toMatch(/^[0-9a-f]{64}$/); expect(p.identityAtRelease.anchorMemo).toMatch(/QHI1/);
  });
});

describe('1722 photo check does more than a hash compare', () => {
  it('imageInfo reads real headers; verifyPhotoBinding checks session, nonce word, freshness and image', async () => {
    const { imageInfo, verifyPhotoBinding } = await import('../src/demo/phone.js');
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([0, 0, 2, 128, 0, 0, 1, 224]), Buffer.alloc(3000)]);
    expect(imageInfo(png)).toEqual({ format: 'png', width: 640, height: 480 });
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 1, 224, 2, 128, 3]), Buffer.alloc(3000)]);
    expect(imageInfo(jpg)).toEqual({ format: 'jpeg', width: 640, height: 480 }); expect(imageInfo(Buffer.from('not an image at all'))).toBeNull();
    const sha = 'ab'.repeat(32);
    const task = { nonceWord: 'amber-falcon-4821', nonceIssuedAt: '2026-12-05T10:00:00.000Z', deadline: '2026-12-05T13:00:00.000Z', proofMetaJson: JSON.stringify({ nonceWord: 'amber-falcon-4821', capturedAt: '2026-12-05T10:05:00.000Z' }), proofSubmittedAt: '2026-12-05T10:05:30.000Z', proofPlaintextSha256: sha };
    expect(verifyPhotoBinding({ bytes: png, sha256: sha, sessionPhotoSha: sha, task }).every(x => x.ok)).toBe(true);
    const bad = (o: object, extra: object = {}) => verifyPhotoBinding({ bytes: png, sha256: sha, sessionPhotoSha: sha, task: { ...task, ...o }, ...extra }).filter(x => !x.ok).map(x => x.label.split(':')[0]);
    expect(bad({}, { sessionPhotoSha: 'cd'.repeat(32) })).toEqual(['Session binding']);
    expect(bad({ proofMetaJson: JSON.stringify({ nonceWord: 'amber-falcon-0000', capturedAt: '2026-12-05T10:05:00.000Z' }) })).toEqual(['Nonce word']);
    expect(bad({ proofMetaJson: JSON.stringify({ nonceWord: 'amber-falcon-4821', capturedAt: '2026-12-05T08:00:00.000Z' }) })).toEqual(['Freshness']);
    expect(verifyPhotoBinding({ bytes: Buffer.from('xx'), sha256: sha, sessionPhotoSha: sha, task }).filter(x => !x.ok).map(x => x.label.split(':')[0])).toEqual(['Image']);
  });
});

describe('custody v3: the hirer holds no escrow key; the sweeper completes the no-show refund alone', () => {
  const v3 = () => new PRig({ custodyV3: true });
  it('new tasks state the 4-key, threshold-4 shape without a hirer key; accept needs both worker keys', async () => {
    const r = v3(); const id = await r.toPosted(); const t = await r.agent.status(id);
    expect(t.custody).toMatchObject({ version: 3, credentialThreshold: 4, teamKeys: 2, keys: ['worker', 'workerB', 'verifierA', 'verifierB'] });
    const k = newEdKey();
    expect(await code(r.http.post(`/tasks/${id}/accept`, { workerAccount: ADDR.worker, workerPublicKey: k.publicKey }))).toBe('second_worker_key_required');
  });
  it('the escrow is deployed only after BOTH worker keys signed it and the refund; the agent is never asked to sign the deployment', async () => {
    const r = v3(); const id = await r.toPosted(); await r.worker.accept(id);
    expect(await r.agent.advance(id)).toEqual([]); // nothing for the hirer: no escrow signature, no refund signature
    expect((await r.worker.signPending()).sort()).toEqual(['escrow_deploy', 'policy_accept', 'refund_presign']);
    const s = await r.chain.readEscrowStructure((await r.agent.status(id)).escrowAccount);
    expect(s.credentialThreshold).toBe(4); expect(s.keyIndexes).toEqual([0, 1, 2, 3]);
    expect(Object.values(s.keys)).not.toContain(r.agent.escrowKey.publicKey);
    const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!;
    expect(pre.sigs.worker).toBeTruthy(); expect(pre.sigs.workerB).toBeTruthy(); expect(JSON.parse(pre.paramsJson).memo).toBe(presignedRefundMemoV3(id));
    expect(await r.agent.advance(id)).toEqual(['fund']);
  });
  it('release: worker + worker B (live) + both verifiers, signer set 0,1,2,3, memo carries the attest tx', async () => {
    const r = v3(); const id = await r.toSubmitted();
    expect(await r.release(id)).toEqual(['release']);
    const t = await r.agent.status(id); expect(t.status).toBe('released');
    expect((await r.chain.readSignerSet(t.txs.release.hash))!.senderKeyIndexes).toEqual([0, 1, 2, 3]);
    expect(((await r.chain.readTransfer(t.txs.release.hash)).transfers[0] as any).memo).toBe(attestMemo(t.policy.txs.attest.hash));
    const rep = await r.http.get(`/replay?agent=7002&date=${new Date().toISOString().slice(0, 10)}`);
    expect(rep.tasks[0].lines.filter((l: any) => !l.ok), JSON.stringify(rep.tasks[0].lines.filter((l: any) => !l.ok))).toEqual([]);
  });
  it('no-show: the sweeper alone attests, signs with the stored pre-signatures and both verifiers, and the wage is back with the hirer (no agent call at all)', async () => {
    const r = v3(); const id = await r.toFunded({ hours: 1 });
    r.offsetMs = 3 * 3600_000; expect(await r.hands.sweepTimeouts()).toEqual([]); // inside the 24 h grace: nothing is attested
    r.offsetMs = 26 * 3600_000; expect(await r.hands.sweepTimeouts()).toEqual([{ taskId: id, rule: 'refund_no_show_v3_executed' }]);
    const t = await r.agent.status(id);
    expect(t.status).toBe('refunded'); expect((await r.policy.viewTask('1') as any).value.status).toBe('Refunded');
    expect(((await r.chain.readTransfer(t.txs.refund.hash)).transfers[0] as any).memo).toBe(presignedRefundMemoV3(id));
    expect((await r.chain.readSignerSet(t.txs.refund.hash))!.senderKeyIndexes).toEqual([0, 1, 2, 3]);
    expect(await r.hands.sweepTimeouts()).toEqual([]); // idempotent
  });
  it('after a release the pre-signed refund is dead (escrow nonce already used)', async () => {
    const r = v3(); const id = await r.toSubmitted(); await r.release(id);
    const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!; const params = JSON.parse(pre.paramsJson);
    const { fixedSigner } = await import('@qhands/chain');
    const dg = pre.digest; const mk = (idx: number, sig: string) => fixedSigner(idx, sig, dg);
    const a = await signDigestHex(dg, r.vf.store.getOrCreate(id).a.signingKey), b = await signDigestHex(dg, r.vf.store.getOrCreate(id).b.signingKey);
    await expect(r.chain.submitTransfer(params, [mk(0, pre.sigs.worker!), mk(1, pre.sigs.workerB!), mk(2, a), mk(3, b)], {})).rejects.toThrow(/Duplicate nonce/);
  });
  it('the team alone (verifier A + B, 2 keys) and any 3 keys are below the threshold on the escrow', async () => {
    const r = v3(); const id = await r.toFunded(); const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!; const params = JSON.parse(pre.paramsJson);
    const { fixedSigner } = await import('@qhands/chain'); const dg = pre.digest;
    const ks = r.vf.store.getOrCreate(id); const a = await signDigestHex(dg, ks.a.signingKey), b = await signDigestHex(dg, ks.b.signingKey);
    const all = [fixedSigner(0, pre.sigs.worker!, dg), fixedSigner(1, pre.sigs.workerB!, dg), fixedSigner(2, a, dg), fixedSigner(3, b, dg)];
    for (const drop of [0, 1, 2, 3]) { const three = all.filter((_, i) => i !== drop); await expect(r.chain.submitTransfer({ ...params, numSignatures: 3 }, three, {})).rejects.toThrow(); }
    await expect(r.chain.submitTransfer({ ...params, numSignatures: 2 }, [all[2]!, all[3]!], {})).rejects.toThrow();
  });
  it('verifiers refuse a v3 refund with a missing second pre-signature, a wrong memo, or no attest; and a release without the second worker key', async () => {
    const r = v3(); const id = await r.toFunded({ hours: 1 }); r.offsetMs = 26 * 3600_000;
    const attestTx = (await r.vf.core.attest({ taskId: id, policyTaskId: '1', kind: 'refund', reason: 'no_proof_by_deadline' })).attestTx;
    const row = r.hands.taskRow(id); const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!; const params = JSON.parse(pre.paramsJson);
    const facts = { reason: 'no_proof_by_deadline' as const, recipient: row.agentAccount, amountMicro: row.wageMicro, deadline: row.deadline, autoReleaseGraceHours: 24, proofCiphertextSha256: null, proofPlaintextSha256: null };
    const base = { taskId: id, kind: 'refund' as const, params, digest: pre.digest, partySignature: pre.sigs.worker!, facts, policyAttest: { policyTaskId: '1', attestTx } };
    await expect(r.vf.core.cosignTransfer({ ...base, extraSignatures: {} } as never)).rejects.toMatchObject({ code: 'bad_party_signature' });
    await expect(r.vf.core.cosignTransfer({ ...base, policyAttest: undefined, extraSignatures: { 1: pre.sigs.workerB! } } as never)).rejects.toMatchObject({ code: 'no_attest' });
    await expect(r.vf.core.cosignTransfer({ ...base, params: { ...params, memo: presignedRefundMemo(id) }, digest: await r.chain.transferDigest({ ...params, memo: presignedRefundMemo(id) }), extraSignatures: { 1: pre.sigs.workerB! } } as never)).rejects.toMatchObject({ code: expect.stringMatching(/bad_transfer|bad_party_signature/) });
    await expect(r.vf.core.cosignTransfer({ ...base, extraSignatures: { 1: pre.sigs.workerB! } } as never)).resolves.toHaveProperty('verifierA'); // the exact pre-signed refund is signed
  });
  it('v1 and v2 tasks are untouched: a v2 task still needs the hirer for its refund', async () => {
    const r = new PRig({ custodyV3: false }); const id = await r.toFunded({ hours: 1 });
    r.offsetMs = 26 * 3600_000; expect(await r.hands.sweepTimeouts()).toEqual([{ taskId: id, rule: 'refund_no_show' }]);
    expect(await r.agent.advance(id)).toEqual(['refund']);
    expect((await r.agent.status(id)).custody.version).toBe(2);
  });
});

describe('no-show refund when the account that posts the task is not the account that pays the wage', () => {
  const rig = () => new PRig({ custodyV3: true }, { separateOwner: true });
  it('the contract records the posting owner, the escrow is funded by the agent account, and the sweeper still lands the refund to the payer', async () => {
    const r = rig(); const id = await r.toFunded({ hours: 1 });
    expect((await r.policy.viewTask('1') as any).value.agentAccount).toBe(OWNER);
    const t0 = await r.agent.status(id); expect((await r.chain.readTransfer(t0.txs.fund.hash)).transfers[0]!.from).toBe(ADDR.agent);
    r.offsetMs = 26 * 3600_000; expect(await r.hands.sweepTimeouts()).toEqual([{ taskId: id, rule: 'refund_no_show_v3_executed' }]);
    const t = await r.agent.status(id); expect(t.status).toBe('refunded');
    const tr = (await r.chain.readTransfer(t.txs.refund.hash)).transfers[0]!;
    expect(tr.to).toBe(ADDR.agent); expect(tr.amountMicro).toBe('1500000');
    expect((await r.chain.readSignerSet(t.txs.refund.hash))!.senderKeyIndexes).toEqual([0, 1, 2, 3]);
  });
  it('without the funding transaction the verifier refuses once, the sweeper stops retrying and the record shows one grouped error', async () => {
    const r = rig(); const id = await r.toFunded({ hours: 1 });
    r.book.updateTask(id, { fundTx: null }, new Date().toISOString());
    r.offsetMs = 26 * 3600_000;
    expect(await r.hands.sweepTimeouts()).toEqual([]); expect(await r.hands.sweepTimeouts()).toEqual([]); expect(await r.hands.sweepTimeouts()).toEqual([]);
    expect(r.hands.refundBlocked.get(id)).toMatch(/bad_transfer/);
    const ev = r.hands.book.events(id) as { type: string }[];
    expect(ev.filter(e => e.type === 'no_show_refund_blocked').length).toBe(1);
    expect(ev.filter(e => e.type === 'action_failed').length).toBe(1);
    const p = await r.hands.proofPage(id, false); expect(p.refundState).toBe('blocked'); expect(String(p.refundBlockedReason)).toMatch(/funded this escrow/);
  });
  it('the verifier pays a refund to a non-posting account only when the funding transaction it reads from the chain shows that account paid this wage into this escrow', async () => {
    const r = rig(); const id = await r.toFunded({ hours: 1 }); r.offsetMs = 26 * 3600_000;
    const row = r.hands.taskRow(id); const attestTx = (await r.vf.core.attest({ taskId: id, policyTaskId: row.policyTaskId!, kind: 'refund', reason: 'no_proof_by_deadline' })).attestTx;
    const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!; const params = JSON.parse(pre.paramsJson);
    expect(params.recipient).toBe(ADDR.agent);
    const facts = (fundTx: string | null) => ({ reason: 'no_proof_by_deadline' as const, recipient: ADDR.agent, amountMicro: row.wageMicro, deadline: row.deadline, autoReleaseGraceHours: 24, proofCiphertextSha256: null, proofPlaintextSha256: null, fundTx });
    const req = (fundTx: string | null) => ({ taskId: id, kind: 'refund' as const, params, digest: pre.digest, partySignature: pre.sigs.worker!, extraSignatures: { 1: pre.sigs.workerB! }, facts: facts(fundTx), policyAttest: { policyTaskId: row.policyTaskId!, attestTx } });
    for (const bad of [null, row.policyPostTx!, 'f'.repeat(64)]) await expect(r.vf.core.cosignTransfer(req(bad) as never)).rejects.toMatchObject({ code: 'bad_transfer' });
    const ok = await r.vf.core.cosignTransfer(req(row.fundTx!) as never);
    expect(ok.verifierA).toMatch(/^[0-9a-f]{128}$/); expect(ok.verifierB).toMatch(/^[0-9a-f]{128}$/);
  });
  it('the wage is not locked when the pre-signed refund would return it to another account', async () => {
    const r = rig(); const id = await r.toPosted({ hours: 1 }); await r.worker.accept(id); await r.worker.signPending();
    const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!;
    r.book.updateAction(pre.id, { paramsJson: JSON.stringify({ ...JSON.parse(pre.paramsJson), recipient: OWNER }) });
    expect(await code(r.agent.advance(id))).toMatch(/refund_recipient_mismatch|chain_action_failed/);
    expect((await r.agent.status(id)).status).not.toBe('escrow_funded');
  });
});

