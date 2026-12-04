import { resolve } from 'node:path';
import { ROLE_CRED, IDENTITY, CredentialIndexAllocator, SponsorBudget, newEdKey, seedKeySigner, addressForCredNumber, sponsorAccount, getAccountState, safeErr, REPO_ROOT, formatEUDemo } from '@qhands/chain';
import { Evidence } from './lib/evidence.js';
import { runE8, runE9, runE10, runE11 } from './lib/e8-e9.js';
import { runE12, runE13, runE14 } from './lib/e12-e13.js';
import { runEscrowProbes, runRefundProbe, runAnchorProbe, type World } from './lib/escrow-probes.js';

const only = process.argv.slice(2); // optional filter: E1-E7 E8 E9 E10 E11 (default: all)
const ev = new Evidence(resolve(REPO_ROOT, 'evidence'));
try {
  const sponsor = await sponsorAccount();
  const s0 = await getAccountState(sponsor.address);
  ev.meta.sponsorAddress = sponsor.address; ev.meta.sponsorCcdBefore = s0.ccdMicro.toString();
  const agentCred = Number(process.env.HANDS_AGENT_CRED ?? ROLE_CRED.agent);
  const agent = await addressForCredNumber(IDENTITY, agentCred);
  ev.meta.agentFundingAccount = agent.address;
  const w: World = {
    allocator: new CredentialIndexAllocator(),
    agentAccount: agent.address, agentSigner: seedKeySigner(IDENTITY, agentCred),
    ctx: { budget: new SponsorBudget({ inMemory: true }), agentId: 'e-run-agent', workerId: 'e-run-worker' },
    keys: { agent: newEdKey(), worker: newEdKey() },
  };
  const want = (id: string) => only.length === 0 || only.includes(id);
  if (want('E1-E7')) { await runEscrowProbes(ev, w); await runRefundProbe(ev, w); await runAnchorProbe(ev, w); }
  const shared: { taskId?: string; stop?: () => Promise<void> } = {};
  try {
    if (want('E8')) await runE8(ev, w, shared);
    if (only.includes('E12')) await runE12(ev, w, shared);
    if (only.includes('E13')) await runE13(ev, w);
    if (only.includes('E14')) await runE14(ev, w);
    if (want('E9')) await runE9(ev, w, shared);
    if (want('E10')) await runE10(ev, w);
    if (want('E11')) await runE11(ev, w);
  } finally { await shared.stop?.().catch(() => undefined); }
  const s1 = await getAccountState(sponsor.address);
  ev.meta.sponsorCcdAfter = s1.ccdMicro.toString();
  ev.meta.sponsorCcdSpentMicro = (s0.ccdMicro - s1.ccdMicro).toString();
  ev.meta.agentEUDemoAfter = formatEUDemo((await getAccountState(agent.address)).eudemoMicro);
} catch (e) { console.log('HARNESS FAILURE', safeErr(e)); ev.meta.harnessFailure = safeErr(e); }
ev.flush();
console.log('evidence written:', ev.file);
process.exit(0);
