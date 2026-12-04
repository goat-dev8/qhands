/**
 * No-show auto-refund, LIVE on Concordium testnet (gowe accounts, TEAM DEMO worker).
 * The contract allows a no-proof refund only after deadline + 24 h, so the run has two phases:
 *   pnpm tsx scripts/no-show-live.ts start    hires (post_task), a TEAM DEMO worker accepts, the escrow is created and funded, then NOTHING is submitted.
 *   pnpm tsx scripts/no-show-live.ts finish   [--wait]  after deadline + 24 h: the verifier sends attest_refund, the agent and both verifier keys co-sign the refund,
 *                                             the wage returns to the agent account. Writes evidence/no-show-<time>.json. --wait sleeps until the refund is due.
 * Private state (agent keys, verifier KEK) stays in data/no-show/ (ignored by git). Nothing secret is printed or written to evidence.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { REPO_ROOT, ROLE_CRED, IDENTITY, roleAddress, roleSigningKeyHex, credSigningKeyHex, getAccountState, addressForCredNumber, seedKeySigner, signControl, signDigestHex, hd, newEdKey, safeErr, formatEUDemo, EXPLORER_TX } from '@qhands/chain';
import { startServer, AgentSide, WorkerSide, HandsHttp, DevVerifier, HttpVerifier } from '@qhands/api';
import { startVerifier, createRealPolicyClient, createRealV1Port } from '@qhands/verifier';

const DIR = resolve(REPO_ROOT, 'data/no-show'); const STATE = resolve(DIR, 'state.private.json');
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Test place (fixed coordinates, no real venue)' };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const token = (JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8')).agentToken as string);
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');

async function boot(st: { kek: string; hmac: string }, dev: string[]) {
  mkdirSync(DIR, { recursive: true });
  const ver = await startVerifier({ port: 0, kek: st.kek, hmacSecret: st.hmac, keyFile: resolve(DIR, 'verifier.private.json'), opts: { requirePolicyAttest: true, policy: createRealPolicyClient(), v1: createRealV1Port(), allowDevWorkerRecords: true } });
  const api = await startServer(0, { dbFile: resolve(DIR, 'hands.db'), dataDir: DIR, devWorkers: new DevVerifier(dev), verifier: new HttpVerifier(ver.url, st.hmac) });
  const http = new HandsHttp(api.url);
  return { ver, api, http, stop: async () => { await api.close(); await ver.close(); } };
}
async function control() {
  const cred = ROLE_CRED.owner; const account = (await addressForCredNumber(IDENTITY, cred)).address; const signer = seedKeySigner(IDENTITY, cred);
  return { account, sign: (m: string) => signControl(account, m, [signer]) as never, signDigest: (d: string) => signDigestHex(d, credSigningKeyHex(cred)) };
}
const agentCfg = async (st?: any) => ({ agentToken: token, agentAccount: await roleAddress('agent'), signFunding: (d: string) => signDigestHex(d, hd().getAccountSigningKey(0, IDENTITY, ROLE_CRED.agent).toString('hex')), control: await control(),
  ...(st ? { escrowKey: st.escrowKey, kem: { publicKey: Uint8Array.from(Buffer.from(st.kem.publicKey, 'hex')), secretKey: Uint8Array.from(Buffer.from(st.kem.secretKey, 'hex')) } } : {}) });

async function start() {
  if (existsSync(STATE)) throw new Error('a no-show run is already started: ' + STATE);
  const worker = await roleAddress('demoWorker1');
  const st: any = { kek: randomBytes(32).toString('hex'), hmac: randomBytes(24).toString('hex'), worker, startedAt: new Date().toISOString() };
  const b = await boot(st, [worker]);
  try {
    const agent = new AgentSide(b.http, await agentCfg() as never);
    st.escrowKey = agent.escrowKey; st.kem = { publicKey: hex(agent.kem.publicKey), secretKey: hex(agent.kem.secretKey) };
        const deadline = new Date(Date.now() + 12 * 60_000).toISOString();
    const r = await agent.hire({ question: 'No-show test: nobody will submit a proof for this task.', place: PLACE, radiusM: 300, wageMicro: '1000000', deadline });
    st.taskId = r.task.id; st.agentKey = (agent as any).keys.get(r.task.id); st.deadline = r.task.deadline;
    writeFileSync(STATE, JSON.stringify(st, null, 1));
    console.log('hired', st.taskId, 'deadline', st.deadline);
    let posted = false;
    for (let i = 0; i < 60 && !posted; i++) { await agent.advance(st.taskId); posted = !!(await b.http.get(`/tasks/${st.taskId}`)).task?.policy?.txs?.post; if (!posted) await sleep(3000); }
    if (!posted) throw new Error('post_task not finalized');
    const w = new WorkerSide(b.http, worker, newEdKey(), undefined as never, { accountKey: roleSigningKeyHex('demoWorker1') });
    await w.accept(st.taskId);
    let funded = false;
    for (let i = 0; i < 80 && !funded; i++) { await w.signPending(); await agent.advance(st.taskId); funded = (await agent.status(st.taskId)).status === 'escrow_funded'; if (!funded) await sleep(3000); }
    if (!funded) throw new Error('escrow not funded in time');
    const t = await agent.status(st.taskId); st.escrow = t.escrowAccount; st.fundedAt = new Date().toISOString();
    st.refundDueAt = new Date(Date.parse(st.deadline) + 24 * 3600_000).toISOString();
    writeFileSync(STATE, JSON.stringify(st, null, 1));
    console.log(JSON.stringify({ taskId: st.taskId, escrow: st.escrow, status: t.status, deadline: st.deadline, refundDueAt: st.refundDueAt, post: t.policy?.txs?.post?.hash, accept: t.policy?.txs?.accept?.hash, deploy: t.txs.deploy?.hash, fund: t.txs.fund?.hash }));
  } finally { await b.stop(); }
}

async function finish(wait: boolean) {
  const st = JSON.parse(readFileSync(STATE, 'utf8'));
  const due = Date.parse(st.refundDueAt);
  while (wait && Date.now() < due + 30_000) await sleep(Math.min(60_000, due + 30_000 - Date.now()));
  if (Date.now() < due) throw new Error(`not due yet: the contract allows the refund after ${st.refundDueAt}`);
  const b = await boot(st, [st.worker]);
  try {
    const agent = new AgentSide(b.http, await agentCfg(st) as never); agent.adopt(st.taskId, st.agentKey);
    const agentAcct = await roleAddress('agent'); const before = await getAccountState(agentAcct);
    const opened = await b.api.hands.sweepTimeouts();
    console.log('sweep opened', JSON.stringify(opened));
    let t: any;
    for (let i = 0; i < 80; i++) { await agent.advance(st.taskId).catch(e => console.log('advance', safeErr(e))); t = await agent.status(st.taskId); if (t.status === 'refunded') break; await sleep(3000); }
    if (t.status !== 'refunded') throw new Error('not refunded, status ' + t.status);
    const after = await getAccountState(agentAcct); const page = await agent.proofPage(st.taskId);
    const ev = { network: 'concordium-testnet', kind: 'no-show-refund', taskId: st.taskId, agentToken: token, escrow: st.escrow, worker: st.worker, startedAt: st.startedAt, deadline: st.deadline, refundDueAt: st.refundDueAt, finishedAt: new Date().toISOString(),
      txs: { post: t.policy?.txs?.post, accept: t.policy?.txs?.accept, escrowDeploy: t.txs.deploy, fund: t.txs.fund, attestRefund: t.policy?.txs?.attest ?? null, refund: t.txs.refund },
      refundSignerSet: page.chain?.refundSignerSet ?? null, sweepOpened: opened, agentEUDemoBeforeRefund: String(before.eudemoMicro), agentEUDemoAfterRefund: String(after.eudemoMicro),
      note: 'No proof was ever submitted. The contract refused attest_refund before deadline + 24 h (probe E13); after that the verifier attested and the agent plus both verifier keys signed the refund.' };
    const f = resolve(REPO_ROOT, `evidence/no-show-${new Date().toISOString().replace(/[:.]/g, '-')}.json`); writeFileSync(f, JSON.stringify(ev, null, 1)); console.log('evidence', f);
    console.log(JSON.stringify({ status: t.status, refund: t.txs.refund, attest: ev.txs.attestRefund, explorer: t.txs.refund ? EXPLORER_TX(t.txs.refund.hash) : null, balance: `${formatEUDemo(before.eudemoMicro)} -> ${formatEUDemo(after.eudemoMicro)}` }));
  } finally { await b.stop(); }
}

const mode = process.argv[2];
try { if (mode === 'start') await start(); else if (mode === 'finish') await finish(process.argv.includes('--wait')); else throw new Error('usage: no-show-live.ts start | finish [--wait]'); process.exit(0); } catch (e) { console.error(safeErr(e)); process.exit(1); }
