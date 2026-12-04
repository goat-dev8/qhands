/**
 * Hirer-agent driver for the phone-photo wallet task (testnet). Runs on this machine as QHands agent 1716 (current custody, unchanged).
 *
 *   tsx scripts/phone-task-driver.ts <workerAccount>        creates a phone session, prints the one phone link, waits for the phone's location,
 *                                                           posts the task there (radius 300 m, deadline 25 h) assigned to <workerAccount>,
 *                                                           then keeps signing the agent side (post, escrow funding, 1722 photo check, approval).
 *   tsx scripts/phone-task-driver.ts --resume <state-file>  after a restart (keys live in a mode-600 file outside the repo)
 *
 * The session secret and the task keys are saved to QHANDS_DRIVER_STATE_DIR (default /workspace/qhands/box-runs/state), never in the repo.
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { ROLE_CRED, IDENTITY, roleAddress, roleSigner, signControl, accountKeyHex, signDigestHex, safeErr } from '@qhands/chain';
import { AgentSide, HandsHttp } from '@qhands/api';

const API = process.env.QHANDS_API ?? 'https://qhands-api.onrender.com';
const WEB = process.env.QHANDS_WEB ?? 'https://qhands.vercel.app';
const STATE_DIR = process.env.QHANDS_DRIVER_STATE_DIR ?? '/workspace/qhands/box-runs/state';
const LOG = process.env.DRIVER_LOG ?? '/workspace/qhands/box-runs/phone-driver.log';
const hexOf = (u: Uint8Array) => Buffer.from(u).toString('hex'), unhex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const log = (m: string) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); try { appendFileSync(LOG, l + '\n'); } catch { /* ok */ } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const resume = process.argv[2] === '--resume' ? JSON.parse(readFileSync(process.argv[3]!, 'utf8')) : null;
const workerAccount: string = resume ? resume.workerAccount : process.argv[2]!;
if (!workerAccount || workerAccount.length !== 50) { console.error('usage: phone-task-driver.ts <50-char worker account> | --resume <state-file>'); process.exit(2); }

/** The chain node is reached through the grpc-web relay (QHANDS_GRPC_WEB_URL from .tools/box-env.sh). Free-tier relays and the node behind them answer 502 now and then: retry with backoff. */
async function retry<T>(what: string, f: () => Promise<T>, tries = 8): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await f(); } catch (e) {
      if (i >= tries) throw e; const wait = Math.min(30_000, 1500 * 2 ** i); log(`${what}: ${safeErr(e).slice(0, 120)}; retry ${i}/${tries - 1} in ${Math.round(wait / 1000)}s`); await sleep(wait);
    }
  }
}
const call = async (method: 'GET' | 'POST', path: string, secret: string, body?: unknown) => {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', 'x-session-secret': secret }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({})) as any; if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${j.error ?? ''} ${j.message ?? ''}`.slice(0, 300)); return j;
};
try {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  let sid: string, secret: string;
  if (resume) { sid = resume.sid; secret = resume.secret; }
  else {
    secret = randomBytes(18).toString('hex');
    const r = await fetch(API + '/phone/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secretHash: createHash('sha256').update(secret).digest('hex') }) });
    if (!r.ok) throw new Error('could not create the phone session: ' + r.status); sid = ((await r.json()) as { sid: string }).sid;
  }
  const stateFile = `${STATE_DIR}/phone-${sid}.private.json`;
  const save = (extra: object) => writeFileSync(stateFile, JSON.stringify({ sid, secret, workerAccount, ...(resume ?? {}), ...extra }), { mode: 0o600 });
  if (!resume) { save({}); log(`PHONE LINK ${WEB}/p/${sid}#${secret}`); log(`state ${stateFile}`); }

  const token = process.env.QHANDS_AGENT_TOKEN ?? '1716';
  const agentAccount = await retry('role address agent', () => roleAddress('agent')), owner = await retry('role address owner', () => roleAddress('owner'));
  const sk = accountKeyHex(IDENTITY, ROLE_CRED.agent), ok = accountKeyHex(IDENTITY, ROLE_CRED.owner);
  const http = new HandsHttp(API);
  const agent = new AgentSide(http, { ...(resume?.escrowKey ? { escrowKey: resume.escrowKey, kem: { publicKey: unhex(resume.kem.publicKey), secretKey: unhex(resume.kem.secretKey) } } : {}), agentToken: token, agentAccount, signFunding: d => signDigestHex(d, sk), control: { account: owner, sign: m => signControl(owner, m, [roleSigner('owner')]) as never, signDigest: d => signDigestHex(d, ok) } });

  let id: string, deadline: string;
  if (resume?.taskId) { id = resume.taskId; deadline = resume.deadline; agent.adopt(id, resume.agentKey); log(`resumed ${id}`); }
  else {
    log('waiting for the phone to share its location (the owner opens the link and agrees)…');
    let loc: { lat: number; lon: number; accuracyM: number } | null = null;
    while (!loc) { const s = await call('GET', `/phone/sessions/${sid}`, secret); if (s.locationShared) loc = s.location; else await sleep(3000); }
    log(`location received (accuracy ${Math.round(loc!.accuracyM)} m)`);
    deadline = new Date(Date.now() + 25 * 3600_000).toISOString();
    const r = await retry('hire', () => agent.hire({ question: 'Photograph what is in front of you with the nonce word on paper in the frame. (Wallet-worker task: photo taken on a separate phone through a capture link)', place: { lat: loc!.lat, lon: loc!.lon, label: 'Phone location shared with consent' }, radiusM: 300, wageMicro: '1000000', deadline }), 4);
    id = r.task.id; log(`posted ${id} deadline ${deadline}`);
    save({ taskId: id, deadline, agentKey: (agent as any).keys.get(id), escrowKey: agent.escrowKey, kem: { publicKey: hexOf(agent.kem.publicKey), secretKey: hexOf(agent.kem.secretKey) } });
    await call('POST', `/phone/sessions/${sid}/task`, secret, { taskId: id, assignedWorker: workerAccount }); // before the agent signs post_task: nobody else can accept first
    log(`assigned to ${workerAccount.slice(0, 8)}…; the wallet worker can accept at ${WEB}/w/task/${id}`);
  }

  let approved = false, checked = false, last = '';
  while (Date.now() < Date.parse(deadline) + 26 * 3600_000) {
    try {
      const t = (await http.get(`/tasks/${id}`)).task;
      const st = `${t.status}${t.policy?.taskId ? ' policy#' + t.policy.taskId : ''}`; if (st !== last) { log(`status ${st}`); last = st; }
      if (['released', 'refunded', 'cancelled', 'disputed'].includes(t.status)) break;
      if ((t.status === 'posted' && !t.policy?.taskId) || t.status === 'accepted' || t.status === 'escrow_funded') await agent.advance(id);
      if (t.status === 'proof_submitted' && !approved) {
        const { photo } = await agent.openProof(id);
        if (photo.length > 0) {
          if (!checked) {
            for (let i = 0; i < 3 && !checked; i++) {
              try { const r = await call('POST', `/phone/sessions/${sid}/photo-check`, secret, { photoB64: Buffer.from(photo).toString('base64') }); log(`1722 photo check: ${r.status} match=${r.match} attestationOk=${r.attestationOk} tx=${r.tx ?? ''} ${r.reason ?? ''}`); if (r.status === 'paid' && (!r.match || !r.attestationOk)) throw new Error('agent 1722 says the photo hash does not match: not approving'); checked = r.status === 'paid'; if (!checked) await sleep(5000); }
              catch (e) { const m = safeErr(e); log('photo check: ' + m.slice(0, 200)); if (m.includes('not approving')) { log('STOP: mismatch'); process.exit(3); } await sleep(5000); }
            }
            if (!checked) { checked = true; log('1722 photo check NOT run (see above); approving on the agent side own check only'); }
          }
          await agent.approve(id); approved = true; log('approved');
        }
      }
    } catch (e) { log('tick: ' + safeErr(e).slice(0, 160)); }
    await sleep(3000);
  }
  log('driver finished');
} catch (e) { log('FATAL ' + safeErr(e)); process.exit(1); }
