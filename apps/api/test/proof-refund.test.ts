import { describe, it, expect } from 'vitest';
import { newEdKey, signDigestHex, signControl, localKeySigner, verifyAttestTx, attestMemo, presignedRefundMemoV3 } from '@qhands/chain';
import { generateHybridKeys, generateHistoryKeys, type HybridKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, AgentSide, WorkerSide, DevVerifier } from '../src/index.js';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from './fake-chain.js';
import { FakePolicy } from './fake-policy.js';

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

describe('proof page of a refunded task (custody v3 no-show refund)', () => {
  it('policy.memo is the QHR3 refund memo, the decision is attest_refund, and no release memo is served', async () => {
    const r = new PRig({ custodyV3: true }); const id = await r.toFunded({ hours: 1 });
    r.offsetMs = 26 * 3600_000; expect(await r.hands.sweepTimeouts()).toEqual([{ taskId: id, rule: 'refund_no_show_v3_executed' }]);
    const p: any = await r.agent.proofPage(id);
    expect(p.status).toBe('refunded');
    expect(p.policy.decision).toBe('attest_refund');
    expect(p.policy.memo).toBe(presignedRefundMemoV3(id));
    expect(p.policy.memo.startsWith('QHR3:')).toBe(true);
    expect(p.policy.memoKind).toBe('refund');
    expect(p.policy.decidedBy).toBe(r.policy.verifier);
    expect(p.txs.refund.hash).toMatch(/^[0-9a-f]{64}$/); expect(p.txs.release).toBeNull();
    expect(p.chain.refundSignerSet.senderKeyIndexes).toEqual([0, 1, 2, 3]);
    // the memo on chain is the one served
    expect(((await r.chain.readTransfer(p.txs.refund.hash)).transfers[0] as any).memo).toBe(p.policy.memo);
    const v: any = await r.agent.status(id); expect(v.policy.decision).toBe('attest_refund');
  });
  it('a released task keeps the release memo (attest tx hash) and attest_release', async () => {
    const r = new PRig({ custodyV3: true }); const id = await r.toSubmitted(); await r.release(id);
    const p: any = await r.agent.proofPage(id);
    expect(p.policy.decision).toBe('attest_release'); expect(p.policy.memoKind).toBe('release');
    expect(p.policy.memo).toBe(attestMemo(p.policy.txs.attest));
  });
  it('without live chain reads the verifier account is not read (and nothing breaks)', async () => {
    const r = new PRig({ custodyV3: true }); const id = await r.toFunded({ hours: 1 });
    r.offsetMs = 26 * 3600_000; await r.hands.sweepTimeouts();
    const p: any = await r.agent.proofPage(id, false);
    expect(p.policy.memo).toBe(presignedRefundMemoV3(id)); expect(p.policy.decidedBy).toBeNull();
  });
});
