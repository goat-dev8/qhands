/**
 * LIVE (testnet): one hosted end-to-end run under custody v3 through the scripted (non-wallet) path.
 * Starts POST /demo/run on the hosted API (TEAM DEMO accounts), waits for it, then reads /tasks/:id and /proof/:id
 * (chain section read from the node) and writes evidence/custody-v3-hosted-<time>.json.
 *   pnpm tsx scripts/custody-v3-hosted.ts
 * Never prints a key: the run uses only public endpoints.
 */
import { writeFileSync } from 'node:fs';
const API = process.env.QHANDS_API ?? 'https://qhands-api.onrender.com';
const j = async (path: string, init: any = {}): Promise<any> => { const r = await fetch(API + path, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) }, body: init.body ? JSON.stringify(init.body) : undefined }); const t: any = await r.json(); if (r.status >= 300) throw new Error(`${path} ${r.status} ${JSON.stringify(t).slice(0, 300)}`); return t; };
const startedAt = new Date().toISOString();
const { jobId } = await j('/demo/run', { method: 'POST' }); console.log('demo run', jobId);
let job: any;
for (let i = 0; i < 180; i++) { job = (await j(`/demo/run/${jobId}`)).job; if (job.state !== 'running') break; await new Promise(r => setTimeout(r, 5000)); }
console.log('job', job.state, job.taskId);
const task = (await j(`/tasks/${job.taskId}`)).task;
const proof = await j(`/proof/${job.taskId}`);
const rp = await j(`/replay?agent=${task.agentToken}&date=${task.createdAt.slice(0, 10)}`);
const replay: any[] = rp.tasks?.find((x: any) => x.taskId === job.taskId)?.lines ?? [];
const signers = proof.chain?.releaseSignerSet?.senderKeyIndexes ?? null;
const checks = {
  custodyV3: String(task.custody?.version) === "3",
  released: task.status === 'released',
  releaseSignedByKeys0123: JSON.stringify(signers) === "[0,1,2,3]",
  replayAllPass: Array.isArray(replay) && replay.length > 0 && replay.every((c: any) => c.ok !== false),
};
const ev = { network: 'concordium-testnet', kind: 'custody-v3-hosted-run', label: 'TEAM DEMO accounts on the hosted API; scripted path (no wallet)', startedAt, finishedAt: new Date().toISOString(), jobId, jobState: job.state,
  taskId: job.taskId, custody: task.custody, escrow: task.escrowAccount, txs: task.txs, policy: task.policy?.txs ?? null, releaseSignerSet: signers,
  replay, checks, allPass: Object.values(checks).every(Boolean), steps: job.steps?.map((s: any) => ({ key: s.key, status: s.status, detail: s.detail })) };
const f = `evidence/custody-v3-hosted-${ev.finishedAt.replace(/[:.]/g, '-')}.json`; writeFileSync(f, JSON.stringify(ev, null, 1));
console.log(JSON.stringify({ taskId: ev.taskId, checks, txs: Object.fromEntries(Object.entries(task.txs).map(([k, v]: any) => [k, v?.hash ?? null])), evidence: f }));
process.exit(ev.allPass ? 0 : 1);
