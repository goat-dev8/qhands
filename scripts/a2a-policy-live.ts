/**
 * Run: QHANDS_POLICY_INSTANCE=a2a npx tsx scripts/a2a-policy-live.ts
 * LIVE (testnet): A2A on the new qhands_policy instance (config/deployment.json `a2a`).
 *   1. token 1716 (owner role) posts a task                                      -> post_task
 *   2. token 1716 tries to take its own task as the worker agent                 -> on-chain refusal SelfDealingToken (-28)
 *   3. the TEAM reference worker-agent (token 1722, role workerAgentOwner) takes it -> accept_as_agent succeeds
 * Both agents are TEAM-operated. This proves the contract path; it is not a third-party run.
 * The escrow address is a TEAM account used only as the task's informational escrow field: no wage moves in this script.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, POLICY, roleAddress, roleSigner, preparePolicyCall, submitPolicyCall, policyParams, viewTask, taskIdFromEvents, safeErr, checkBadge } from '@qhands/chain';
import { liveTx, writeEvidence, type LiveTx } from './lib/a2a-evidence.js';

try {
  const dep = JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8'));
  if (!dep.a2a?.contract || String(POLICY.index) !== String(dep.a2a.contract.index)) throw new Error('A2A instance not selected');
  const posterToken: string = dep.agentToken, workerToken: string = dep.workerAgentToken;
  if (!workerToken) throw new Error('worker agent not registered');
  const owner = await roleAddress('owner'), workerOwner = await roleAddress('workerAgentOwner'), escrow = await roleAddress('anchor');
  const txs: LiveTx[] = [];
  const badges = { poster: await checkBadge(posterToken), worker: await checkBadge(workerToken) };
  if (badges.poster.state !== 'valid' || badges.worker.state !== 'valid') throw new Error('badge not valid: ' + badges.poster.state + '/' + badges.worker.state);
  const run = async (label: string, sender: string, signer: ReturnType<typeof roleSigner>, method: string, param: Buffer) => {
    const p = await preparePolicyCall({ sender, method, param });
    const r = await submitPolicyCall(p, [signer]);
    txs.push(liveTx(label, r.hash, r.ok, { reject: r.reject, costMicroCcd: r.costMicro, sponsorCostMicroCcd: r.sponsorCostMicro }));
    console.log(label, r.ok ? 'OK' : 'REJECTED ' + r.reject, r.explorer);
    return r;
  };
  const post = await run('post_task (token ' + posterToken + ')', owner, roleSigner('owner'), 'post_task', policyParams.postTask({ agentToken: posterToken, escrow, wage: 100000n, deadlineMs: Date.now() + 2 * 3600_000, country: '00' }));
  if (!post.ok) throw new Error('post_task failed ' + post.reject);
  const taskId = taskIdFromEvents(post.events); if (!taskId) throw new Error('no task id in events');
  const self = await run('accept_as_agent by the POSTING token (self-dealing, expected refusal)', owner, roleSigner('owner'), 'accept_as_agent', policyParams.acceptAsAgent({ taskId, workerToken: posterToken }));
  if (self.ok || self.reject !== 'SelfDealingToken') throw new Error('expected SelfDealingToken, got ' + (self.ok ? 'success' : self.reject));
  const acc = await run('accept_as_agent by the worker agent (token ' + workerToken + ')', workerOwner, roleSigner('workerAgentOwner'), 'accept_as_agent', policyParams.acceptAsAgent({ taskId, workerToken }));
  if (!acc.ok) throw new Error('accept_as_agent failed ' + acc.reject);
  const t = await viewTask(taskId);
  const total = txs.reduce((a, t) => a + BigInt(t.costMicroCcd ?? '0') + BigInt(t.sponsorCostMicroCcd ?? '0'), 0n);
  const f = writeEvidence('policy-accept-as-agent', { label: 'TEAM agents on both sides (not a third-party run)', policy: `<${POLICY.index},${POLICY.subindex}>`, posterToken, workerToken, taskId, txs, taskReadback: t, badges: { poster: badges.poster.state, worker: badges.worker.state }, totalFeeMicroCcd: String(total) });
  console.log(JSON.stringify({ taskId, status: t.ok ? t.value.status : null, worker: t.ok ? t.value.worker : null, workerToken: t.ok ? t.value.workerToken : null, evidence: f }, null, 1));
} catch (e) { console.error(safeErr(e)); process.exit(1); }
