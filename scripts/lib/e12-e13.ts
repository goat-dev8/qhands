import type { Evidence } from './evidence.js';
import type { World } from './escrow-probes.js';
import { roleAddress, roleSigner, policyVerifierActor, preparePolicyCall, submitPolicyCall, policyParams, taskIdFromEvents, type KeySigner } from '@qhands/chain';
import { DEMO_VAA } from '@qhands/verifier';
import { GATE_TOKEN, BLOCKED_ON_REGISTRATION, runE8 } from './e8-e9.js';
const roleWorker = (n: 1 | 2): KeySigner => roleSigner(n === 1 ? 'demoWorker1' : 'demoWorker2');

const blocked = (ev: Evidence, id: string, title: string, claim: string) => {
  ev.probes.push({ id, title, claim, status: 'skipped', detail: { blocked: BLOCKED_ON_REGISTRATION, why: 'post_task queries the real CIS-8004 registry, so a registered agent token owned by the sender is required before any task exists on the policy contract' }, txs: [], ms: 0 });
  console.log(`[BLOCKED] ${id} ${title}\n  ${BLOCKED_ON_REGISTRATION}`); ev.flush();
};

/** E12: the integrated happy path on qhands_policy (post_task, accept, submit_proof by the worker, attest_release by the verifier, memo HND1A:<attestTx>, Q-Seals, /replay). It is the policy-mode E8 flow. */
export async function runE12(ev: Evidence, w: World, shared: { stop?: () => Promise<void> }): Promise<void> {
  const title = 'Integrated happy path on qhands_policy: every contract step sent from team test accounts, attest tx hash carried in the PLT memo, replay joins all steps';
  const claim = 'post_task by the controlling account, accept and submit_proof by the worker, attest_release by the verifier after reading view_task, release memo HND1A:<attest tx>, Q-Seals per event, /replay recomputes every line.';
  if (!GATE_TOKEN) return blocked(ev, 'E12', title, claim);
  await runE8(ev, w, shared);
  const e8 = ev.probes[ev.probes.length - 1]; e8.id = 'E12'; e8.title = title; e8.claim = claim;
}

/**
 * E13: refusals by the CONTRACT itself on testnet (the transactions are finalized with a reject reason; no API in between).
 *  - accept with an expired worker record  -> WorkerExpired
 *  - attest_refund before deadline + 24h    -> RefundNotDue
 *  - accept after the task deadline         -> PastDeadline
 *  - attest_release without a proof         -> BadStatus
 * Uses the real registered token (post_task queries the registry), the owner (controller), demoWorker1/2 and the policy verifier. Escrow addresses are placeholders: nothing is funded.
 */
export async function runE13(ev: Evidence, _w: World): Promise<void> {
  const title = 'On-chain refusals by the contract: expired-record accept, early refund, accept after deadline, release without proof';
  const claim = 'The contract itself (not the API) rejects WorkerExpired, RefundNotDue, PastDeadline and BadStatus; the rejected transactions are finalized on chain with the reject reason.';
  if (!GATE_TOKEN) return blocked(ev, 'E13', title, claim);
  await ev.probe('E13', title, claim, async p => {
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
    const owner = await roleAddress('owner'), w1 = await roleAddress('demoWorker1'), w2 = await roleAddress('demoWorker2'), esc = await roleAddress('anchor');
    const ver = await policyVerifierActor();
    const send = async (label: string, sender: string, method: string, param: Buffer, signer: KeySigner, sponsored: boolean) => {
      const r = await submitPolicyCall(await preparePolicyCall({ sender, method, param, sponsored }), [signer]);
      p.tx(label, { hash: r.hash, explorer: r.explorer, costMicro: r.costMicro, sponsorCostMicro: r.sponsorCostMicro, ok: r.ok, reject: r.reject } as never); return r;
    };
    const post = async (label: string, deadlineMs: number) => {
      const r = await send(label, owner, 'post_task', policyParams.postTask({ agentToken: GATE_TOKEN, escrow: esc, wage: "1000000", deadlineMs, country: 'DK' }), roleSigner('owner'), false);
      const id = taskIdFromEvents(r.events); p.check(`${label}: finalized OK, task id from the event log`, r.ok && !!id, { id, reject: r.reject }); return id!;
    };
    // 1. expired record
    const t1 = await post('post task 1 (deadline +30 min)', Date.now() + 30 * 60_000);
    await send('verifier records demoWorker2 with a 40 s record', ver.address, 'record_worker', policyParams.recordWorker({ worker: w2, vaaTx: DEMO_VAA, expiresMs: Date.now() + 40_000, residence: 'DK' }), ver.signer, false);
    await sleep(75_000);
    const a1 = await send('demoWorker2 accept with an EXPIRED record', w2, 'accept', policyParams.taskId(t1), roleWorker(2), true);
    p.check('accept with an expired record is rejected by the contract: WorkerExpired', !a1.ok && a1.reject === 'WorkerExpired', a1.reject);
    // 2. refund before deadline + 24 h
    const r1 = await send('verifier attest_refund before deadline + 24 h', ver.address, 'attest_refund', policyParams.attestRefund({ taskId: t1, disputeForAgent: false }), ver.signer, false);
    p.check('attest_refund before deadline + 24 h is rejected: RefundNotDue', !r1.ok && r1.reject === 'RefundNotDue', r1.reject);
    // 3. release without a proof
    const rl = await send('verifier attest_release on a task without proof', ver.address, 'attest_release', policyParams.taskId(t1), ver.signer, false);
    p.check('attest_release without a proof is rejected: BadStatus', !rl.ok && rl.reject === 'BadStatus', rl.reject);
    // 4. accept after the deadline
    const t2 = await post('post task 2 (deadline +90 s)', Date.now() + 90_000);
    await sleep(120_000);
    const a2 = await send('demoWorker1 accept AFTER the deadline', w1, 'accept', policyParams.taskId(t2), roleWorker(1), true);
    p.check('accept after the deadline is rejected: PastDeadline', !a2.ok && a2.reject === 'PastDeadline', a2.reject);
    p.detail.tasks = { t1, t2 };
  });
}

/** E14: two more refusals made by the contract itself: a worker whose verified residence differs from the task's country (WrongResidence, -15) and the agent's own account accepting its own task (SelfDealing, -16). */
export async function runE14(ev: Evidence, _w: World): Promise<void> {
  const title = 'On-chain refusals by the contract: wrong residence, self-dealing';
  const claim = 'The contract itself rejects an accept by a worker whose verified residence is not the task country (WrongResidence) and an accept by the account that posted the task (SelfDealing); both rejected transactions are finalized on chain with the reject reason.';
  if (!GATE_TOKEN) return blocked(ev, 'E14', title, claim);
  await ev.probe('E14', title, claim, async p => {
    const owner = await roleAddress('owner'), w1 = await roleAddress('demoWorker1'), esc = await roleAddress('anchor');
    const ver = await policyVerifierActor();
    const send = async (label: string, sender: string, method: string, param: Buffer, signer: KeySigner, sponsored: boolean) => {
      const r = await submitPolicyCall(await preparePolicyCall({ sender, method, param, sponsored }), [signer]);
      p.tx(label, { hash: r.hash, explorer: r.explorer, costMicro: r.costMicro, sponsorCostMicro: r.sponsorCostMicro, ok: r.ok, reject: r.reject } as never); return r;
    };
    const post = await send('post task (country DK, deadline +60 min)', owner, 'post_task', policyParams.postTask({ agentToken: GATE_TOKEN, escrow: esc, wage: '1000000', deadlineMs: Date.now() + 60 * 60_000, country: 'DK' }), roleSigner('owner'), false);
    const id = taskIdFromEvents(post.events); p.check('post task: finalized OK, task id from the event log', post.ok && !!id, { id, reject: post.reject });
    await send('verifier records the TEAM DEMO worker 1 with residence US', ver.address, 'record_worker', policyParams.recordWorker({ worker: w1, vaaTx: DEMO_VAA, expiresMs: Date.now() + 6 * 3600_000, residence: 'US' }), ver.signer, false);
    const a = await send('TEAM DEMO worker 1 (residence US) accepts a DK task', w1, 'accept', policyParams.taskId(id!), roleWorker(1), true);
    p.check('accept with the wrong residence is rejected by the contract: WrongResidence', !a.ok && a.reject === 'WrongResidence', a.reject);
    await send('verifier records the task-posting account as a worker (residence DK)', ver.address, 'record_worker', policyParams.recordWorker({ worker: owner, vaaTx: DEMO_VAA, expiresMs: Date.now() + 6 * 3600_000, residence: 'DK' }), ver.signer, false);
    const s = await send('the account that posted the task accepts it', owner, 'accept', policyParams.taskId(id!), roleSigner('owner'), true);
    p.check('accept by the posting account is rejected by the contract: SelfDealing', !s.ok && /^SelfDealing/.test(String(s.reject)), s.reject);
    p.detail.tasks = { t: id };
  });
}
