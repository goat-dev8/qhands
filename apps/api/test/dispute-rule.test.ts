import { describe, it, expect } from 'vitest';
import { newEdKey, signDigestHex, signControl, localKeySigner, verifyAttestTx, VerifierRefusal } from '@qhands/chain';
import { generateHybridKeys, generateHistoryKeys, type HybridKeys } from '@qhands/receipt';
import { disputeDigestHex, reasonSha256 } from '@qhands/verifier';
import { Hands, TaskBook, createApp, HandsHttp, ApiError, AgentSide, WorkerSide, DevVerifier, HandsError } from '../src/index.js';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from './fake-chain.js';
import { FakePolicy } from './fake-policy.js';

const ARBITER = 'arbiter-test-secret';
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' };
const REASON = 'the photo shows another shop front';
const fakeVerifyEscrow = ((prep: any, expected: any) => {
  for (const r of ['agent', 'worker'] as const) if (expected[r] && prep.publicKeys[r] !== expected[r]) return { ok: false, reason: `${r} key is not the expected key` };
  return { ok: true };
}) as never;

/** Policy-mode rig (contract fake is the source of truth; verifier A reads it and attests). */
class Rig {
  chain = new FakeChain(); offsetMs = 0;
  fundingKey = newEdKey(); workerAcct = newEdKey(); workerKey = newEdKey(); agentPq: HybridKeys = generateHybridKeys();
  book = new TaskBook(':memory:');
  policy = new FakePolicy(this.chain, () => this.now().getTime());
  vf = fakeVerifier(this.chain, { now: () => this.now(), policy: this.policy });
  hands: Hands; http: HandsHttp; agent: AgentSide; worker: WorkerSide; v3: boolean;
  constructor(cfg: Partial<import('../src/service.js').HandsConfig> = {}) {
    this.v3 = !!cfg.custodyV3;
    this.chain.fundingKeys.set(ADDR.agent, this.fundingKey.publicKey); this.chain.listed.add(ADDR.agent);
    this.chain.fundingKeys.set(ADDR.worker, this.workerAcct.publicKey);
    const reg = fakeRegistry({ '7002': 'valid' }, ADDR.agent);
    this.hands = new Hands({ book: this.book, chain: this.chain, policy: this.policy, registry: { checkBadge: async t => ({ ...(await reg.checkBadge(t)), pqKeyHash: null }) }, workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(),
      historyKeys: generateHistoryKeys(), verifier: this.vf.core, now: () => this.now(), cfg: { arbiterSecret: ARBITER, ...cfg } });
    this.http = new HandsHttp(createApp(this.hands));
    const attestOk = (h: string, x: { kind: 'release' | 'refund'; policyTaskId: string }) => verifyAttestTx(h, { ...x, verifier: this.policy.verifier, read: t => this.policy.readTx(t) });
    this.agent = new AgentSide(this.http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, this.fundingKey.signingKey), verifyAttest: attestOk,
      control: { account: ADDR.agent, sign: (m: string) => signControl(ADDR.agent, m, [localKeySigner(0, this.fundingKey.signingKey)]) as never, signDigest: d => signDigestHex(d, this.fundingKey.signingKey) },
      hybridKeys: this.agentPq }, fakeVerifyEscrow);
    this.worker = new WorkerSide(this.http, ADDR.worker, this.workerKey, fakeVerifyEscrow, { accountKey: this.workerAcct.signingKey, verifyAttest: attestOk });
  }
  now() { return new Date(Date.now() + this.offsetMs); }
  async toFunded(hours = 2) {
    const { task } = await this.agent.hire({ question: 'Is the cafe open, and what is the special?', place: PLACE, radiusM: 300, wageMicro: '1500000', deadline: new Date(this.now().getTime() + hours * 3600_000).toISOString() });
    const id = task.id as string;
    await this.agent.advance(id); await this.worker.accept(id); await this.worker.signPending();
    if (!this.v3) await this.agent.advance(id);
    await this.agent.advance(id);
    return id;
  }
  photo = new Uint8Array(Buffer.from('synthetic dispute test photo bytes '.repeat(500)));
  async toSubmitted() {
    const id = await this.toFunded();
    await this.worker.submitProof(this.photo, Buffer.from(this.agent.kem.publicKey).toString('hex'), { capturedAt: this.now().toISOString(), lat: PLACE.lat + 0.0001, lon: PLACE.lon, dwellSeconds: 60 });
    return id;
  }
  secret(id: string) { return (this.agent as any).keys.get(id) as string; }
  row(id: string) { return this.book.getTask(id)!; }
  /** the agent's signed rejection, with any field overridden */
  async disputeSig(id: string, o: { policyTaskId?: string; proofHash?: string | null; reason?: string; key?: string } = {}) {
    const t = this.row(id);
    return signDigestHex(disputeDigestHex(o.policyTaskId ?? t.policyTaskId!, o.proofHash === undefined ? t.proofPlaintextSha256 : o.proofHash, reasonSha256(o.reason ?? REASON)), o.key ?? this.agent.escrowKey.signingKey);
  }
  /** calls verifier A's attest directly, as the API would for an arbiter refund */
  attestRefund(id: string, disputeProof?: { signature: string; reasonSha256: string }) {
    const t = this.row(id);
    return this.vf.core.attest({ taskId: id, policyTaskId: t.policyTaskId!, kind: 'refund', reason: 'arbiter_refund', ...(this.v3 ? { agentPublicKey: t.agentPublicKey } : {}), ...(disputeProof ? { disputeProof } : {}) });
  }
}
const code = async (p: Promise<unknown>) => { try { await p; return 'NO ERROR'; } catch (e) { return e instanceof ApiError ? (e.body.error as string) : e instanceof VerifierRefusal ? e.code : e instanceof HandsError ? `${e.code}:${(e.extra as any)?.code ?? ''}` : String(e); } };
const attestCalls = (r: Rig) => [...(r.policy as any).txs.values()].filter((t: any) => t.method === 'attest_refund' || t.method === 'attest_release') as { method: string; ok: boolean; paramHex: string; hash: string }[];

for (const custody of ['v3', 'v2'] as const) {
  describe(`dispute rule (${custody}): an arbiter refund needs the agent's signed rejection`, () => {
    const mk = () => new Rig(custody === 'v3' ? { custodyV3: true } : {});

    it('refuses an arbiter refund when the dispute has no agent-signed rejection; nothing is attested and the task stays disputed', async () => {
      const r = mk(); const id = await r.toSubmitted();
      const rej = r.hands.reject(id, r.secret(id), REASON);
      expect(rej.disputeSigned).toBe(false);
      expect(await code(r.hands.resolve(id, ARBITER, 'refund'))).toBe('attest_refused:no_dispute_record');
      expect(r.row(id).status).toBe('disputed'); expect(r.row(id).verdict).toBeNull();
      expect(attestCalls(r)).toEqual([]);
      expect((await r.policy.viewTask(r.row(id).policyTaskId!) as any).value.status).toBe('ProofSubmitted');
      expect(await code(r.attestRefund(id))).toBe('no_dispute_record');
    });

    it('refuses a signature made for another task, another reason hash, another proof hash, or with another key', async () => {
      const r = mk(); const id = await r.toSubmitted(); r.hands.reject(id, r.secret(id), REASON);
      const rs = reasonSha256(REASON);
      expect(await code(r.attestRefund(id, { signature: await r.disputeSig(id, { policyTaskId: '99' }), reasonSha256: rs }))).toBe('no_dispute_record');
      expect(await code(r.attestRefund(id, { signature: await r.disputeSig(id, { reason: 'another reason' }), reasonSha256: rs }))).toBe('no_dispute_record');
      // a valid signature over another reason, sent with that other reason's hash, still names another reason than the one the API holds;
      // the verifier only checks the pair, so the API sends the hash of the stored reason (see the end-to-end test below)
      expect(await code(r.attestRefund(id, { signature: await r.disputeSig(id, { proofHash: 'ab'.repeat(32) }), reasonSha256: rs }))).toBe('no_dispute_record');
      expect(await code(r.attestRefund(id, { signature: await r.disputeSig(id, { proofHash: null }), reasonSha256: rs }))).toBe('no_dispute_record');
      expect(await code(r.attestRefund(id, { signature: await r.disputeSig(id, { key: newEdKey().signingKey }), reasonSha256: rs }))).toBe('no_dispute_record');
      expect(await code(r.attestRefund(id, { signature: 'zz'.repeat(64), reasonSha256: rs }))).toBe('no_dispute_record');
      expect(attestCalls(r)).toEqual([]);
    });

    it('the API refuses a dispute signature that does not verify, before any state changes', async () => {
      const r = mk(); const id = await r.toSubmitted();
      // the HTTP route still opens an unsigned dispute (an arbiter refund of it is then refused, see above)
      expect((await r.http.post(`/tasks/${id}/reject`, { reason: REASON }, { 'x-agent-key': r.secret(id) })).task.status).toBe('disputed');
      const r2 = mk(); const id2 = await r2.toSubmitted();
      const bad = await r2.disputeSig(id2, { reason: 'something else entirely' });
      let err: unknown; try { r2.hands.reject(id2, r2.secret(id2), REASON, bad); } catch (e) { err = e; }
      expect((err as HandsError).code).toBe('bad_dispute_signature');
      expect(r2.row(id2).status).toBe('proof_submitted'); expect(r2.row(id2).disputeSig ?? null).toBeNull();
    });

    it('accepts a valid agent-signed rejection end to end: reject, resolve, attest_refund with the dispute flag', async () => {
      const r = mk(); const id = await r.toSubmitted();
      const sig = await r.disputeSig(id);
      const rej = r.hands.reject(id, r.secret(id), REASON, sig);
      expect(rej.disputeSigned).toBe(true); expect(r.row(id).disputeSig).toBe(sig);
      const res: any = await r.hands.resolve(id, ARBITER, 'refund');
      const calls = attestCalls(r);
      expect(calls.map(c => [c.method, c.ok])).toEqual([['attest_refund', true]]);
      expect(Buffer.from(calls[0]!.paramHex, 'hex')[8]).toBe(1); // disputeForAgent
      expect((await r.policy.viewTask(r.row(id).policyTaskId!) as any).value.status).toBe('Refunded');
      expect(r.row(id).attestTx).toBe(calls[0]!.hash);
      if (custody === 'v3') { expect(res.executed).toBe(true); expect(r.row(id).status).toBe('refunded'); expect(r.row(id).refundTx).toBeTruthy(); }
      else { expect(res.awaiting).toMatchObject({ kind: 'refund', from: 'agent' }); }
    });

    it('AgentSide.reject signs the QHD1 record over HTTP, so the arbiter refund that follows is attested', async () => {
      const r = mk(); const id = await r.toSubmitted();
      const rej: any = await r.agent.reject(id, REASON);
      expect(rej.disputeSigned).toBe(true); expect(r.row(id).disputeSig).toMatch(/^[0-9a-f]{128}$/);
      await r.hands.resolve(id, ARBITER, 'refund');
      expect(attestCalls(r).map(c => [c.method, c.ok])).toEqual([['attest_refund', true]]);
    });

    it('arbiter_release needs no agent signature (unchanged)', async () => {
      const r = mk(); const id = await r.toSubmitted(); r.hands.reject(id, r.secret(id), REASON);
      const res: any = await r.hands.resolve(id, ARBITER, 'release');
      expect(res.awaiting).toMatchObject({ kind: 'release', from: 'worker' });
      expect(attestCalls(r).map(c => [c.method, c.ok])).toEqual([['attest_release', true]]);
      expect(r.row(id).verdict).toBe('arbiter_released');
    });
  });
}

describe('no-show refund is unaffected by the dispute rule', () => {
  it('custody v3: the sweeper lands the pre-signed refund after deadline + 24 h with no dispute record', async () => {
    const r = new Rig({ custodyV3: true }); const id = await r.toFunded(1);
    r.offsetMs = 26 * 3600_000;
    expect(await r.hands.sweepTimeouts()).toEqual([{ taskId: id, rule: 'refund_no_show_v3_executed' }]);
    expect(r.row(id).status).toBe('refunded');
    const calls = attestCalls(r); expect(calls.map(c => c.method)).toEqual(['attest_refund']); expect(Buffer.from(calls[0]!.paramHex, 'hex')[8]).toBe(0);
  });
  it('verifier A attests a no-show refund without any dispute proof', async () => {
    const r = new Rig({ custodyV3: true }); const id = await r.toFunded(1); r.offsetMs = 26 * 3600_000;
    const t = r.row(id);
    expect(await r.vf.core.attest({ taskId: id, policyTaskId: t.policyTaskId!, kind: 'refund', reason: 'no_proof_by_deadline', agentPublicKey: t.agentPublicKey })).toMatchObject({ attestTx: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
  it('co-signing refuses an arbiter refund that points at a non-dispute attest_refund; the same transfer as a no-show refund is signed', async () => {
    const r = new Rig({ custodyV3: true }); const id = await r.toFunded(1); r.offsetMs = 26 * 3600_000;
    const t = r.row(id);
    const { attestTx } = await r.vf.core.attest({ taskId: id, policyTaskId: t.policyTaskId!, kind: 'refund', reason: 'no_proof_by_deadline', agentPublicKey: t.agentPublicKey });
    const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!; const params = JSON.parse(pre.paramsJson);
    const req = (reason: string) => ({ taskId: id, kind: 'refund', params, digest: pre.digest, partySignature: pre.sigs.worker, extraSignatures: { 1: pre.sigs.workerB }, policyAttest: { policyTaskId: t.policyTaskId!, attestTx },
      facts: { reason, recipient: params.recipient, amountMicro: params.micro, deadline: t.deadline, autoReleaseGraceHours: 24, proofCiphertextSha256: null, proofPlaintextSha256: null, fundTx: t.fundTx } }) as never;
    expect(await code(r.vf.core.cosignTransfer(req('arbiter_refund')))).toBe('no_dispute_record');
    expect(await r.vf.core.cosignTransfer(req('no_proof_by_deadline'))).toMatchObject({ verifierA: expect.stringMatching(/^[0-9a-f]{128}$/) });
  });
});
