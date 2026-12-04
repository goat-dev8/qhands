/**
 * Posts a real TEAM DEMO task on the hosted API as the QHands agent (1716) from this machine, with a long window, and keeps signing the agent side
 * (post_task, escrow funding, approval of a valid proof) until the task ends. Same protocol the MCP server and the demo autopilot use.
 * usage: tsx scripts/box-hire-driver.ts <lat> <lon> <deadlineMinutes> [label]
 *        tsx scripts/box-hire-driver.ts --resume <state-file>
 * The agent's escrow key, KEM key and task key are saved to a mode-600 file OUTSIDE the repo (QHANDS_DRIVER_STATE_DIR) so the run survives a restart; without them
 * a task can never be refunded or approved (the 4-key escrow needs the agent's own key). The driver runs until deadline + 26 h so a no-proof refund (deadline + 24 h) is signed too.
 */
import { ROLE_CRED, IDENTITY, roleAddress, roleSigner, signControl, accountKeyHex, signDigestHex, safeErr } from '@qhands/chain';
import { AgentSide, HandsHttp } from '@qhands/api';
import { appendFileSync, writeFileSync, readFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

const API = process.env.QHANDS_API ?? 'https://qhands-api.onrender.com';
const resume = process.argv[2] === '--resume' ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : null;
const [lat, lon, mins] = resume ? [0, 0, 0] : [Number(process.argv[2]), Number(process.argv[3]), Number(process.argv[4] ?? 240)];
const label = process.argv[5] ?? 'TEAM DEMO';
const STATE_DIR = process.env.QHANDS_DRIVER_STATE_DIR ?? '/workspace/qhands/box-runs/state';
const hexOf = (u: Uint8Array) => Buffer.from(u).toString('hex'), unhex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const LOG = process.env.DRIVER_LOG ?? '/workspace/qhands/box-runs/driver.log';
const log = (m: string) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); try { appendFileSync(LOG, l + '\n'); } catch { /* ok */ } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
try {
  const token = process.env.QHANDS_AGENT_TOKEN ?? '1716';
  const agentAccount = await roleAddress('agent'), owner = await roleAddress('owner');
  const sk = accountKeyHex(IDENTITY, ROLE_CRED.agent), ok = accountKeyHex(IDENTITY, ROLE_CRED.owner);
  const http = new HandsHttp(API);
  const agent = new AgentSide(http, { ...(resume ? { escrowKey: resume.escrowKey, kem: { publicKey: unhex(resume.kem.publicKey), secretKey: unhex(resume.kem.secretKey) } } : {}), agentToken: token, agentAccount, signFunding: d => signDigestHex(d, sk), control: { account: owner, sign: m => signControl(owner, m, [roleSigner('owner')]) as never, signDigest: d => signDigestHex(d, ok) } });
  let id: string, deadline: string;
  if (resume) { id = resume.taskId; deadline = resume.deadline; agent.adopt(id, resume.agentKey); log(`resumed ${id}`); }
  else {
    deadline = new Date(Date.now() + mins * 60_000).toISOString();
    const r = await agent.hire({ question: 'Photograph what is in front of you with the nonce word in the frame. (TEAM DEMO task, real run with a wallet account)', place: { lat, lon, label }, radiusM: 300, wageMicro: '1000000', deadline });
    id = r.task.id; log(`posted ${id} deadline ${deadline}`);
    mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 }); const f = `${STATE_DIR}/${id}.private.json`;
    writeFileSync(f, JSON.stringify({ taskId: id, deadline, agentKey: (agent as any).keys.get(id), escrowKey: agent.escrowKey, kem: { publicKey: hexOf(agent.kem.publicKey), secretKey: hexOf(agent.kem.secretKey) } }), { mode: 0o600 }); try { chmodSync(f, 0o600); } catch { /* ok */ }
    log(`state saved to ${f} (mode 600, outside the repo)`);
  }
  let approved = false, last = '';
  while (Date.now() < Date.parse(deadline) + 26 * 3600_000) {
    try {
      const t = (await http.get(`/tasks/${id}`)).task;
      const st = `${t.status}${t.policy?.taskId ? ' policy#' + t.policy.taskId : ''}`; if (st !== last) { log(`status ${st}`); last = st; }
      if (['released', 'refunded', 'cancelled', 'disputed'].includes(t.status)) break;
      if ((t.status === 'posted' && !t.policy?.taskId) || t.status === 'accepted' || t.status === 'escrow_funded') await agent.advance(id);
      if (t.status === 'proof_submitted' && !approved) { const { photo } = await agent.openProof(id); if (photo.length > 0) { await agent.approve(id); approved = true; log('approved'); } }
    } catch (e) { log('tick: ' + safeErr(e).slice(0, 160)); }
    await sleep(3000);
  }
  log('driver finished');
} catch (e) { log('FATAL ' + safeErr(e)); process.exit(1); }
