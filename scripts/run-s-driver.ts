/**
 * Hirer-agent driver for one phone-photo task with the agent owner's on-chain consent (testnet), as QHands agent 1716 with the hosted
 * control signer (the registry agentWallet, cred 10; the owner key is not used here).
 *
 *   tsx scripts/run-s-driver.ts <workerAccount> --consent [--wage 1.5]   wage above the cap: prints the phone link, waits for the phone's location,
 *        prints the /consent link for exactly this hire, waits for the consent tx (file <state>/consent-tx-<sid>.txt or --consent-tx <hash> on resume),
 *        then creates the task with consentTx (fund memo QHF1:<consent tx>) and keeps signing the agent side (post, funding, 1722 photo check, approval).
 *   tsx scripts/run-s-driver.ts <workerAccount> [--wage 0.5] [--label B1]  wage at or below the cap, no consent (used for the refusal runs).
 *   tsx scripts/run-s-driver.ts --resume <state-file> [--consent-tx <hash>]
 * Keys and the session secret go to QHANDS_DRIVER_STATE_DIR (mode 600, outside the repo).
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { ROLE_CRED, IDENTITY, roleAddress, roleSigner, signControl, accountKeyHex, signDigestHex, roleSigningKeyHex, safeErr, hireHumanQuestion, HOSTED_CONTROL_ROLE } from '@qhands/chain';
import { AgentSide, HandsHttp } from '@qhands/api';

const API = process.env.QHANDS_API ?? 'https://qhands-api.onrender.com';
const WEB = process.env.QHANDS_WEB ?? 'https://qhands.vercel.app';
const STATE_DIR = process.env.QHANDS_DRIVER_STATE_DIR ?? `${process.env.USERPROFILE ?? process.env.HOME}/qhands-runs/state`;
const args = process.argv.slice(2); const flag = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const resume = args[0] === '--resume' ? JSON.parse(readFileSync(args[1]!, 'utf8')) : null;
const label = resume?.label ?? flag('--label') ?? (args.includes('--consent') ? 'S' : 'B');
mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
const LOG = `${STATE_DIR}/run-${label}.log`;
const hexOf = (u: Uint8Array) => Buffer.from(u).toString('hex'), unhex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const log = (m: string) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); try { appendFileSync(LOG, l + '\n'); } catch { /* ok */ } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const workerAccount: string = resume ? resume.workerAccount : args[0]!;
const withConsent: boolean = resume ? !!resume.withConsent : args.includes('--consent');
const wageMicro = resume?.wageMicro ?? String(Math.round(Number(flag('--wage') ?? (withConsent ? '1.5' : '0.5')) * 1e6));
if (!workerAccount || workerAccount.length !== 50) { console.error('usage: run-s-driver.ts <50-char worker account> [--consent] [--wage n] [--label x] | --resume <state-file>'); process.exit(2); }
const QUESTION = 'Photograph the whey protein tub in front of you with this task\'s word handwritten on paper held next to it, so the brand, flavour and net weight and the word can be read in one photo.';

async function retry<T>(what: string, f: () => Promise<T>, tries = 8): Promise<T> {
  for (let i = 1; ; i++) { try { return await f(); } catch (e) { if (i >= tries) throw e; const w = Math.min(30_000, 1500 * 2 ** i); log(`${what}: ${safeErr(e).slice(0, 140)}; retry ${i} in ${Math.round(w / 1000)}s`); await sleep(w); } }
}
const call = async (method: 'GET' | 'POST', path: string, secret: string, body?: unknown) => {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', 'x-session-secret': secret }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({})) as any; if (!r.ok) throw Object.assign(new Error(`${method} ${path} -> ${r.status} ${j.error ?? ''} ${j.message ?? ''}`.slice(0, 400)), { body: j }); return j;
};
try {
  let sid: string, secret: string;
  if (resume) { sid = resume.sid; secret = resume.secret; }
  else {
    secret = randomBytes(18).toString('hex');
    const r = await fetch(API + '/phone/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secretHash: createHash('sha256').update(secret).digest('hex') }) });
    if (!r.ok) throw new Error('could not create the phone session: ' + r.status); sid = ((await r.json()) as { sid: string }).sid;
  }
  const stateFile = `${STATE_DIR}/run-${label}-${sid}.private.json`;
  let st: any = { sid, secret, workerAccount, withConsent, wageMicro, label, ...(resume ?? {}) };
  const save = (extra: object) => { st = { ...st, ...extra }; writeFileSync(stateFile, JSON.stringify(st), { mode: 0o600 }); };
  if (!resume) { save({}); log(`[${label}] PHONE LINK ${WEB}/p/${sid}#${secret}`); log(`state ${stateFile}`); }

  const token = process.env.QHANDS_AGENT_TOKEN ?? '1716';
  const agentAccount = await retry('role address agent', () => roleAddress('agent'));
  const controlAccount = await retry('role address control', () => roleAddress(HOSTED_CONTROL_ROLE));
  const sk = accountKeyHex(IDENTITY, ROLE_CRED.agent), ck = roleSigningKeyHex(HOSTED_CONTROL_ROLE), cs = roleSigner(HOSTED_CONTROL_ROLE);
  const http = new HandsHttp(API);
  const agent = new AgentSide(http, { ...(st.escrowKey ? { escrowKey: st.escrowKey, kem: { publicKey: unhex(st.kem.publicKey), secretKey: unhex(st.kem.secretKey) } } : {}), agentToken: token, agentAccount,
    signFunding: d => signDigestHex(d, sk), control: { account: controlAccount, sign: m => signControl(controlAccount, m, [cs]) as never, signDigest: d => signDigestHex(d, ck) } });

  let id: string, deadline: string;
  if (st.taskId) { id = st.taskId; deadline = st.deadline; agent.adopt(id, st.agentKey); log(`resumed ${id}`); }
  else {
    if (!st.loc) {
      log('waiting for the phone to share its location…');
      let loc: any = null; while (!loc) { const s = await call('GET', `/phone/sessions/${sid}`, secret); if (s.locationShared) loc = s.location; else await sleep(3000); }
      deadline = new Date(Math.floor((Date.now() + 25 * 3600_000) / 1000) * 1000).toISOString();
      save({ loc: { lat: loc.lat, lon: loc.lon }, deadline }); log(`location received (accuracy ${Math.round(loc.accuracyM)} m)`);
    }
    deadline = st.deadline;
    const hire = { question: QUESTION, place: { lat: st.loc.lat, lon: st.loc.lon, label: 'whey protein tub (home)' }, radiusM: 50, wageMicro, deadline, agentClient: 'run-s-driver', agentModel: 'none (scripted driver)' };
    let consentTx: string | undefined;
    if (withConsent) {
      const q = hireHumanQuestion({ agentToken: token, question: hire.question, place: hire.place, radiusM: hire.radiusM, wageMicro, deadline });
      const link = `${WEB}/consent#${Buffer.from(JSON.stringify(q)).toString('base64url')}`;
      save({ consentQuestion: q }); log(`[${label}] CONSENT LINK ${link}`);
      const txFile = `${STATE_DIR}/consent-tx-${sid}.txt`; consentTx = flag('--consent-tx') ?? st.consentTx;
      if (!consentTx) log(`waiting for the consent tx in ${txFile} (or resume with --consent-tx <hash>)…`);
      while (!consentTx) { if (existsSync(txFile)) consentTx = readFileSync(txFile, 'utf8').trim().toLowerCase(); else await sleep(3000); }
      save({ consentTx }); log(`consent tx ${consentTx}`);
    }
    const r = await retry('hire', () => agent.hire({ ...hire, ...(consentTx ? { consentTx } : {}) }), 3);
    id = r.task.id; log(`posted ${id} deadline ${deadline}${consentTx ? ' consent ' + consentTx.slice(0, 10) : ''}`);
    save({ taskId: id, agentKey: (agent as any).keys.get(id), escrowKey: agent.escrowKey, kem: { publicKey: hexOf(agent.kem.publicKey), secretKey: hexOf(agent.kem.secretKey) } });
    await call('POST', `/phone/sessions/${sid}/task`, secret, { taskId: id, assignedWorker: workerAccount });
    log(`[${label}] WORKER TASK ${WEB}/w/task/${id}  (assigned to ${workerAccount.slice(0, 8)}…)`);
  }

  let approved = false, checked = false, last = '';
  while (Date.now() < Date.parse(deadline) + 26 * 3600_000) {
    try {
      const t = (await http.get(`/tasks/${id}`)).task;
      const s = `${t.status}${t.policy?.taskId ? ' policy#' + t.policy.taskId : ''}`; if (s !== last) { log(`status ${s}`); last = s; }
      if (['released', 'refunded', 'cancelled', 'disputed'].includes(t.status)) { log(`[${label}] PROOF ${WEB}/proof/${id}`); break; }
      if ((t.status === 'posted' && !t.policy?.taskId) || t.status === 'accepted' || t.status === 'escrow_funded') await agent.advance(id);
      if (t.status === 'proof_submitted' && !approved) {
        const { photo } = await agent.openProof(id);
        if (photo.length > 0 && !checked) {
          try { const c = await call('POST', `/phone/sessions/${sid}/photo-check`, secret, { photoB64: Buffer.from(photo).toString('base64') }); log(`1722 photo check: ${c.status} match=${c.match} attestationOk=${c.attestationOk} x402 tx=${c.tx ?? ''}`); checked = c.status === 'paid'; if (!checked) { await sleep(5000); continue; } }
          catch (e: any) {
            const m = safeErr(e); log('photo check: ' + m.slice(0, 300));
            if (m.includes('photo_binding_failed')) { log(`[${label}] REFUSED (no x402 payment, no approval): ${(e.body?.binding ?? []).filter((x: any) => !x.ok).map((x: any) => `${x.label}${x.detail ? ': ' + x.detail : ''}`).join('; ')}`); log(`[${label}] PROOF ${WEB}/proof/${id}`); process.exit(3); }
            await sleep(5000); continue;
          }
          await agent.approve(id); approved = true; log('approved (release follows from the verifiers)');
        }
      }
    } catch (e) { log('tick: ' + safeErr(e).slice(0, 200)); }
    await sleep(3000);
  }
  log('driver finished');
} catch (e) { log('FATAL ' + safeErr(e)); process.exit(1); }
