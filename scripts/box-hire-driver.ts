/**
 * Posts a real TEAM DEMO task on the hosted API as the QHands agent (1716) from this machine, with a long window, and keeps signing the agent side
 * (post_task, escrow funding, approval of a valid proof) until the task ends. Same protocol the MCP server and the demo autopilot use.
 * usage: tsx scripts/box-hire-driver.ts <lat> <lon> <deadlineMinutes> [label]
 */
import { ROLE_CRED, IDENTITY, roleAddress, roleSigner, signControl, accountKeyHex, signDigestHex, safeErr } from '@qhands/chain';
import { AgentSide, HandsHttp } from '@qhands/api';
import { appendFileSync } from 'node:fs';

const API = process.env.QHANDS_API ?? 'https://qhands-api.onrender.com';
const [lat, lon, mins] = [Number(process.argv[2]), Number(process.argv[3]), Number(process.argv[4] ?? 240)];
const label = process.argv[5] ?? 'TEAM DEMO';
const LOG = process.env.DRIVER_LOG ?? '/workspace/qhands/box-runs/driver.log';
const log = (m: string) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); try { appendFileSync(LOG, l + '\n'); } catch { /* ok */ } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
try {
  const token = process.env.QHANDS_AGENT_TOKEN ?? '1716';
  const agentAccount = await roleAddress('agent'), owner = await roleAddress('owner');
  const sk = accountKeyHex(IDENTITY, ROLE_CRED.agent), ok = accountKeyHex(IDENTITY, ROLE_CRED.owner);
  const http = new HandsHttp(API);
  const agent = new AgentSide(http, { agentToken: token, agentAccount, signFunding: d => signDigestHex(d, sk), control: { account: owner, sign: m => signControl(owner, m, [roleSigner('owner')]) as never, signDigest: d => signDigestHex(d, ok) } });
  const deadline = new Date(Date.now() + mins * 60_000).toISOString();
  const r = await agent.hire({ question: 'Photograph what is in front of you with the nonce word in the frame. (TEAM DEMO task, real run with a wallet account)', place: { lat, lon, label }, radiusM: 300, wageMicro: '1000000', deadline });
  const id = r.task.id; log(`posted ${id} deadline ${deadline}`);
  let approved = false, last = '';
  while (Date.now() < Date.parse(deadline) + 3600_000) {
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
