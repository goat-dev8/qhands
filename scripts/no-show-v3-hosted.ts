/**
 * No-show auto-refund against the HOSTED testnet API (the escrow account is created by the hosted factory, so this needs no identity secrets).
 * The contract allows a no-proof refund only after deadline + 24 h, so the run has two phases:
 *   tsx scripts/no-show-v3-hosted.ts start     the QHands agent hires, a TEAM DEMO worker accepts, the escrow is created and funded, then NOTHING is submitted.
 *   tsx scripts/no-show-v3-hosted.ts finish    waits until the refund is due. The hosted API opens the refund request by itself (its sweeper); the agent and both
 *                                           verifier keys co-sign; the wage returns to the agent. Writes evidence/no-show-<time>.json.
 * Private state (the agent's escrow key, KEM key and task key) is kept OUTSIDE the working tree in QHANDS_NOSHOW_DIR (mode 600). Nothing secret is printed or written to evidence.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, ROLE_CRED, IDENTITY, roleAddress, roleSigner, signControl, accountKeyHex, roleSigningKeyHex, signDigestHex, getAccountState, newEdKey, safeErr, formatEUDemo, EXPLORER_TX } from '@qhands/chain';
import { AgentSide, WorkerSide, HandsHttp } from '@qhands/api';

const API = process.env.QHANDS_API ?? 'https://qhands-api.onrender.com';
const DIR = resolve(process.env.QHANDS_NOSHOW_DIR ?? 'D:/route/concordium/work/v16/noshow-v3-private'); const STATE = resolve(DIR, 'state.private.json');
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Test place (fixed coordinates, no real venue)' };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const unhex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const log = (m: string) => console.log(new Date().toISOString(), m);

async function agentCfg(st?: any) {
  const token = process.env.QHANDS_AGENT_TOKEN ?? '1716';
  const owner = await roleAddress('owner'), ok = accountKeyHex(IDENTITY, ROLE_CRED.owner), sk = accountKeyHex(IDENTITY, ROLE_CRED.agent);
  return { agentToken: token, agentAccount: await roleAddress('agent'), signFunding: (d: string) => signDigestHex(d, sk),
    control: { account: owner, sign: (m: string) => signControl(owner, m, [roleSigner('owner')]) as never, signDigest: (d: string) => signDigestHex(d, ok) },
    ...(st ? { escrowKey: st.escrowKey, kem: { publicKey: unhex(st.kem.publicKey), secretKey: unhex(st.kem.secretKey) } } : {}) };
}
const save = (st: unknown) => { writeFileSync(STATE, JSON.stringify(st, null, 1), { mode: 0o600 }); try { chmodSync(STATE, 0o600); } catch { /* ok */ } };

async function start() {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  if (existsSync(STATE)) throw new Error('a no-show run is already started: ' + STATE);
  const http = new HandsHttp(API);
  const agent = new AgentSide(http, await agentCfg() as never);
  const worker = await roleAddress('demoWorker1');
  const st: any = { api: API, worker, startedAt: new Date().toISOString(), escrowKey: agent.escrowKey, kem: { publicKey: hex(agent.kem.publicKey), secretKey: hex(agent.kem.secretKey) } };
  const deadline = new Date(Date.now() + 7 * 60_000).toISOString();
  const r = await agent.hire({ question: 'No-show test (custody v3): nobody will submit a proof for this task. (TEAM DEMO)', place: PLACE, radiusM: 300, wageMicro: '1000000', deadline });
  st.taskId = r.task.id; st.agentKey = (agent as any).keys.get(r.task.id); st.deadline = r.task.deadline; save(st); log(`hired ${st.taskId} deadline ${st.deadline}`);
  let posted = false;
  for (let i = 0; i < 80 && !posted; i++) { await agent.advance(st.taskId); posted = !!(await http.get(`/tasks/${st.taskId}`)).task?.policy?.txs?.post; if (!posted) await sleep(3000); }
  if (!posted) throw new Error('post_task not finalized');
  const w = new WorkerSide(http, worker, newEdKey(), undefined as never, { accountKey: roleSigningKeyHex('demoWorker1') });
  await w.accept(st.taskId); log('worker accepted');
  let funded = false;
  for (let i = 0; i < 100 && !funded; i++) { await w.signPending(); await agent.advance(st.taskId); funded = (await agent.status(st.taskId)).status === 'escrow_funded'; if (!funded) await sleep(3000); }
  if (!funded) throw new Error('escrow not funded in time');
  const t = await agent.status(st.taskId); st.escrow = t.escrowAccount; st.fundedAt = new Date().toISOString();
  st.refundDueAt = new Date(Date.parse(st.deadline) + 24 * 3600_000).toISOString(); save(st);
  log(JSON.stringify({ taskId: st.taskId, escrow: st.escrow, status: t.status, deadline: st.deadline, refundDueAt: st.refundDueAt, post: t.policy?.txs?.post?.hash, accept: t.policy?.txs?.accept?.hash, deploy: t.txs.deploy?.hash, fund: t.txs.fund?.hash }));
}

async function finish() {
  const st = JSON.parse(readFileSync(STATE, 'utf8')); const http = new HandsHttp(st.api);
  const due = Date.parse(st.refundDueAt);
  while (Date.now() < due) await sleep(Math.min(60_000, due - Date.now()));
  // From here on this process only READS the public API. It holds no hirer key and no worker key and signs nothing: the hosted sweeper alone completes the refund.
  const agentAcct = await roleAddress('agent'); const before = await getAccountState(agentAcct);
  let t: any;
  for (let i = 0; i < 400; i++) { // up to ~100 min; the hosted sweeper runs every 10 min
    try { t = (await http.get(`/tasks/${st.taskId}`)).task; if (t.status === 'refunded') break; } catch (e) { log('poll: ' + safeErr(e).slice(0, 140)); }
    await sleep(15_000);
  }
  if (t?.status !== 'refunded') throw new Error('not refunded, status ' + t?.status);
  const after = await getAccountState(agentAcct); const page = (await http.get(`/proof/${st.taskId}`)) as any;
  const ev = { network: 'concordium-testnet', kind: 'no-show-refund-custody-v3', label: 'TEAM DEMO (the worker is a team-held demo account; the team holds both worker keys)', custody: 'v3: 4 keys {worker, workerB, verifierA, verifierB}, threshold 4; no hirer key on the escrow',
    taskId: st.taskId, escrow: st.escrow, worker: st.worker, startedAt: st.startedAt, deadline: st.deadline, refundDueAt: st.refundDueAt, finishedAt: new Date().toISOString(),
    txs: { post: t.policy?.txs?.post, accept: t.policy?.txs?.accept, escrowDeploy: t.txs.deploy, fund: t.txs.fund, attestRefund: t.policy?.txs?.attest ?? t.policy?.txs?.attestRefund ?? null, refund: t.txs.refund },
    refundSignerSet: page.chain?.refundSignerSet ?? null, hirerEUDemoJustBeforeCheck: String(before.eudemoMicro), hirerEUDemoAfter: String(after.eudemoMicro),
    note: 'No proof was ever submitted. After the start phase no hirer key and no worker key was used by any process: the hosted API sweeper attested the refund after deadline + 24 h and executed the two stored worker pre-signatures plus verifier A (Render) and verifier B (Vercel).' };
  const f = resolve(REPO_ROOT, `evidence/no-show-v3-${new Date().toISOString().replace(/[:.]/g, '-')}.json`); writeFileSync(f, JSON.stringify(ev, null, 1)); log('evidence ' + f);
  log(JSON.stringify({ status: t.status, refund: t.txs.refund, explorer: t.txs.refund ? EXPLORER_TX(t.txs.refund.hash) : null, balance: `${formatEUDemo(before.eudemoMicro)} -> ${formatEUDemo(after.eudemoMicro)}` }));
}

const mode = process.argv[2];
try { if (mode === 'start') await start(); else if (mode === 'finish') await finish(); else throw new Error('usage: no-show-v3-hosted.ts start | finish'); process.exit(0); } catch (e) { console.error(safeErr(e)); process.exit(1); }
