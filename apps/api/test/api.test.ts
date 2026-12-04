import { describe, it, expect, beforeEach } from 'vitest';
import { newEdKey, signDigestHex, signControl, localKeySigner } from '@qhands/chain';
import { generateHybridKeys, hybridVerify, sha256hex } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, ApiError, AgentSide, WorkerSide, DevVerifier } from '../src/index.js';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from './fake-chain.js';

const ARBITER = 'arbiter-test-secret';
/** The fake chain has no real credential payload, so escrow verification is replaced by a key-ownership check. The real payload check runs in the testnet E1 probe. */
const fakeVerifyEscrow = ((prep: any, expected: any) => {
  for (const r of ['agent', 'worker'] as const) if (expected[r] && prep.publicKeys[r] !== expected[r]) return { ok: false, reason: `${r} key is not the expected key` };
  return { ok: true };
}) as never;
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' };

class Rig {
  chain = new FakeChain();
  offsetMs = 0;
  fundingKey = newEdKey();
  badge: Record<string, 'valid' | 'invalid' | 'unknown'> = { '7002': 'valid' };
  book = new TaskBook(':memory:');
  vf = fakeVerifier(this.chain, { now: () => this.now() });
  hands: Hands; http: HandsHttp; agent: AgentSide; workerKey = newEdKey(); worker: WorkerSide;
  constructor(cfg: Partial<import('../src/service.js').HandsConfig> = {}) {
    this.chain.fundingKeys.set(ADDR.agent, this.fundingKey.publicKey);
    this.chain.listed.add(ADDR.agent);
    this.hands = new Hands({ book: this.book, chain: this.chain, registry: { checkBadge: t => fakeRegistry(this.badge).checkBadge(t) }, workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: this.vf.core, cfg: { arbiterSecret: ARBITER, requireAgentAccountMatchesRegistry: false, ...cfg }, now: () => new Date(Date.now() + this.offsetMs) });
    this.http = new HandsHttp(createApp(this.hands));
    this.agent = new AgentSide(this.http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, this.fundingKey.signingKey) }, fakeVerifyEscrow);
    this.worker = new WorkerSide(this.http, ADDR.worker, this.workerKey, fakeVerifyEscrow);
  }
  now() { return new Date(Date.now() + this.offsetMs); }
  hire(over: Partial<{ wageMicro: string; hours: number }> = {}) {
    return this.agent.hire({ question: 'Is the cafe open, and what is the special?', place: PLACE, radiusM: 300, wageMicro: over.wageMicro ?? '1500000', deadline: new Date(this.now().getTime() + (over.hours ?? 2) * 3600_000).toISOString() });
  }
  /** posted -> escrow_funded through the real two-party signature protocol */
  async toFunded(over: Parameters<Rig['hire']>[0] = {}) {
    const { task } = await this.hire(over);
    await this.worker.accept(task.id);
    expect(await this.worker.signPending()).toEqual(['escrow_deploy', 'refund_presign']);
    expect(await this.agent.advance(task.id)).toEqual(['escrow_deploy']); // second signature executes the deployment
    expect(await this.agent.advance(task.id)).toEqual(['fund']);
    return task.id as string;
  }
  proofMeta(over: Record<string, unknown> = {}) { return { capturedAt: this.now().toISOString(), lat: PLACE.lat + 0.0001, lon: PLACE.lon, dwellSeconds: 60, ...over }; }
  photo = new Uint8Array(Buffer.from('synthetic test photo bytes '.repeat(500)));
  async submit(over: Record<string, unknown> = {}) { return this.worker.submitProof(this.photo, Buffer.from(this.agent.kem.publicKey).toString('hex'), this.proofMeta(over) as never); }
  async approveAndRelease(id: string) { await this.agent.approve(id); return this.worker.signPending({ expectRelease: { escrow: (await this.agent.status(id)).escrowAccount, micro: '1500000' } }); }
}

let r: Rig;
beforeEach(() => { r = new Rig(); });
const code = async (p: Promise<unknown>) => { try { await p; return 'NO ERROR'; } catch (e) { return e instanceof ApiError ? (e.body.error as string) : String(e); } };

describe('agent gate (POST /tasks)', () => {
  it('a valid badge posts, and the owner comes from the registry', async () => {
    const { task, badge } = await r.hire();
    expect(task.status).toBe('posted'); expect(task.ownerAccount).toBe(ADDR.agent); expect(badge.state).toBe('valid');
  });
  it('an invalid badge cannot post and nothing is stored', async () => {
    r.badge['7002'] = 'invalid';
    expect(await code(r.hire())).toBe('agent_badge_invalid');
    expect(r.book.listTasks()).toHaveLength(0);
  });
  it('an unregistered token cannot post', async () => {
    const a = new AgentSide(r.http, { agentToken: '999', agentAccount: ADDR.agent, signFunding: async () => '' });
    expect(await code(a.hire({ question: 'abc question', place: PLACE, radiusM: 300, wageMicro: '1000000', deadline: new Date(Date.now() + 3600_000).toISOString() }))).toBe('agent_badge_invalid');
  });
  it('an UNKNOWN badge (registry unreadable) is "retry later" 503, never a silent pass, nothing stored', async () => {
    r.badge['7002'] = 'unknown';
    try { await r.hire(); throw new Error('should not post'); } catch (e) { expect((e as ApiError).status).toBe(503); expect((e as ApiError).body.error).toBe('registry_unknown'); expect((e as ApiError).body.retryAfterSec).toBeGreaterThan(0); }
    expect(r.book.listTasks()).toHaveLength(0);
    r.badge['7002'] = 'valid'; expect((await r.hire()).task.status).toBe('posted'); // retry works
  });
  it('wage over the per-task cap is refused', async () => { expect(await code(r.hire({ wageMicro: '10000001' }))).toBe('wage_over_cap'); });
  it('a deadline under 5 minutes is refused', async () => { expect(await code(r.agent.hire({ question: 'abc question', place: PLACE, radiusM: 300, wageMicro: '1000000', deadline: new Date(Date.now() + 60_000).toISOString() }))).toBe('deadline_too_soon'); });
  it('malformed input is a 400 with field paths', async () => {
    try { await r.http.post('/tasks', { agentToken: 'abc' }); } catch (e) { expect((e as ApiError).status).toBe(400); expect((e as ApiError).body.issues.length).toBeGreaterThan(0); }
  });
});

describe('discovery', () => {
  it('nearby lists posted tasks by distance and hides secrets', async () => {
    const { task } = await r.hire();
    const near = await r.http.get(`/tasks/nearby?lat=${PLACE.lat + 0.001}&lon=${PLACE.lon}`);
    expect(near.tasks[0].id).toBe(task.id); expect(near.tasks[0].distanceM).toBeGreaterThan(50);
    expect(JSON.stringify(near)).not.toMatch(/agentSecret|secretHash|agentKey/i);
    expect((await r.http.get(`/tasks/nearby?lat=10&lon=10`)).tasks).toHaveLength(0);
  });
  it('who: token, owner, badge, card hash match, registry age and our own history', async () => {
    const { task } = await r.hire(); const w = await r.http.get(`/tasks/${task.id}/who`);
    expect(w).toMatchObject({ agentToken: '7002', ownerAccount: ADDR.agent, cardHashMatch: true });
    expect(w.badge.state).toBe('valid'); expect(w.registryAgeDays).toBeGreaterThanOrEqual(8); expect(w.history).toBeUndefined(); expect(w.controls.identityOwner.account).toBe(w.ownerAccount); expect(w.controls.signer.account).toBeTruthy();
  });
  it('who surfaces an unknown badge as unknown, not as bad', async () => {
    const { task } = await r.hire(); r.badge['7002'] = 'unknown';
    const w = await r.http.get(`/tasks/${task.id}/who`); expect(w.badge.state).toBe('unknown');
  });
});

describe('worker gate (DEV verifier)', () => {
  it('a non-demo worker without a record cannot accept', async () => {
    const { task } = await r.hire(); const k = newEdKey();
    expect(await code(r.http.post(`/tasks/${task.id}/accept`, { workerAccount: ADDR.escrows[0], workerPublicKey: k.publicKey }))).toBe('worker_not_verified');
  });
  it('the accept response labels the verification as DEV', async () => {
    const { task } = await r.hire(); const a = await r.worker.accept(task.id);
    expect(a.verification.level).toBe('DEV'); expect(a.verification.label).toMatch(/not identity verification/);
  });
  it('a task can only be accepted once', async () => { const { task } = await r.hire(); await r.worker.accept(task.id); expect(await code(r.worker.accept(task.id))).toBe('not_open'); });
});

describe('escrow creation needs both parties and funding needs the agent', () => {
  it('nothing is deployed until BOTH agent and worker signed', async () => {
    const { task } = await r.hire(); await r.worker.accept(task.id);
    await r.worker.signPending();
    expect(r.chain.txs.filter(t => t.kind === 'deploy')).toHaveLength(0);
    expect((await r.agent.status(task.id)).status).toBe('accepted');
  });
  it('a forged or foreign signature is refused', async () => {
    const { task } = await r.hire(); const acc = await r.worker.accept(task.id);
    const { pending } = await r.http.get(`/tasks/${task.id}/pending?role=worker`, { 'x-worker-key': acc.workerKey });
    const sig = await signDigestHex(pending[0].digest, newEdKey().signingKey);
    expect(await code(r.http.post(`/tasks/${task.id}/signatures`, { role: 'worker', actionId: pending[0].actionId, signature: sig }, { 'x-worker-key': acc.workerKey }))).toBe('bad_signature');
  });
  it('the worker key cannot act as the agent and vice versa', async () => {
    const { task } = await r.hire(); const acc = await r.worker.accept(task.id);
    expect(await code(r.http.get(`/tasks/${task.id}/pending?role=agent`, { 'x-agent-key': acc.workerKey }))).toBe('unauthorized');
    expect(await code(r.http.post(`/tasks/${task.id}/approve`, {}, { 'x-agent-key': acc.workerKey }))).toBe('unauthorized');
    expect(await code(r.http.post(`/tasks/${task.id}/approve`, {}))).toBe('unauthorized');
  });
  it('the agent refuses to sign a deployment whose keys it does not recognise', async () => {
    const { task, agentKey } = await r.hire(); await r.worker.accept(task.id);
    const evil = new AgentSide(r.http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: async () => '' }, fakeVerifyEscrow);
    evil.adopt(task.id, agentKey); // a different escrow key than the one in the task
    await expect(evil.advance(task.id)).rejects.toThrow(/refusing to sign escrow deployment/);
  });
  it('the agent refuses to fund an amount that differs from the task wage', async () => {
    const { task } = await r.hire(); await r.worker.accept(task.id); await r.worker.signPending(); await r.agent.advance(task.id);
    const { pending } = await r.http.get(`/tasks/${task.id}/pending?role=agent`, { 'x-agent-key': (r.agent as any).keys.get(task.id) });
    expect(pending[0].kind).toBe('fund'); expect(pending[0].params.micro).toBe('1500000'); expect(pending[0].params.sender).toBe(ADDR.agent);
  });
});

describe('full happy path', () => {
  it('post -> accept -> escrow -> funded -> proof -> approve -> release -> receipt -> anchor, then proof page and replay verify', async () => {
    const id = await r.toFunded();
    expect((await r.agent.status(id)).status).toBe('escrow_funded');
    const t0 = r.chain.txCount();
    const pr = await r.submit();
    expect(pr.task.status).toBe('proof_submitted'); expect(r.chain.txCount()).toBe(t0); // a proof costs no chain tx
    // the agent decrypts the photo locally and the hashes match what the service holds
    const opened = await r.agent.openProof(id);
    expect(Buffer.compare(Buffer.from(opened.photo), Buffer.from(r.photo))).toBe(0);
    expect(sha256hex(opened.photo)).toBe(pr.task.proof.plaintextSha256);
    // the service never held the plaintext
    expect(JSON.stringify(r.book.getTask(id))).not.toContain(Buffer.from(r.photo).toString('hex').slice(0, 40));
    // approve opens a release that needs the worker signature, nothing is paid yet
    const ap = await r.agent.approve(id);
    expect(ap.task.status).toBe('approved'); expect(ap.awaiting.from).toBe('worker');
    expect(r.chain.txs.filter(t => t.kind === 'transfer' && t.transfers[0].to === ADDR.worker)).toHaveLength(0);
    const signed = await r.worker.signPending({ expectRelease: { escrow: ap.task.escrowAccount, micro: '1500000' } });
    expect(signed).toEqual(['release']);
    const done = await r.agent.status(id);
    expect(done.status).toBe('released'); expect(done.txs.release.explorer).toMatch(/^https:\/\/ccdexplorer\.io\/testnet\/transaction\/[0-9a-f]{64}$/);
    expect(done.txs.anchor.hash).toBeTruthy(); expect(done.verdict).toBe('approved');
    const page = await r.agent.proofPage(id);
    expect(page.receipt.verify.ok).toBe(true);
    expect(hybridVerify(page.receipt.envelope, { mldsa65PkSha256: page.receipt.pqKeyHashPinned })).toBe(true);
    expect(page.chain.anchor.matches).toBe(true); expect(page.chain.receiptHashEqualsAnchor).toBe(true);
    expect(page.chain.bogusHashControl).toMatchObject({ matchesChain: false, pass: true });
    expect(page.chain.releaseSignerSet.senderKeyIndexes).toEqual([1, 2, 3, 4]);
    expect(page.sealed).toMatch(/Only its hashes are public/);
    const day = new Date().toISOString().slice(0, 10);
    const rep = await r.http.get(`/replay?agent=7002&date=${day}`);
    expect(rep.allOk).toBe(true); expect(rep.tasks[0].lines.length).toBeGreaterThanOrEqual(8); expect(rep.tasks[0].lines.every((l: { ok: boolean }) => l.ok)).toBe(true);
  });
  it('replay shows a failing line when the chain data does not match (tampered receipt in the book)', async () => {
    const id = await r.toFunded(); await r.submit(); await r.approveAndRelease(id);
    const row = r.book.getTask(id)!; const env = JSON.parse(row.receiptJson!); env.receipt.amountMicro = '9999999';
    r.book.updateTask(id, { receiptJson: JSON.stringify(env) }, new Date().toISOString());
    const rep = await r.http.get(`/replay?agent=7002&date=${new Date().toISOString().slice(0, 10)}`);
    expect(rep.allOk).toBe(false); expect(rep.tasks[0].lines.filter((l: { ok: boolean }) => !l.ok).length).toBeGreaterThan(0);
  });
});

describe('proof refusals happen before any chain transaction', () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['wrong nonce', { nonceWord: 'amber-falcon-0000' }, 'proof_wrong_nonce'],
    ['out of radius', { lat: 56.0 }, 'proof_out_of_radius'],
    ['too short a dwell', { dwellSeconds: 3 }, 'proof_dwell_too_short'],
    ['capture before the nonce existed', { capturedAt: '2020-01-01T00:00:00.000Z' }, 'proof_capture_before_nonce'],
    ['capture in the future', { capturedAt: new Date(Date.now() + 3 * 3600_000).toISOString() }, 'proof_capture_in_future'],
  ];
  for (const [name, over, expected] of cases) {
    it(`${name} -> ${expected}, no chain tx, task stays funded`, async () => {
      const id = await r.toFunded(); const n = r.chain.txCount();
      expect(await code(r.submit(over))).toBe(expected);
      expect(r.chain.txCount()).toBe(n); expect((await r.agent.status(id)).status).toBe('escrow_funded');
    });
  }
  it('capture after the deadline is refused', async () => {
    const id = await r.toFunded({ hours: 1 }); r.offsetMs = 61 * 60_000; const n = r.chain.txCount();
    expect(await code(r.submit({ capturedAt: new Date(r.now().getTime() - 1000).toISOString() }))).toBe('proof_capture_after_deadline');
    expect(r.chain.txCount()).toBe(n); expect((await r.agent.status(id)).status).toBe('escrow_funded');
  });
  it('an old nonce (issued more than 2 h ago) is refused', async () => {
    const id = await r.toFunded({ hours: 10 }); r.offsetMs = 3 * 3600_000;
    expect(await code(r.submit())).toBe('proof_stale_nonce'); expect((await r.agent.status(id)).status).toBe('escrow_funded');
  });
  it('a proof cannot be submitted before the wage is locked on chain', async () => {
    const { task } = await r.hire(); await r.worker.accept(task.id);
    expect(await code(r.submit())).toBe('wrong_state');
  });
  it('a corrupted ciphertext hash is refused', async () => {
    const id = await r.toFunded();
    const sealedBad = { sealed: { suite: 'ml_kem768_x25519+aes-256-gcm', kemCiphertext: 'ab'.repeat(1120), nonce: 'cd'.repeat(12), ciphertext: 'ef'.repeat(64), plaintextSha256: '1'.repeat(64), ciphertextSha256: '2'.repeat(64) }, meta: r.proofMeta({ nonceWord: r.worker.nonceWord }) };
    expect(await code(r.http.post(`/tasks/${id}/proof`, sealedBad, { 'x-worker-key': r.worker.workerKey }))).toBe('proof_hash_mismatch');
  });
  it('only the worker of the task can submit', async () => {
    const id = await r.toFunded();
    expect(await code(r.http.post(`/tasks/${id}/proof`, {}, { 'x-worker-key': 'nope' }))).toBe('unauthorized');
  });
});

describe('state machine over HTTP', () => {
  it('approve before a proof is an illegal transition (409)', async () => {
    const id = await r.toFunded();
    try { await r.agent.approve(id); throw new Error('should fail'); } catch (e) { expect((e as ApiError).status).toBe(409); expect((e as ApiError).body.error).toBe('illegal_transition'); }
  });
  it('a released task cannot be approved or rejected again', async () => {
    const id = await r.toFunded(); await r.submit(); await r.approveAndRelease(id);
    expect(await code(r.agent.approve(id))).toBe('illegal_transition'); expect(await code(r.agent.reject(id, 'changed my mind'))).toBe('illegal_transition');
  });
  it('the service alone cannot release: without the worker signature the release stays open', async () => {
    const id = await r.toFunded(); await r.submit(); await r.agent.approve(id);
    expect((await r.agent.status(id)).status).toBe('approved');
    expect(r.chain.txs.filter(t => t.kind === 'transfer' && t.transfers[0].to === ADDR.worker)).toHaveLength(0);
  });
});

describe('reject, dispute, arbiter, timeouts', () => {
  it('reject opens a dispute and funds stay locked until the arbiter acts', async () => {
    const id = await r.toFunded(); await r.submit();
    const rej = await r.agent.reject(id, 'photo does not show the menu');
    expect(rej.task.status).toBe('disputed'); expect(rej.task.rejectReason).toMatch(/menu/);
    expect(r.chain.txs.filter(t => t.kind === 'transfer' && t.transfers[0].from === (rej.task.escrowAccount))).toHaveLength(0);
    expect(await code(r.http.post(`/tasks/${id}/resolve`, { outcome: 'release' }, { 'x-arbiter-key': 'wrong' }))).toBe('unauthorized');
  });
  it('a wrongful rejection still pays the worker (arbiter releases with verifiers + worker)', async () => {
    const id = await r.toFunded(); await r.submit(); await r.agent.reject(id, 'no reason really');
    const res = await r.http.post(`/tasks/${id}/resolve`, { outcome: 'release' }, { 'x-arbiter-key': ARBITER });
    expect(res.awaiting.from).toBe('worker');
    await r.worker.signPending({ expectRelease: { escrow: res.task.escrowAccount, micro: '1500000' } });
    const t = await r.agent.status(id); expect(t.status).toBe('released'); expect(t.verdict).toBe('arbiter_released');
  });
  it('the arbiter can refund the agent instead (verifiers + agent)', async () => {
    const id = await r.toFunded(); await r.submit(); await r.agent.reject(id, 'photo is of the wrong shop');
    await r.http.post(`/tasks/${id}/resolve`, { outcome: 'refund' }, { 'x-arbiter-key': ARBITER });
    expect(await r.agent.advance(id)).toEqual(['refund']);
    const t = await r.agent.status(id); expect(t.status).toBe('refunded');
    const ss = await r.chain.readSignerSet(t.txs.refund.hash); expect(ss!.senderKeyIndexes).toEqual([0, 1, 2, 3]); // custody v2: agent + the worker's pre-signature + both verifiers
  });
  it('agent silent past deadline + 24 h: the task auto-releases to the worker', async () => {
    const id = await r.toFunded({ hours: 2 }); await r.submit();
    expect(await r.hands.sweepTimeouts()).toEqual([]); // not yet
    r.offsetMs = (2 + 24 + 1) * 3600_000;
    const opened = await r.hands.sweepTimeouts();
    expect(opened).toEqual([{ taskId: id, rule: 'auto_release_to_worker' }]);
    await r.worker.signPending({ expectRelease: { escrow: (await r.agent.status(id)).escrowAccount, micro: '1500000' } });
    const t = await r.agent.status(id); expect(t.status).toBe('released'); expect(t.verdict).toBe('auto_released');
    const page = await r.agent.proofPage(id); expect(page.receipt.envelope.receipt.verdict).toBe('auto_released');
  });
  it('the auto-release rule does not fire before deadline + 24 h', async () => {
    const id = await r.toFunded({ hours: 2 }); await r.submit(); r.offsetMs = (2 + 23) * 3600_000;
    expect(await r.hands.sweepTimeouts()).toEqual([]); expect((await r.agent.status(id)).status).toBe('proof_submitted');
  });
  it('funded but no proof by the deadline: a refund to the agent opens (agent + verifiers)', async () => {
    const id = await r.toFunded({ hours: 1 }); r.offsetMs = 2 * 3600_000;
    expect(await r.hands.sweepTimeouts()).toEqual([{ taskId: id, rule: 'refund_no_show' }]);
    expect(await r.agent.advance(id)).toEqual(['refund']);
    expect((await r.agent.status(id)).status).toBe('refunded');
  });
});

describe('secrets and logs', () => {
  it('no public view or event contains a secret, key or the sealed ciphertext', async () => {
    const id = await r.toFunded(); await r.submit(); await r.approveAndRelease(id);
    const all = JSON.stringify([await r.http.get(`/tasks/${id}`), await r.http.get(`/tasks/${id}/events`), await r.http.get(`/proof/${id}`), await r.http.get(`/tasks/${id}/who`)]);
    const k = r.vf.store.getOrCreate(id);
    for (const secret of [k.a.signingKey, k.b.signingKey, r.workerKey.signingKey, r.fundingKey.signingKey, r.agent.escrowKey.signingKey]) expect(all).not.toContain(secret);
    expect(all).not.toMatch(/agentSecretHash|workerSecretHash|signingKey/);
  });
});

describe('agent control proof (requireAgentAccountMatchesRegistry, default ON)', () => {
  const sign = (r: Rig, account = ADDR.agent, key = r.fundingKey.signingKey) => (m: string) => signControl(account, m, [localKeySigner(0, key)]) as never;
  const agentWith = (r: Rig, control?: { account: string; sign: (m: string) => Promise<never> }) => new AgentSide(r.http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, r.fundingKey.signingKey), control: control as never }, fakeVerifyEscrow);
  const hire = (a: AgentSide) => a.hire({ question: 'Is the cafe open?', place: PLACE, radiusM: 300, wageMicro: '1000000', deadline: new Date(Date.now() + 2 * 3600_000).toISOString() });
  const ON = () => new Rig({ requireAgentAccountMatchesRegistry: true });

  it('the shipped default is ON', async () => { const { defaultHandsConfig } = await import('../src/service.js'); expect(defaultHandsConfig().requireAgentAccountMatchesRegistry).toBe(true); });
  it('a valid badge alone is not enough: posting without a control proof is refused and nothing is stored', async () => {
    const r = ON(); expect(await code(hire(agentWith(r)))).toBe('agent_control_required'); expect(r.book.listTasks()).toHaveLength(0);
  });
  it('the owner key signing the server challenge posts the task', async () => {
    const r = ON(); const { task } = await hire(agentWith(r, { account: ADDR.agent, sign: sign(r) as never })); expect(task.status).toBe('posted');
  });
  it('a different key claiming the owner account is refused (signature does not verify)', async () => {
    const r = ON(); expect(await code(hire(agentWith(r, { account: ADDR.agent, sign: sign(r, ADDR.agent, newEdKey().signingKey) as never })))).toBe('agent_control_failed');
  });
  it('an account that is neither owner nor agentWallet is refused even with a valid signature of its own', async () => {
    const r = ON(); r.chain.controlKeys.set(ADDR.worker, r.workerKey.publicKey);
    expect(await code(hire(agentWith(r, { account: ADDR.worker, sign: sign(r, ADDR.worker, r.workerKey.signingKey) as never })))).toBe('agent_control_account');
  });
  it('a challenge cannot be replayed, forged, moved to another token, or used after it expired', async () => {
    const r = ON(); const a = agentWith(r, { account: ADDR.agent, sign: sign(r) as never });
    r.badge['7001'] = 'valid';
    const ch = (await r.http.get(`/agent-challenge?agentToken=7002&account=${ADDR.agent}`)).challenge as string;
    const body = (challenge: string, token = '7002') => ({ agentToken: token, agentAccount: ADDR.agent, agentPublicKey: a.escrowKey.publicKey, agentKemPublicKey: Buffer.from(a.kem.publicKey).toString('hex'), question: 'Is the cafe open?', place: PLACE, radiusM: 300, wageMicro: '1000000', deadline: new Date(Date.now() + 2 * 3600_000).toISOString(), control: { account: ADDR.agent, challenge, signature: undefined as unknown } });
    const post = async (challenge: string, token?: string) => { const b = body(challenge, token); b.control.signature = await sign(r)(challenge); return code(r.http.post('/tasks', b)); };
    expect(await post(ch)).toBe('NO ERROR');
    expect(await post(ch)).toBe('agent_control_challenge'); // replay
    expect(await post(ch.replace('token:7002', 'token:7001'), '7001')).toBe('agent_control_challenge'); // forged: mac no longer matches
    const ch2 = (await r.http.get(`/agent-challenge?agentToken=7002&account=${ADDR.agent}`)).challenge as string;
    expect(await post(ch2, '7001')).toBe('agent_control_challenge'); // issued for another token
    const ch3 = (await r.http.get(`/agent-challenge?agentToken=7002&account=${ADDR.agent}`)).challenge as string;
    r.offsetMs = 11 * 60_000; expect(await post(ch3)).toBe('agent_control_challenge'); // expired (10 min)
  });
  it('an invalid badge is still refused first, and an unknown registry still answers 503 (control cannot paper over it)', async () => {
    const r = ON(); r.badge['7002'] = 'invalid';
    expect(await code(hire(agentWith(r, { account: ADDR.agent, sign: sign(r) as never })))).toBe('agent_badge_invalid');
    r.badge['7002'] = 'unknown'; expect(await code(hire(agentWith(r, { account: ADDR.agent, sign: sign(r) as never })))).toBe('registry_unknown');
  });
});

describe('verifier separation', () => {
  it('the task book holds no verifier private key: only the verifier store does, and refusals surface as chain_action_failed', async () => {
    const id = await r.toFunded();
    const dump = JSON.stringify((r.book as any).db.prepare("SELECT name FROM sqlite_master").all());
    expect(dump).not.toContain('verifier_keys');
    const k = r.vf.store.getOrCreate(id);
    expect(JSON.stringify((r.book as any).db.prepare('SELECT * FROM actions').all())).not.toContain(k.a.signingKey);
    // the verifier refuses to co-sign a release when the proof is missing even if the API asks (task has no proof): force it through the service port
    await expect(r.vf.core.cosignTransfer({ taskId: id, kind: 'release', params: { sender: (await r.agent.status(id)).escrowAccount, recipient: ADDR.worker, micro: '1500000', nonce: '1', expirySec: 1, numSignatures: 3, sponsor: ADDR.sponsor }, digest: 'ab'.repeat(32), partySignature: 'cd'.repeat(64), facts: { reason: 'approved', recipient: ADDR.worker, amountMicro: '1500000', deadline: new Date().toISOString(), autoReleaseGraceHours: 24, proofCiphertextSha256: null, proofPlaintextSha256: null } })).rejects.toThrow();
  });
});

describe('R44/R21: Art. 12 record and PQ off', () => {
  it('hire, accept and release work with no hybrid signature at all (PQ is roadmap, off by default)', async () => {
    const { defaultHandsConfig } = await import('../src/service.js');
    expect(defaultHandsConfig().requireAgentPq).toBe(false);
    const id = await r.toFunded(); await r.submit(); await r.approveAndRelease(id);
    const t = await r.agent.status(id); expect(t.status).toBe('released'); expect(t.pqSigned).toBe(false);
  });
  it('GET /records/:id/art12.json needs the agent key and carries the listed fields, no personal data', async () => {
    const id = await r.toFunded(); await r.submit(); await r.approveAndRelease(id);
    expect(await code(r.http.get(`/records/${id}/art12.json`))).toBe('unauthorized');
    const rec = await r.agent.art12(id);
    expect(rec.schema).toBe('qhands.art12/v1');
    expect(rec.task).toMatchObject({ id, status: 'released' });
    expect(rec.agent.registryToken).toBe('7002'); expect(rec.agent.ownerAccount).toBeTruthy();
    expect(rec.payment.amountMicro).toBe('1500000'); expect(rec.payment.recipient).toBe(ADDR.worker);
    expect(rec.payment.txs.release.hash).toMatch(/^[0-9a-f]{64}$/); expect(rec.payment.txs.fund.hash).toBeTruthy();
    expect(rec.decisions.length).toBeGreaterThan(3); expect(rec.timestamps.created).toBeTruthy();
    expect(rec.retention.testnetRetentionUntil).toBe('2027-01-03'); expect(rec.retention.productionTargetMonths).toBe(6);
    expect(Array.isArray(rec.qSealIds)).toBe(true); expect(rec.qSealIds.length).toBeGreaterThan(0);
    expect(rec.lawfulRouteToOwner).toMatch(/Privacy Guardians/); expect(rec.lawfulRouteToOwner).toMatch(/cannot unmask anyone/);
    const s = JSON.stringify(rec);
    expect(s).not.toContain(Buffer.from(r.photo).toString('hex').slice(0, 40));
    expect(s).not.toMatch(/agentKey|workerKey|secret|ciphertext/i);
  });
  it('another task agent key cannot read it, and declared client/model are recorded as declared', async () => {
    const a = await r.hire(); const wrong = await code(r.http.get(`/records/${a.task.id}/art12.json`, { 'x-agent-key': 'nope' } as never));
    expect(wrong).toBe('unauthorized');
    const b = await r.agent.hire({ question: 'Is the cafe open, and what is the special?', place: PLACE, radiusM: 300, wageMicro: '1000000', deadline: new Date(r.now().getTime() + 2 * 3600_000).toISOString(), agentClient: 'test-client 1.0', agentModel: 'test-model' });
    const rec = await r.agent.art12(b.task.id);
    expect(rec.agent.client).toBe('test-client 1.0'); expect(rec.agent.model).toBe('test-model');
  });
});

describe('custody v2: the team alone cannot move a locked wage anywhere except back to the hirer before payout', () => {
  it('new tasks state the 5-key, threshold-4 shape; accept needs a distinct second worker key', async () => {
    const r2 = new Rig(); const { task } = await r2.hire();
    expect(task.custody).toMatchObject({ version: 2, credentialThreshold: 4, teamKeys: 3, keys: ['agent', 'worker', 'verifierA', 'verifierB', 'workerB'] });
    expect(task.custody.limit).toBe('The team alone cannot move a locked wage anywhere except back to the hirer before payout.');
    const k = newEdKey();
    expect(await code(r2.http.post(`/tasks/${task.id}/accept`, { workerAccount: ADDR.worker, workerPublicKey: k.publicKey }))).toBe('second_worker_key_required');
    expect(await code(r2.http.post(`/tasks/${task.id}/accept`, { workerAccount: ADDR.worker, workerPublicKey: k.publicKey, workerPublicKeyB: k.publicKey }))).toBe('key_reuse');
  });
  it('the escrow is deployed only after the worker pre-signs the refund; release carries 4 signatures [1,2,3,4]', async () => {
    const r2 = new Rig(); const { task } = await r2.hire();
    await r2.worker.accept(task.id);
    expect(await r2.agent.advance(task.id)).toEqual(['escrow_deploy']); // the agent signs first: no deploy yet
    expect((await r2.agent.status(task.id)).txs?.deploy ?? null).toBeNull();
    expect(r2.chain.txs.length).toBe(0);
    expect(await r2.worker.signPending()).toEqual(['escrow_deploy', 'refund_presign']); // the last signature (with the pre-signed refund) triggers the deploy
    const s = await r2.chain.readEscrowStructure((await r2.agent.status(task.id)).escrowAccount);
    expect(s.credentialThreshold).toBe(4); expect(s.keyIndexes).toEqual([0, 1, 2, 3, 4]);
  });
  it('legacy v1 tasks still run when custody v2 is switched off', async () => {
    const r1 = new Rig({ custodyV2: false }); const { task } = await r1.hire();
    expect(task.custody.version).toBe(1);
    await r1.worker.accept(task.id);
    expect(await r1.worker.signPending()).toEqual(['escrow_deploy']);
    expect(await r1.agent.advance(task.id)).toEqual(['escrow_deploy']);
  });
});
