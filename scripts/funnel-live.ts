/**
 * LIVE testnet runs for the judge funnel. TEAM DEMO accounts only, qhands_policy instance <13232,0>, no wage and no escrow involved
 * (the task's escrow field is an informational team account; the contract only decides).
 *
 *   npx tsx scripts/funnel-live.ts impostor   two TEAM DEMO workers with one display name: the contract refuses the look-alike (WrongResidence), accepts the honest one
 *   npx tsx scripts/funnel-live.ts revoke     expire a TEAM DEMO worker record -> attest_release refused (WorkerExpired) -> restore the record -> the same call is accepted
 *
 * Writes evidence/funnel-<kind>-<ts>.json (public facts only). Secrets are read from the gowe env by @qhands/chain and never printed.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  REPO_ROOT, EXPLORER_TX, POLICY, DEMO_VAA, roleAddress, roleSigner, preparePolicyCall, submitPolicyCall, policyParams, policyCall, policyVerifierActor,
  viewTask, viewWorker, taskIdFromEvents, safeErr, checkBadge, withPolicyInstance,
} from '@qhands/chain';
import { createHash, randomBytes } from 'node:crypto';

const INSTANCE = '<13232,0>';
const kind = process.argv[2];
interface Tx { label: string; hash: string; explorer: string; ok: boolean; reject: string | null; method: string | null; note?: string }
const txs: Tx[] = [];
const log = (t: Tx) => { txs.push(t); console.log(t.label, '->', t.ok ? 'accepted' : 'REFUSED ' + t.reject, t.hash); };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function call(label: string, sender: string, signer: ReturnType<typeof roleSigner>, method: string, param: Buffer, o: { sponsored?: boolean; note?: string } = {}) {
  const p = await preparePolicyCall({ sender, method, param, sponsored: o.sponsored });
  const r = await submitPolicyCall(p, [signer]);
  log({ label, hash: r.hash, explorer: EXPLORER_TX(r.hash), ok: r.ok, reject: r.reject, method, note: o.note });
  return r;
}
const save = (body: Record<string, unknown>) => {
  const f = resolve(REPO_ROOT, `evidence/funnel-${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(f, JSON.stringify({ network: 'concordium-testnet', kind: `funnel-${kind}`, at: new Date().toISOString(), policy: INSTANCE, label: 'TEAM DEMO accounts, no wage and no escrow involved: the contract decides, nothing moves', ...body }, null, 1));
  return f;
};

await withPolicyInstance(INSTANCE, async () => {
  const owner = await roleAddress('owner'), w1 = await roleAddress('demoWorker1'), w2 = await roleAddress('demoWorker2'), escrow = await roleAddress('anchor');
  const ver = await policyVerifierActor();
  const token = '1716';
  const badge = await checkBadge(token);
  if (badge.state !== 'valid') throw new Error('agent badge not valid: ' + badge.state);
  const post = (country: string, hours: number) => call(`post_task by agent ${token} owner (country ${country})`, owner, roleSigner('owner'), 'post_task',
    policyParams.postTask({ agentToken: token, escrow, wage: 10000n, deadlineMs: Date.now() + hours * 3600_000, country }));

  if (kind === 'impostor') {
    const rec1 = await viewWorker(w1), rec2 = await viewWorker(w2);
    if (!rec1.ok || !rec2.ok) throw new Error('worker records missing');
    const p = await post('US', 24 * 7); if (!p.ok) throw new Error('post failed ' + p.reject);
    const taskId = taskIdFromEvents(p.events)!;
    const bad = await call('accept by the LOOK-ALIKE (TEAM DEMO worker, record says residence ' + rec1.value.residence + ', task needs US)', w1, roleSigner('demoWorker1'), 'accept', policyParams.taskId(taskId));
    if (bad.ok || bad.reject !== 'WrongResidence') throw new Error('expected WrongResidence, got ' + (bad.ok ? 'success' : bad.reject));
    const good = await call('accept by the HONEST worker (V&A record, residence ' + rec2.value.residence + ')', w2, roleSigner('demoWorker2'), 'accept', policyParams.taskId(taskId));
    if (!good.ok) throw new Error('honest accept failed ' + good.reject);
    const t = await viewTask(taskId);
    const f = save({ displayNameShownToTheAgent: 'Sam Rivera', taskId, country: 'US', honest: { account: w2, record: rec2.value, isRealVA: rec2.value.vaaTx !== DEMO_VAA }, lookAlike: { account: w1, record: rec1.value, isRealVA: rec1.value.vaaTx !== DEMO_VAA }, txs, taskReadback: t });
    console.log('evidence', f);
  } else if (kind === 'revoke') {
    const orig = await viewWorker(w1); if (!orig.ok) throw new Error('worker1 record missing');
    const origRec = orig.value;
    let restored = false;
    const restore = () => call('restore the record (original vaa, expiry and country)', ver.address, ver.signer, 'record_worker', policyParams.recordWorker({ worker: w1, vaaTx: origRec.vaaTx, expiresMs: origRec.expiresMs, residence: origRec.residence }), { sponsored: false });
    const p = await post(origRec.residence, 3); if (!p.ok) throw new Error('post failed ' + p.reject);
    const taskId = taskIdFromEvents(p.events)!;
    try {
      const a = await call('accept by TEAM DEMO worker (record valid)', w1, roleSigner('demoWorker1'), 'accept', policyParams.taskId(taskId)); if (!a.ok) throw new Error('accept ' + a.reject);
      const proofHash = createHash('sha256').update('funnel revoke demo, not a photo ' + randomBytes(8).toString('hex')).digest('hex');
      const s = await call('submit_proof by the worker (a labelled test hash, not a photo)', w1, roleSigner('demoWorker1'), 'submit_proof', policyParams.submitProof({ taskId, proofHash })); if (!s.ok) throw new Error('submit ' + s.reject);
      const expiry = Date.now() + 70_000;
      const r = await call('record_worker: worker record now expires in about 70 s (revocation by expiry)', ver.address, ver.signer, 'record_worker', policyParams.recordWorker({ worker: w1, vaaTx: origRec.vaaTx, expiresMs: expiry, residence: origRec.residence }), { sponsored: false });
      if (!r.ok) throw new Error('record_worker ' + r.reject);
      for (let i = 0; i < 40; i++) { const d = await policyCall.dryRun('attest_release', policyParams.taskId(taskId), ver.address); if (!d.ok && d.reject === 'WorkerExpired') break; await sleep(5000); }
      const refused = await call('attest_release with the expired record (expected refusal)', ver.address, ver.signer, 'attest_release', policyParams.taskId(taskId), { sponsored: false });
      if (refused.ok || refused.reject !== 'WorkerExpired') throw new Error('expected WorkerExpired, got ' + (refused.ok ? 'success' : refused.reject));
      const rs = await restore(); restored = rs.ok; if (!rs.ok) throw new Error('restore failed ' + rs.reject);
      const done = await call('attest_release again after the record is restored (control: accepted)', ver.address, ver.signer, 'attest_release', policyParams.taskId(taskId), { sponsored: false });
      const t = await viewTask(taskId); const after = await viewWorker(w1);
      const f = save({ taskId, worker: w1, originalRecord: origRec, recordAfterRestore: after.ok ? after.value : null, controlAccepted: done.ok, txs, taskReadback: t });
      console.log('evidence', f);
    } finally { if (!restored) { try { await restore(); } catch (e) { console.error('RESTORE FAILED', safeErr(e)); } } }
  } else throw new Error('usage: funnel-live.ts impostor|revoke');
  void POLICY;
}).catch(e => { console.error(safeErr(e)); process.exit(1); });
