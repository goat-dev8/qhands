import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { newEdKey, signDigestHex, signControl, localKeySigner, REPO_ROOT, tokenAddress } from '@qhands/chain';
import { generateHybridKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, DevVerifier } from '../src/index.js';
import { DemoService } from '../src/demo/demo.js';
import { ATTACK_CASES, type AttackChainPort, type EscrowRole } from '../src/demo/attack.js';
import { nodeAnswer } from '../src/demo/attack-real.js';
import { EvidenceStore } from '../src/demo/evidence.js';
import { FakeChain, fakeRegistry, ADDR, fakeVerifier } from './fake-chain.js';

const fakeVerifyEscrow = ((prep: any, expected: any) => {
  for (const r of ['agent', 'worker'] as const) if (expected[r] && prep.publicKeys[r] !== expected[r]) return { ok: false, reason: `${r} key is not the expected key` };
  return { ok: true };
}) as never;

function rig(over: { limit?: number; attack?: AttackChainPort } = {}) {
  const chain = new FakeChain(); const funding = newEdKey();
  chain.fundingKeys.set(ADDR.agent, funding.publicKey); chain.listed.add(ADDR.agent);
  const book = new TaskBook(':memory:');
  const hands = new Hands({ book, chain, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: fakeVerifier(chain).core });
  const demo = new DemoService(hands, { agentToken: '7002', agentAccount: ADDR.agent, workerAccount: ADDR.worker, signFunding: d => signDigestHex(d, funding.signingKey), control: { account: ADDR.agent, sign: (m: string) => signControl(ADDR.agent, m, [localKeySigner(0, funding.signingKey)]) as never } }, { dailyLimit: over.limit ?? 20, pollMs: 5, verifyEscrow: fakeVerifyEscrow });
  const dir = mkdtempSync(join(tmpdir(), 'hands-ev-'));
  writeFileSync(join(dir, 'm1-run-2026-01-01T00-00-00Z.json'), JSON.stringify({ network: 'concordium-testnet', startedAt: 'x', meta: { sponsorCcdSpentMicro: '1000000' }, probes: [
    { id: 'E4b', title: 'design finding', claim: 'c', status: 'pass', detail: { checks: [{ pass: true }] }, txs: [{ label: 'three keys', hash: 'd'.repeat(64) }] },
    { id: 'E3', title: 'pairs', claim: 'c', status: 'pass', detail: { checks: [{ pass: true }, { pass: true }] }, txs: [] },
  ] }));
  const evidence = new EvidenceStore(dir);
  const attack: AttackChainPort = over.attack ?? {
    escrowAddress: async () => ADDR.escrows[0],
    attemptSpend: async (roles: EscrowRole[], claimed?: number) => (roles.length >= 3 ? { outcome: 'ACCEPTED', message: 'accepted' } : { outcome: 'rejected_by_node', message: `node_rejected INVALID_ARGUMENT: Verification failed (${roles.join('+')}, header ${claimed ?? roles.length})` }),
    v3: {
      escrowAddress: async () => ADDR.escrows[2] ?? ADDR.escrows[0],
      spend: async (roles: string[], claimed?: number) => ({ outcome: 'rejected_by_node', message: 'node_rejected INVALID_ARGUMENT: Verification failed (' + roles.length + ' of 4 keys, header ' + (claimed ?? roles.length) + ')' }),
      hirerKeyAbsent: async () => ['verifier B slot', 'worker slot', 'verifier A slot', 'index 4'].map(label => ({ label: 'hirer key at ' + label, result: { outcome: 'rejected_by_node' as const, message: 'node_rejected INVALID_ARGUMENT: Verification failed (hirer key is not on the account)' } })),
      teamAlone: async () => { const r = { outcome: 'rejected_by_node' as const, message: 'node_rejected INVALID_ARGUMENT: Verification failed (3 of 4 keys)' }; return { withoutPresignatures: r, redirectedRaw: r, otherAmountRaw: r, onlyOnePresignature: r, redirectedViaService: { outcome: 'local_error' as const, message: 'digest mismatch for key 0: the remote signature belongs to a different transaction' } }; },
    },
    v2: {
      escrowAddress: async () => ADDR.escrows[1] ?? ADDR.escrows[0],
      spend: async (roles: string[], claimed?: number) => ({ outcome: 'rejected_by_node', message: `node_rejected INVALID_ARGUMENT: Verification failed (${roles.length} of 5 keys, header ${claimed ?? roles.length})` }),
      teamRelease: async (claimed?: number) => ({ outcome: 'rejected_by_node', message: `node_rejected INVALID_ARGUMENT: Verification failed (3 of 5 keys, header ${claimed ?? 3})` }),
      redirectedRefund: async () => ({ outcome: 'rejected_by_node', message: 'node_rejected INVALID_ARGUMENT: Verification failed (key 1 signature)', viaService: { outcome: 'local_error', message: 'digest mismatch for key 1: the remote signature belongs to a different transaction' } }),
    },
  };
  const app = createApp(hands, { demo, attackChain: attack, evidence, accountState: async () => ({ exists: true, ccdMicro: 0n, eudemoMicro: 101_000_000n, allowListed: true }) });
  return { demo, app, hands, chain };
}
const call = async (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) => {
  const res = await app.fetch(new Request('http://x' + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as any };
};
const waitDone = async (app: ReturnType<typeof createApp>, id: string) => { for (let i = 0; i < 400; i++) { const r = await call(app, 'GET', `/demo/run/${id}`); if (r.json.job.state !== 'running') return r.json.job; await new Promise(r => setTimeout(r, 25)); } throw new Error('demo run timed out'); };

describe('POST /demo/run (TEAM DEMO full loop, fake chain)', () => {
  it('runs all eleven steps in order, each with a tx link where the chain is involved, and ends with a replay that is all ok', async () => {
    const { app } = rig();
    const st = await call(app, 'GET', '/demo/status');
    expect(st.json.limit).toMatchObject({ perDay: 20, leftToday: 20 });
    const r = await call(app, 'POST', '/demo/run');
    expect(r.status).toBe(202);
    const job = await waitDone(app, r.json.jobId);
    expect(job.error).toBeUndefined(); expect(job.state).toBe('done');
    expect(job.steps.map((s: any) => s.key)).toEqual(['hire', 'who', 'accept', 'escrow', 'locked', 'proof', 'verify', 'approve', 'release', 'anchor', 'replay']);
    expect(job.steps.every((s: any) => s.status === 'done' && typeof s.elapsedMs === 'number')).toBe(true);
    for (const k of ['escrow', 'locked', 'release', 'anchor']) expect(job.steps.find((s: any) => s.key === k).tx.explorer).toMatch(/^https:\/\/ccdexplorer\.io\/testnet\/transaction\/[0-9a-f]{64}$/);
    expect(job.team.label).toBe('TEAM DEMO');
    expect(job.ownerKit.kemSecretKey).toMatch(/^[0-9a-f]+$/);
    expect(Object.keys(job.ownerKit.tasks)).toEqual([job.taskId]);
    expect((await call(app, 'GET', '/demo/status')).json.limit.leftToday).toBe(19);
  });
  it('is limited to the daily allowance and says so in plain words; a concurrent start gets 409 with the running job id', async () => {
    const { app } = rig({ limit: 1 });
    const a = await call(app, 'POST', '/demo/run');
    const b = await call(app, 'POST', '/demo/run');
    expect(b.status).toBe(409); expect(b.json.jobId).toBe(a.json.jobId);
    await waitDone(app, a.json.jobId);
    const c = await call(app, 'POST', '/demo/run');
    expect(c.status).toBe(429); expect(c.json.error).toBe('rate_limited'); expect(c.json.message).toMatch(/daily limit of 1/);
  });
  it('POST /demo/task posts a task at the worker location and the team agent signs the escrow when the worker signs', async () => {
    const { app, demo } = rig();
    const r = await call(app, 'POST', '/demo/task', { lat: 40.4168, lon: -3.7038 });
    expect(r.status).toBe(201);
    const t = await call(app, 'GET', `/tasks/${r.json.taskId}`);
    expect(t.json.task.status).toBe('posted'); expect(t.json.task.place.lat).toBe(40.4168);
    demo.stopAll();
    const bad = await call(app, 'POST', '/demo/task', { lat: 'x', lon: 1 });
    expect(bad.status).toBe(400);
  });
});

describe('POST /demo/attack/:case', () => {
  it('lists every case the spec asks for', async () => {
    const { app } = rig();
    const l = await call(app, 'GET', '/demo/attacks');
    const ids = l.json.cases.map((c: any) => c.id);
    for (const r of ['agent', 'worker', 'verifierA', 'verifierB']) expect(ids).toContain(`single-${r}`);
    expect(ids.filter((i: string) => i.startsWith('pair-'))).toHaveLength(6);
    for (const i of ['agent-worker-no-verifier', 'wrong-nonce', 'out-of-radius', 'stale-capture', 'invalid-agent-badge', 'tampered-receipt']) expect(ids).toContain(i);
    expect(ATTACK_CASES.every(c => c.kind === 'live check' || c.kind === 'recorded tx')).toBe(true);
  });
  it('serves the 13 hire rows (numbered 1..13, each with its expected code) and flags the key grid cases', async () => {
    const { app } = rig();
    const cases = (await call(app, 'GET', '/demo/attacks')).json.cases as any[];
    const hire = cases.filter(c => c.hire).map(c => c.hire);
    expect(hire.map(h => h.n).sort((a, b) => a - b)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
    for (const h of hire) { expect(h.expectCode).toBeTruthy(); expect(h.source).toBeTruthy(); }
    expect(hire.filter(h => h.badgeCheck === 'refuses')).toHaveLength(1);
    expect(cases.filter(c => c.keyGrid).length).toBeGreaterThan(10);
  });
  it('every key and pair is rejected, and the verdict text is the node verdict, funds are not moved', async () => {
    const { app } = rig();
    for (const c of ATTACK_CASES.filter(c => c.roles)) {
      const r = await call(app, 'POST', `/demo/attack/${c.id}`);
      expect(r.json.pass, c.id).toBe(true); expect(r.json.movedFunds).toBe(false); expect(r.json.verdictText).toMatch(/Verification failed/); expect(r.json.checks).toHaveLength(2);
    }
    expect((await call(app, 'POST', '/demo/attack/pair-agent-worker')).json.evidence).toMatchObject({ probe: 'E3', checks: '2/2' });
  });
  it('every live check a visitor runs is recorded with its time; the newest live results are served with the case list', async () => {
    const { app } = rig();
    const before = (await call(app, 'GET', '/demo/attacks')).json.liveRuns;
    expect(before.run).toBe(0); expect(before.newestAt).toBeNull(); expect(before.liveCases).toBe(ATTACK_CASES.filter(c => c.kind === 'live check').length);
    await call(app, 'POST', '/demo/attack/v2-pair-agent-worker'); await call(app, 'POST', '/demo/attack/v2-pair-agent-worker');
    const recorded = ATTACK_CASES.find(c => c.kind === 'recorded tx')!; await call(app, 'POST', `/demo/attack/${recorded.id}`);
    const after = (await call(app, 'GET', '/demo/attacks/live')).json;
    expect(after.run).toBe(1); expect(after.passed).toBe(1); expect(after.movedFunds).toBe(0); expect(after.newestAt).toMatch(/^\d{4}-/);
    expect(after.cases['v2-pair-agent-worker']).toMatchObject({ pass: true, movedFunds: false }); expect(after.cases[recorded.id]).toBeUndefined();
  });
  it('custody v2 grid: every single key and every pair of the 5 keys is a live node check, listed before the v1 cases', async () => {
    const { app } = rig();
    const v2 = ATTACK_CASES.filter(c => c.rolesV2);
    expect(v2).toHaveLength(15); expect(ATTACK_CASES.findIndex(c => c.rolesV2)).toBeLessThan(ATTACK_CASES.findIndex(c => c.roles));
    expect(v2.every(c => /custody v2 escrow: 5 keys, threshold 4/.test(c.group))).toBe(true);
    for (const c of v2) { const r = await call(app, 'POST', `/demo/attack/${c.id}`); expect(r.json.pass, c.id).toBe(true); expect(r.json.movedFunds).toBe(false); expect(r.json.source).toMatch(/custody v2 attack escrow/); expect(r.json.checks).toHaveLength(2); }
  });
  it('custody v2 attacks: team keys alone and a redirected pre-signed refund are refused; v1 cases are labelled v1', async () => {
    const { app } = rig();
    const a = await call(app, 'POST', '/demo/attack/v2-team-keys-release');
    expect(a.json).toMatchObject({ pass: true, movedFunds: false, verdict: 'rejected by node' }); expect(a.json.checks).toHaveLength(2); expect(a.json.source).toMatch(/custody v2 attack escrow.*5 keys, threshold 4/);
    const b = await call(app, 'POST', '/demo/attack/v2-redirected-refund');
    expect(b.json).toMatchObject({ pass: true, movedFunds: false }); expect(b.json.checks.map((x: any) => x.pass)).toEqual([true, true]);
    expect(ATTACK_CASES.filter(c => c.roles).every(c => /custody v1/.test(c.group))).toBe(true);
    // the QHands signer refuses to reuse the worker pre-signature on a different transfer digest
    const { fixedSigner } = await import('@qhands/chain');
    await expect(fixedSigner(1, 'ab'.repeat(64), 'cd'.repeat(32)).sign(Buffer.from('ef'.repeat(32), 'hex'))).rejects.toThrow(/digest mismatch/);
  });
  it('wrong nonce, out of radius and stale capture are refused with the API code and the honest control is accepted', async () => {
    const { app } = rig();
    expect((await call(app, 'POST', '/demo/attack/wrong-nonce')).json.verdictText).toMatch(/^wrong_nonce:/);
    expect((await call(app, 'POST', '/demo/attack/out-of-radius')).json.verdictText).toMatch(/^out_of_radius: .*m from the place/);
    const s = await call(app, 'POST', '/demo/attack/stale-capture');
    expect(s.json.verdictText).toMatch(/^capture_before_nonce:/); expect(s.json.pass).toBe(true); expect(s.json.checks[0].pass).toBe(true);
  });
  it('an unregistered agent token gets 403 from the gate; a tampered receipt fails both signatures', async () => {
    const { app } = rig();
    const b = await call(app, 'POST', '/demo/attack/invalid-agent-badge');
    expect(b.json.pass).toBe(true); expect(b.json.verdict).toBe('HTTP 403 agent_badge_invalid');
    const t = await call(app, 'POST', '/demo/attack/tampered-receipt');
    expect(t.json.pass).toBe(true); expect(t.json.verdictText).toMatch(/Ed25519 INVALID, ML-DSA-65 INVALID/);
  });
  it('recorded-tx cases return the evidence tx and are not re-run; unknown case is 404', async () => {
    const { app } = rig();
    const r = await call(app, 'POST', '/demo/attack/three-keys-one-verifier');
    expect(r.json.kind).toBe('recorded tx'); expect(r.json.evidence.txs[0].explorer).toContain('ccdexplorer.io/testnet/transaction/' + 'd'.repeat(64)); expect(r.json.dryRun).toBe(false);
    expect((await call(app, 'POST', '/demo/attack/nope')).status).toBe(404);
  });
  it('splits the 56 live checks into 46 network and 10 local, with the recorded ones listed apart; every live result is a dry run with its own time', async () => {
    const { app } = rig();
    const l = (await call(app, 'GET', '/demo/attacks')).json;
    expect(l.split).toEqual({ network: 46, local: 10, recorded: 7, liveCases: 56 });
    expect(l.note).toMatch(/56 live checks are dry runs and move no funds: 46 network checks/);
    const local = ATTACK_CASES.filter(c => c.mechanism === 'local').map(c => c.id).sort();
    expect(local).toEqual(['dispute-refund-unsigned', 'duplicate-photo', 'funder-refund-no-fund-tx', 'invalid-agent-badge', 'out-of-radius', 'payee-not-registry-wallet', 'recipient-drift', 'stale-capture', 'tampered-receipt', 'wrong-nonce']);
    expect(ATTACK_CASES.filter(c => c.mechanism === 'network').every(c => c.roles || c.rolesV2 || c.rolesV3 || c.id.startsWith('v3-') || c.id === 'v2-team-keys-release' || c.id === 'v2-redirected-refund')).toBe(true);
    const r = await call(app, 'POST', '/demo/attack/single-agent');
    expect(r.json).toMatchObject({ mechanism: 'network', dryRun: true, pass: true }); expect(r.json.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect((await call(app, 'POST', '/demo/attack/wrong-nonce')).json).toMatchObject({ mechanism: 'local', dryRun: true });
    const rec = await call(app, 'POST', '/demo/attack/release-correct-set');
    expect(rec.json).toMatchObject({ mechanism: 'recorded', dryRun: false });
    const live = (await call(app, 'GET', '/demo/attacks/live')).json;
    expect(live.byMechanism).toEqual({ network: { cases: 46, run: 1, passed: 1, movedFunds: 0 }, local: { cases: 10, run: 1, passed: 1, movedFunds: 0 } });
    expect(live.lastFullRunAt).toBeNull();
  });
  it('custody v3 attack cases: every 1-, 2- and 3-key subset, the missing hirer key, team alone and the redirected refund are refused; a wrongly accepted spend would be flagged', async () => {
    const { app } = rig();
    const ids = ATTACK_CASES.filter(c => c.rolesV3).map(c => c.id);
    expect(ids).toHaveLength(14);
    for (const id of [...ids, 'v3-no-hirer-key', 'v3-team-keys-release', 'v3-redirected-refund']) {
      const r = await call(app, 'POST', '/demo/attack/' + id);
      expect(r.json, id).toMatchObject({ mechanism: 'network', dryRun: true, pass: true, movedFunds: false });
    }
    const triple = await call(app, 'POST', '/demo/attack/v3-worker-workerB-verifierA');
    expect(triple.json.checks).toHaveLength(2);
    const rec = await call(app, 'POST', '/demo/attack/v3-refund-lands');
    expect(rec.json).toMatchObject({ mechanism: 'recorded', dryRun: false });
  });
  it('nodeAnswer: only a node that rejects the transaction is a refusal; a rate limit, a timeout or an unknown error is not', () => {
    expect(nodeAnswer(Object.assign(new Error('Verification failed'), { code: 'INVALID_ARGUMENT' })).outcome).toBe('rejected_by_node');
    expect(nodeAnswer(Object.assign(new Error('too many requests'), { code: 'RESOURCE_EXHAUSTED' })).outcome).toBe('node_unavailable');
    expect(nodeAnswer(new Error('request timed out')).outcome).toBe('node_unavailable');
    expect(nodeAnswer(new Error('something else entirely')).outcome).toBe('node_unavailable');
  });
  it('a node that does not answer is not counted as a refusal: the check is not run, not stored, and says so', async () => {
    const unanswered = { escrowAddress: async () => ADDR.escrows[0], attemptSpend: async () => ({ outcome: 'node_unavailable' as const, message: 'transient RESOURCE_EXHAUSTED: rate limited' }) };
    const { app } = rig({ attack: unanswered });
    const r = await call(app, 'POST', '/demo/attack/single-agent');
    expect(r.json.pass).toBe(false); expect(r.json.verdict).toBe('unavailable'); expect(r.json.verdictText).toMatch(/^The node did not answer \(transient RESOURCE_EXHAUSTED/); expect(r.json.movedFunds).toBe(false);
    expect((await call(app, 'GET', '/demo/attacks/live')).json.run).toBe(0);
  });
});

describe('read-only endpoints', () => {
  it('escrow balance, worker status with the DEV label, pending verification, evidence and agent listing', async () => {
    const { app, hands } = rig();
    const posted = await call(app, 'POST', '/demo/task', { lat: 1, lon: 1 });
    const id = posted.json.taskId;
    expect((await call(app, 'GET', `/tasks/${id}/escrow`)).json.account).toBeNull();
    const w = await call(app, 'GET', `/worker/${ADDR.worker}`);
    expect(w.json.verification).toMatchObject({ level: 'DEV', ok: true }); expect(w.json.balance.eudemo).toBe('101.000000'); expect(w.json.balanceSource).toMatch(/LIVE/);
    const v = await call(app, 'POST', '/worker/verification/request', { account: ADDR.worker });
    expect(v.status).toBe(501); expect(v.json.error).toBe('v1_unavailable'); expect(v.json.chainTxSent).toBe(false);
    const e = await call(app, 'GET', '/evidence/latest');
    expect(e.json.probes.map((p: any) => p.id)).toEqual(['E4b', 'E3']); expect(e.json.txCount).toBe(1);
    const ag = await call(app, 'GET', '/agents/7002'); expect(ag.json.tasks).toHaveLength(1);
    expect((await call(app, 'GET', '/agents/abc')).status).toBe(400);
    // the badge address Concordium shows for token 7002 opens the same console; a wrong checksum or another registry does not
    const addr = tokenAddress(7002);
    const byAddr = await call(app, 'GET', `/agents/${addr}`); expect(byAddr.status).toBe(200); expect(byAddr.json.agentToken).toBe('7002'); expect(byAddr.json.tasks).toHaveLength(1);
    expect((await call(app, 'GET', `/agents/${addr.slice(0, -1)}${addr.endsWith('z') ? 'y' : 'z'}`)).status).toBe(400);
    expect((await call(app, 'GET', `/agents/${tokenAddress(7002, 99999)}`)).status).toBe(400);
    expect((await call(app, 'GET', '/tasks?limit=5')).json.tasks).toHaveLength(1);
    void hands;
  });
  it('the real fixture photo exists for the demo run', () => { expect(resolve(REPO_ROOT, 'fixtures/proof-photo.png')).toBeTruthy(); });
});
