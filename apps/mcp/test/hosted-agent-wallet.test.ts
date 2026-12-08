import { describe, it, expect, afterEach } from 'vitest';
import { newEdKey, verifyAttestTx, assertHostedNoOwnerKey, ownerSecretVariables, HOSTED_CONTROL_ROLE, ROLE_CRED } from '@qhands/chain';
import { generateHybridKeys, generateHistoryKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, ApiError, AgentSide, WorkerSide, DevVerifier } from '@qhands/api';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from '../../api/test/fake-chain.js';
import { FakePolicy } from '../../api/test/fake-policy.js';
import { hostedSigners } from '../src/hosted.js';

/** Registry owner of the agent token (identity) and its registry agentWallet (role agentPay, credential 10). Public addresses only. */
const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const WALLET = '4oxgZoYZcjBmqJ5HBcUeZXE8A53zrNqRropQvbux5485RQWRRo';
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' };
const fakeVerifyEscrow = ((prep: any, expected: any) => {
  for (const r of ['agent', 'worker'] as const) if (expected[r] && prep.publicKeys[r] !== expected[r]) return { ok: false, reason: `${r} key is not the expected key` };
  return { ok: true };
}) as never;
const code = async (p: Promise<unknown>) => { try { await p; return 'NO ERROR'; } catch (e) { return e instanceof ApiError ? (e.body.error as string) : String((e as Error).message ?? e); } };

const ENV_KEYS = (k: string) => k.startsWith('QHANDS_CRED_') || k === 'QHANDS_HOSTED' || k === 'QHANDS_HOSTED_NO_OWNER_KEY' || k === 'HANDS_AGENT_CRED' || /seed/i.test(k);
afterEach(() => { for (const k of Object.keys(process.env)) if (ENV_KEYS(k)) delete process.env[k]; });

/** Hosted environment as the API service gets it: funding key 4, control key 10, the owner only as an address. Fake keys, made per test. */
function hostedEnv(o: { withOwnerKey?: boolean; flag?: boolean } = {}) {
  const funding = newEdKey(), control = newEdKey();
  process.env.QHANDS_HOSTED = '1';
  process.env[`QHANDS_CRED_KEY_${ROLE_CRED.agent}`] = funding.signingKey; process.env[`QHANDS_CRED_ADDR_${ROLE_CRED.agent}`] = ADDR.agent;
  process.env[`QHANDS_CRED_KEY_${ROLE_CRED.agentPay}`] = control.signingKey; process.env[`QHANDS_CRED_ADDR_${ROLE_CRED.agentPay}`] = WALLET;
  process.env[`QHANDS_CRED_ADDR_${ROLE_CRED.owner}`] = OWNER;
  if (o.withOwnerKey) process.env[`QHANDS_CRED_KEY_${ROLE_CRED.owner}`] = '11'.repeat(32);
  if (o.flag !== false) process.env.QHANDS_HOSTED_NO_OWNER_KEY = '1';
  return { funding, control };
}

/** Policy-mode rig wired with the hosted signers: the agentWallet posts, the agent role funds. The registry names OWNER as owner and WALLET as agentWallet. */
async function rig(o: { custodyV3?: boolean; registryWallet?: string; policy?: boolean } = {}) {
  const keys = hostedEnv();
  const signers = await hostedSigners();
  const chain = new FakeChain(); const workerAcct = newEdKey(), workerKey = newEdKey();
  chain.fundingKeys.set(ADDR.agent, keys.funding.publicKey); chain.listed.add(ADDR.agent);
  chain.fundingKeys.set(ADDR.worker, workerAcct.publicKey);
  chain.controlKeys.set(WALLET, keys.control.publicKey);
  const now = { offsetMs: 0 }; const clock = () => new Date(Date.now() + now.offsetMs);
  const policy = new FakePolicy(chain, () => clock().getTime(), new Map([['7002', new Set([OWNER, WALLET])]]));
  const vf = fakeVerifier(chain, { now: clock, ...(o.policy === false ? {} : { policy }) });
  const reg = fakeRegistry({ '7002': 'valid' }, OWNER);
  const registry = { checkBadge: async (t: string) => { const b = await reg.checkBadge(t); return { ...b, agent: b.agent ? { ...b.agent, ownerAccount: OWNER, agentWallet: o.registryWallet ?? WALLET } : null }; } };
  const book = new TaskBook(':memory:');
  const hands = new Hands({ book, chain, ...(o.policy === false ? {} : { policy }), registry, workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), historyKeys: generateHistoryKeys(), verifier: vf.core, now: clock,
    cfg: { arbiterSecret: 'arbiter-test-secret', requireAgentAccountMatchesRegistry: true, ...(o.custodyV3 ? { custodyV3: true } : {}) } });
  const http = new HandsHttp(createApp(hands));
  const attestOk = (h: string, x: { kind: 'release' | 'refund'; policyTaskId: string }) => verifyAttestTx(h, { ...x, verifier: policy.verifier, read: t => policy.readTx(t) });
  const agent = new AgentSide(http, { agentToken: '7002', agentAccount: signers.fundingAccount, signFunding: signers.signFunding, control: signers.control, verifyAttest: attestOk, hybridKeys: generateHybridKeys() }, fakeVerifyEscrow);
  const worker = new WorkerSide(http, ADDR.worker, workerKey, fakeVerifyEscrow, { accountKey: workerAcct.signingKey, verifyAttest: attestOk });
  const hire = (hours = 1) => agent.hire({ question: 'Is the cafe open, and what is the special?', place: PLACE, radiusM: 300, wageMicro: '1500000', deadline: new Date(clock().getTime() + hours * 3600_000).toISOString() });
  return { signers, chain, policy, vf, book, hands, agent, worker, now, hire };
}

describe('hosted signers: control is the registry agentWallet (credential 10), funding stays with the agent role (credential 4)', () => {
  it('boots without the owner key (QHANDS_CRED_KEY_0 absent, QHANDS_HOSTED_NO_OWNER_KEY=1)', async () => {
    hostedEnv();
    expect(process.env.QHANDS_CRED_KEY_0).toBeUndefined();
    const s = await hostedSigners();
    expect(HOSTED_CONTROL_ROLE).toBe('agentPay'); expect(ROLE_CRED[HOSTED_CONTROL_ROLE]).toBe(10);
    expect(s.control.account).toBe(WALLET); expect(s.a2aControl.account).toBe(WALLET);
    expect(s.fundingAccount).toBe(ADDR.agent); expect(s.ownerAccount).toBe(OWNER);
    expect(s.control.account).not.toBe(s.ownerAccount);
  });
  it('refuses to boot when the flag is set and the owner key is present, naming the variable but never its value', async () => {
    hostedEnv({ withOwnerKey: true });
    const err = await code(hostedSigners());
    expect(err).toMatch(/QHANDS_HOSTED_NO_OWNER_KEY=1/); expect(err).toMatch(/QHANDS_CRED_KEY_0/); expect(err).not.toContain('11'.repeat(32));
  });
  it('refuses to boot when the flag is set and a seed variable is present', async () => {
    hostedEnv(); process.env.SEED_PHRASE = 'fake words only for this test';
    expect(await code(hostedSigners())).toMatch(/SEED_PHRASE/);
    expect(() => assertHostedNoOwnerKey({ QHANDS_HOSTED_NO_OWNER_KEY: '1', HANDS_ENV_PATH: '/x/.env' })).toThrow(/HANDS_ENV_PATH/);
  });
  it('without the flag the check stays off (local development keeps working)', async () => {
    expect(() => assertHostedNoOwnerKey({ QHANDS_CRED_KEY_0: '11'.repeat(32) })).not.toThrow();
    expect(ownerSecretVariables({ QHANDS_CRED_KEY_0: '11'.repeat(32), QHANDS_CRED_KEY_10: '22'.repeat(32), seed: 'x', EMPTY_SEED: '' })).toEqual(['QHANDS_CRED_KEY_0', 'seed']);
    hostedEnv({ withOwnerKey: true, flag: false });
    await expect(hostedSigners()).resolves.toMatchObject({ control: { account: WALLET } });
  });
});

describe('the API control check accepts the hosted control proof signed by the agentWallet', () => {
  it('POST /tasks with a control proof from credential 10 is accepted (no policy contract: the API check alone)', async () => {
    const r = await rig({ policy: false });
    const { task } = await r.hire();
    expect(task.status).toBe('posted');
    expect(r.book.listTasks()).toHaveLength(1);
  });
  it('the same proof is refused when the registry names another agentWallet', async () => {
    const r = await rig({ policy: false, registryWallet: ADDR.sponsor });
    expect(await code(r.hire())).toBe('agent_control_account');
    expect(r.book.listTasks()).toHaveLength(0);
  });
  it('policy mode: post_task is sent by the agentWallet and the contract records it as the poster', async () => {
    const r = await rig();
    const { task } = await r.hire();
    expect(await r.agent.advance(task.id)).toEqual(['policy_post']);
    expect(r.policy.calls.find(c => c.method === 'post_task')).toMatchObject({ sender: WALLET, ok: true });
    expect((await r.agent.status(task.id)).policy.controlAccount).toBe(WALLET);
  });
});

describe('poster is the agentWallet, funder is the agent role: the no-show refund still goes to the funder', () => {
  async function funded(r: Awaited<ReturnType<typeof rig>>) {
    const { task } = await r.hire(); const id = task.id as string;
    expect(await r.agent.advance(id)).toEqual(['policy_post']);
    await r.worker.accept(id);
    expect((await r.worker.signPending()).sort()).toEqual(['escrow_deploy', 'policy_accept', 'refund_presign']);
    expect(await r.agent.advance(id)).toEqual(['fund']);
    return id;
  }
  it('the contract records the agentWallet as poster, the escrow is funded by the agent role and the sweeper refunds the funder with keys 0..3', async () => {
    const r = await rig({ custodyV3: true }); const id = await funded(r);
    expect(((await r.policy.viewTask('1')) as any).value.agentAccount).toBe(WALLET);
    const t0 = await r.agent.status(id);
    expect((await r.chain.readTransfer(t0.txs.fund.hash)).transfers[0]!.from).toBe(ADDR.agent);
    const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!;
    expect(JSON.parse(pre.paramsJson).recipient).toBe(ADDR.agent);
    r.now.offsetMs = 26 * 3600_000;
    expect(await r.hands.sweepTimeouts()).toEqual([{ taskId: id, rule: 'refund_no_show_v3_executed' }]);
    const t = await r.agent.status(id); expect(t.status).toBe('refunded');
    const tr = (await r.chain.readTransfer(t.txs.refund.hash)).transfers[0]!;
    expect(tr.to).toBe(ADDR.agent); expect(tr.to).not.toBe(WALLET); expect(tr.to).not.toBe(OWNER); expect(tr.amountMicro).toBe('1500000');
    expect((await r.chain.readSignerSet(t.txs.refund.hash))!.senderKeyIndexes).toEqual([0, 1, 2, 3]);
  });
  it('refund_recipient_mismatch: the escrow is not funded when the pre-signed refund would pay the agentWallet (the poster) instead of the funder', async () => {
    const r = await rig({ custodyV3: true });
    const { task } = await r.hire(); const id = task.id as string;
    await r.agent.advance(id); await r.worker.accept(id); await r.worker.signPending();
    const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!;
    r.book.updateAction(pre.id, { paramsJson: JSON.stringify({ ...JSON.parse(pre.paramsJson), recipient: WALLET }) });
    expect(await code(r.agent.advance(id))).toMatch(/refund_recipient_mismatch|chain_action_failed/);
    expect((await r.agent.status(id)).status).not.toBe('escrow_funded');
    expect(r.book.actionsForTask(id).find(a => a.kind === 'fund')?.resultTx ?? null).toBeNull();
  });
  it('bad_transfer: the verifier co-signs the refund only against the funding transaction, never a missing one, the post_task tx or a made-up hash', async () => {
    const r = await rig({ custodyV3: true }); const id = await funded(r); r.now.offsetMs = 26 * 3600_000;
    const row = r.hands.taskRow(id);
    const attestTx = (await r.vf.core.attest({ taskId: id, policyTaskId: row.policyTaskId!, kind: 'refund', reason: 'no_proof_by_deadline' })).attestTx;
    const pre = r.book.actionsForTask(id).find(a => a.kind === 'refund_presign')!; const params = JSON.parse(pre.paramsJson);
    const req = (fundTx: string | null, recipient = ADDR.agent) => ({ taskId: id, kind: 'refund' as const, params, digest: pre.digest, partySignature: pre.sigs.worker!, extraSignatures: { 1: pre.sigs.workerB! },
      facts: { reason: 'no_proof_by_deadline' as const, recipient, amountMicro: row.wageMicro, deadline: row.deadline, autoReleaseGraceHours: 24, proofCiphertextSha256: null, proofPlaintextSha256: null, fundTx }, policyAttest: { policyTaskId: row.policyTaskId!, attestTx } });
    for (const bad of [null, row.policyPostTx!, 'f'.repeat(64)]) await expect(r.vf.core.cosignTransfer(req(bad) as never)).rejects.toMatchObject({ code: 'bad_transfer' });
    const ok = await r.vf.core.cosignTransfer(req(row.fundTx!) as never);
    expect(ok.verifierA).toMatch(/^[0-9a-f]{128}$/); expect(ok.verifierB).toMatch(/^[0-9a-f]{128}$/);
  });
});
