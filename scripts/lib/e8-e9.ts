import { readFileSync, mkdirSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  REPO_ROOT, ROLE_CRED, IDENTITY, roleAddress, roleSigningKeyHex, credSigningKeyHex, getAccountState, readSignerSet, payEUDemo, RecipientNotAllowListed, addressForCredNumber, checkBadge, formatEUDemo, safeErr,
  signDigestHex, hd, getClient, sponsorAccount, newEdKey, seedKeySigner, signControl, prepareTaskEscrow, verifyEscrowPayload, submitTaskEscrow, type PreparedEscrow,
} from '@qhands/chain';
import * as sdk from '@concordium/web-sdk';
import { hybridVerify } from '@qhands/receipt';
import { startServer, AgentSide, WorkerSide, HandsHttp, DevVerifier, ApiError, Hands, TaskBook, createApp, createRealChain, loadOrCreateServiceKeys } from '@qhands/api';
import { startMcpHttp } from '@qhands/mcp';
import { startVerifier, KeyStore, VerifierCore, createRealPolicyClient, createRealV1Port } from '@qhands/verifier';
import { HttpVerifier } from '@qhands/api';
import type { Evidence } from './evidence.js';
import type { World } from './escrow-probes.js';

const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Test place (fixed coordinates, no real venue)' };
/**
 * The gowe QHands agent token in the CIS-8004 registry. None exists until the user approves registration (scripts/register-agent.ts, dry-run only).
 * Set QHANDS_AGENT_TOKEN or config/deployment.json `agentToken` after registration. Without it, live agent-gated probes are BLOCKED-ON-REGISTRATION.
 */
function deployedAgentToken(): string { try { return JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8')).agentToken ?? ''; } catch { return ''; } }
export const GATE_TOKEN = process.env.QHANDS_AGENT_TOKEN ?? deployedAgentToken();
export const BLOCKED_ON_REGISTRATION = "BLOCKED-ON-REGISTRATION: no QHands agent token is registered for the gowe owner account yet (registration waits for the user's yes)";
/** The account whose key controls the gate token in the registry: the gowe owner account (role `owner`). The key is derived from the seed at run time and never printed. */
const GATE_CONTROL_CRED = Number(process.env.HANDS_GATE_CONTROL_CRED ?? ROLE_CRED.owner);
const gateControl = async () => {
  const account = (await addressForCredNumber(IDENTITY, GATE_CONTROL_CRED)).address; const signer = seedKeySigner(IDENTITY, GATE_CONTROL_CRED);
  return { account, sign: (m: string) => signControl(account, m, [signer]) as never, signDigest: (d: string) => signDigestHex(d, credSigningKeyHex(GATE_CONTROL_CRED)) };
};
/** E8 only needs the worker's PAYOUT account (the escrow key signs, not the account key). A partial run reuses the one E5 created earlier, so no new identity is spent. */
function workerAccountFor(w: World): string {
  if (w.worker) return w.worker.address;
  const dir = resolve(REPO_ROOT, 'evidence');
  for (const f of readdirSync(dir).filter(x => /^m1-run-/.test(x)).sort().reverse()) {
    const j = JSON.parse(readFileSync(resolve(dir, f), 'utf8')); const a = j.probes.find((x: any) => x.id === 'E5')?.detail?.workerAccount;
    if (a) return a as string;
  }
  throw new Error('no E5 worker account available (run E5 first)');
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const text = (r: any) => (r.content as any[]).filter(c => c.type === 'text').map(c => c.text).join('\n');

export async function runE8(ev: Evidence, w: World, shared: { taskId?: string; apiUrl?: string; stop?: () => Promise<void> }): Promise<void> {
  await ev.probe('E8', 'Full loop: MCP client hires, scripted worker accepts and submits a proof photo, agent approves, wage lands, receipt anchored, replay is all checks', 'An MCP client calls hire_human; a worker with 0 CCD accepts and submits a sealed photo from fixtures/; approve releases the wage with verifierA+verifierB+worker; a hybrid receipt is anchored; /replay recomputes every line.', async p => {
    const workerAddress = process.env.HANDS_E8_WORKER_ROLE === 'legacy' ? workerAccountFor(w) : await roleAddress('demoWorker1'); // TEAM DEMO worker, gowe seed role (cred 6)
    const dbDir = resolve(REPO_ROOT, 'data'); mkdirSync(dbDir, { recursive: true });
    const workerKey = newEdKey();
    const kek = randomBytes(32).toString('hex'), hmacSecret = randomBytes(24).toString('hex'); // fresh per run, never printed
    const keyFile = resolve(dbDir, `e8-verifier-${Date.now()}.private.json`), dbFile = resolve(dbDir, `e8-${Date.now()}.db`);
    const ver = await startVerifier({ port: 0, kek, hmacSecret, keyFile, opts: { requirePolicyAttest: true, policy: createRealPolicyClient(), v1: createRealV1Port(), allowDevWorkerRecords: true } });
    const api = await startServer(0, { dbFile, devWorkers: new DevVerifier([workerAddress]), verifier: new HttpVerifier(ver.url, hmacSecret) });
    const http = new HandsHttp(api.url);
    const agent = new AgentSide(http, { agentToken: GATE_TOKEN, agentAccount: w.agentAccount, signFunding: (d: string) => signDigestHex(d, hd().getAccountSigningKey(0, IDENTITY, Number(process.env.HANDS_AGENT_CRED ?? ROLE_CRED.agent)).toString('hex')), control: await gateControl() });
    const mcp = await startMcpHttp({ port: 0, agent, http });
    const client = new Client({ name: 'e8-mcp-client', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url)));
    shared.stop = async () => { await client.close().catch(() => undefined); await mcp.close(); await api.close(); await ver.close(); };
    try {
      p.detail.apiUrl = api.url; p.detail.verifierUrl = ver.url; p.detail.controlAccount = (await gateControl()).account; p.detail.mcpUrl = mcp.url; p.detail.gateToken = GATE_TOKEN;
      const tools = (await client.listTools()).tools.map(t => t.name).sort();
      p.check('MCP client sees the 5 tools', tools.join(',') === 'approve,hire_human,receipt,reject,task_status', tools);
      const wBefore = await getAccountState(workerAddress);
      const agentBefore = await getAccountState(w.agentAccount);

      // ---- agent hires
      const hired: any = await client.callTool({ name: 'hire_human', arguments: { question: 'Is the shop open right now? Photograph the door sign.', place: PLACE, radius_m: 300, wage_eudemo: 1.0, deadline_minutes: 90 } });
      p.check('hire_human accepted by the agent gate (valid badge)', !hired.isError, text(hired).slice(0, 300));
      const taskId = hired.structuredContent?.taskId as string; shared.taskId = taskId; p.detail.taskId = taskId; p.detail.hireText = text(hired);
      const who = await http.get(`/tasks/${taskId}/who`);
      p.detail.who = { token: who.agentToken, owner: who.ownerAccount, badge: who.badge.state, cardHashMatch: who.cardHashMatch, registryAgeDays: who.registryAgeDays, history: who.history };
      p.check('who: badge valid, card hash matches the chain, owner known', who.badge.state === 'valid' && who.cardHashMatch === true && !!who.ownerAccount, p.detail.who);

      // ---- worker accepts and signs the escrow deployment, agent side signs through the MCP background driver / task_status
      const worker = new WorkerSide(http, workerAddress, workerKey, undefined as never, { accountKey: roleSigningKeyHex('demoWorker1') });
      // post_task is sent by the agent side (MCP background driver) and must be finalized on the policy contract before a worker can accept
      let posted = false;
      for (let i = 0; i < 60 && !posted; i++) { await client.callTool({ name: 'task_status', arguments: { task_id: taskId } }); posted = !!(await http.get(`/tasks/${taskId}`)).task?.policy?.txs?.post; if (!posted) await sleep(2000); }
      p.check('post_task finalized on the policy contract before accept', posted);
      const nearby = await http.get(`/tasks/nearby?lat=${PLACE.lat}&lon=${PLACE.lon}`);
      p.check('task is listed for nearby workers', nearby.tasks.some((t: any) => t.id === taskId));
      const acc = await worker.accept(taskId);
      p.detail.escrow = acc.escrowAccount; p.detail.verification = acc.verification;
      p.check('worker verification is labelled DEV_DEMO (demo worker record), not a verified identity', /^DEV/.test(acc.verification.level), acc.verification);
      let funded = false;
      for (let i = 0; i < 60 && !funded; i++) {
        await worker.signPending();
        const st: any = await client.callTool({ name: 'task_status', arguments: { task_id: taskId } });
        funded = st.structuredContent?.status === 'escrow_funded';
        if (st.isError) throw new Error('task_status error: ' + text(st).slice(0, 300));
        if (!funded) await sleep(2000);
      }
      p.check('wage locked on chain: task reached escrow_funded', funded);
      const afterFund = await http.get(`/tasks/${taskId}`);
      {
        const vkeys = new KeyStore(Buffer.from(kek, 'hex'), keyFile).getOrCreate(taskId);
        const rawKeyFile = readFileSync(keyFile, 'utf8'), rawDb = readFileSync(dbFile).toString('latin1');
        const secrets = [vkeys.a.signingKey, vkeys.b.signingKey];
        p.check('verifier private keys exist only in the verifier key file, encrypted: no plaintext key in that file', secrets.every(k => !rawKeyFile.includes(k)));
        p.check('the API task book (sqlite file) contains no verifier private key', secrets.every(k => !rawDb.includes(k)) && !rawDb.includes('verifier_keys'));
        p.detail.verifierKeysAtRest = 'AES-256-GCM, KEK from env, entry bound to task id';
      }
      for (const [k, label] of [['deploy', 'escrow account created (4 keys, threshold 3)'], ['fund', 'wage locked in escrow']] as const) {
        const h = afterFund.task.txs[k]?.hash; if (h) await p.hash(label, h);
      }

      // ---- E9a inside the loop: refusals before any chain tx
      const sp = await sponsorAccount();
      const spBefore = (await getAccountState(sp.address)).ccdMicro;
      const nonceBefore = (await getClient().getNextAccountNonce(sdk.AccountAddress.fromBase58(afterFund.task.escrowAccount))).nonce.toString();
      const photo = new Uint8Array(readFileSync(resolve(REPO_ROOT, 'fixtures/proof-photo.png')));
      const kemHex = Buffer.from(agent.kem.publicKey).toString('hex');
      const refusals: Record<string, unknown> = {};
      const tryProof = async (name: string, over: Record<string, unknown>, nonceWord?: string) => {
        try { await worker.submitProof(photo, kemHex, { capturedAt: new Date().toISOString(), lat: PLACE.lat + 0.0001, lon: PLACE.lon, dwellSeconds: 60, ...over, ...(nonceWord ? { nonceWord } : {}) } as never); refusals[name] = 'ACCEPTED'; }
        catch (e: any) { refusals[name] = e instanceof ApiError ? { status: e.status, error: e.body.error, chainTxSent: e.body.chainTxSent } : safeErr(e); }
      };
      await tryProof('wrong_nonce', {}, 'amber-falcon-0000');
      await tryProof('out_of_radius', { lat: PLACE.lat + 0.05 });
      await tryProof('too_short_dwell', { dwellSeconds: 2 });
      await tryProof('future_capture', { capturedAt: new Date(Date.now() + 5 * 3600_000).toISOString() });
      const spAfter = (await getAccountState(sp.address)).ccdMicro;
      const nonceAfter = (await getClient().getNextAccountNonce(sdk.AccountAddress.fromBase58(afterFund.task.escrowAccount))).nonce.toString();
      const status2 = (await http.get(`/tasks/${taskId}`)).task.status;
      p.detail.refusals = { ...refusals, sponsorCcdBefore: spBefore.toString(), sponsorCcdAfter: spAfter.toString(), escrowNonceBefore: nonceBefore, escrowNonceAfter: nonceAfter, statusAfter: status2 };
      p.check('wrong nonce refused with a plain code and chainTxSent=false', (refusals.wrong_nonce as any)?.error === 'proof_wrong_nonce' && (refusals.wrong_nonce as any)?.chainTxSent === false, refusals.wrong_nonce);
      p.check('out-of-radius, short-dwell and future-dated captures refused, no chain tx', (refusals.out_of_radius as any)?.error === 'proof_out_of_radius' && (refusals.too_short_dwell as any)?.error === 'proof_dwell_too_short' && (refusals.future_capture as any)?.error === 'proof_capture_in_future', refusals);
      p.check('no CCD left the sponsor during the refusals', spBefore === spAfter, { spBefore: spBefore.toString(), spAfter: spAfter.toString() });
      p.check('escrow nonce unchanged (no transaction was sent) and task still escrow_funded', nonceBefore === nonceAfter && status2 === 'escrow_funded');

      // ---- the real proof
      const sub = await worker.submitProof(photo, kemHex, { capturedAt: new Date().toISOString(), lat: PLACE.lat + 0.0001, lon: PLACE.lon, dwellSeconds: 60 });
      p.check('valid proof accepted: proof_submitted', sub.task.status === 'proof_submitted', sub.task.status);
      const st2: any = await client.callTool({ name: 'task_status', arguments: { task_id: taskId } });
      const img = (st2.content as any[]).find(c => c.type === 'image');
      p.check('agent got the photo decrypted locally (image block equals the fixture)', !!img && Buffer.from(img.data, 'base64').equals(Buffer.from(photo)));

      // ---- approve while the worker signs the release
      let stopLoop = false;
      const loop = (async () => { while (!stopLoop) { await worker.signPending({ expectRelease: { escrow: afterFund.task.escrowAccount, micro: '1000000' } }).catch(() => undefined); await sleep(1500); } })();
      const appr: any = await client.callTool({ name: 'approve', arguments: { task_id: taskId } });
      stopLoop = true; await loop;
      p.detail.approveText = text(appr);
      p.check('approve returned status released', appr.structuredContent?.status === 'released', appr.structuredContent);
      const fin = (await http.get(`/tasks/${taskId}`)).task;
      for (const [k, label] of [['release', 'release 1.0 EUDemo escrow -> worker (verifierA + verifierB + worker)'], ['anchor', 'anchor hybrid receipt hash (RegisterData)']] as const) {
        const h = fin.txs[k]?.hash; p.check(`task has a ${k} tx`, !!h); if (h) await p.hash(label, h);
      }
      p.detail.links = Object.fromEntries(Object.entries(fin.txs).filter(([, v]) => v).map(([k, v]: any) => [k, v.explorer]));
      p.check('approve text carries explorer links', /ccdexplorer\.io\/testnet\/transaction\/[0-9a-f]{64}/.test(text(appr)));

      // ---- chain verification of the outcome
      const wAfter = await getAccountState(workerAddress);
      p.detail.worker = { eudemoBefore: formatEUDemo(wBefore.eudemoMicro), eudemoAfter: formatEUDemo(wAfter.eudemoMicro), ccdBefore: wBefore.ccdMicro.toString(), ccdAfter: wAfter.ccdMicro.toString() };
      p.check('the wage landed: worker +1.0 EUDemo', wAfter.eudemoMicro - wBefore.eudemoMicro === 1_000_000n, p.detail.worker);
      p.check('worker held 0 CCD throughout', wBefore.ccdMicro === 0n && wAfter.ccdMicro === 0n);
      const agentAfter = await getAccountState(w.agentAccount);
      p.check('agent account paid exactly the wage (1.0 EUDemo) and no CCD (fees sponsored)', agentBefore.eudemoMicro - agentAfter.eudemoMicro === 1_000_000n && agentAfter.ccdMicro === agentBefore.ccdMicro, { before: formatEUDemo(agentBefore.eudemoMicro), after: formatEUDemo(agentAfter.eudemoMicro) });
      const ss = await readSignerSet(fin.txs.release.hash); p.detail.releaseSignerSet = ss;
      p.check('chain-read release signer set is keys 1,2,3 (worker, verifierA, verifierB)', ss?.senderKeyIndexes.join(',') === '1,2,3', ss);

      // ---- receipt tool + proof page
      const rc: any = await client.callTool({ name: 'receipt', arguments: { task_id: taskId } });
      p.detail.receiptText = text(rc);
      p.check('receipt tool: signatures valid, anchor matches, bogus control rejected', /both valid/.test(text(rc)) && /anchor matches receipt hash: true/.test(text(rc)) && /Bogus-hash control rejected: true/.test(text(rc)), text(rc).slice(0, 600));
      const page = await http.get(`/proof/${taskId}`);
      p.check('GET /proof/:id verifies the hybrid receipt with the pinned PQ key', hybridVerify(page.receipt.envelope, { mldsa65PkSha256: page.receipt.pqKeyHashPinned }));
      p.check('GET /proof/:id anchor readback matches and bogus hash control does not', page.chain?.anchor?.matches === true && page.chain?.bogusHashControl?.pass === true, page.chain);
      p.detail.receiptSha256 = page.hashes.receiptSha256;

      // ---- replay
      const day = new Date().toISOString().slice(0, 10);
      const rep = await http.get(`/replay?agent=${GATE_TOKEN}&date=${day}`);
      const mine = rep.tasks.find((t: any) => t.taskId === taskId);
      p.detail.replay = { date: day, lines: mine?.lines.map((l: any) => ({ ok: l.ok, check: l.check })) };
      p.check('replay returns ok for every line of this task', !!mine && mine.lines.length >= 9 && mine.lines.every((l: any) => l.ok), mine?.lines.filter((l: any) => !l.ok));
      const stats = await http.get(`/tasks/${taskId}/who`);
      p.detail.historyAfter = stats.history;
    } finally { /* keep servers up for E9 */ }
  });
}

export async function runE9(ev: Evidence, w: World, shared: { stop?: () => Promise<void> }): Promise<void> {
  await ev.probe('E9', 'Refusals: wrong nonce (before any chain tx, see E8), non-allow-listed recipient, invalid or unknown agent token', 'Refusals are enforced and cost nothing: no sponsor fee is burnt for any of them.', async p => {
    const sp = await sponsorAccount();
    const spBefore = (await getAccountState(sp.address)).ccdMicro;

    // (b) non-allow-listed recipient blocked by the pre-check
    const cred200 = await addressForCredNumber(IDENTITY, 200);
    const st = await getAccountState(cred200.address);
    p.detail.unlistedRecipient = { address: cred200.address, exists: st.exists, allowListed: st.allowListed };
    if (!st.exists || st.allowListed) { p.check('test recipient is an existing, non-allow-listed account', false, p.detail.unlistedRecipient); }
    else {
      const nonceBefore = (await getClient().getNextAccountNonce(sdk.AccountAddress.fromBase58(w.agentAccount))).nonce.toString();
      let blocked = false, msg = '';
      try { await payEUDemo({ sender: w.agentAccount, recipient: cred200.address, micro: 10_000n, signers: [w.agentSigner] }, w.ctx); } catch (e) { blocked = e instanceof RecipientNotAllowListed; msg = (e as Error).message; }
      const nonceAfter = (await getClient().getNextAccountNonce(sdk.AccountAddress.fromBase58(w.agentAccount))).nonce.toString();
      p.detail.preCheck = { blocked, message: msg, senderNonceBefore: nonceBefore, senderNonceAfter: nonceAfter };
      p.check('payment to a non-allow-listed account is blocked by the pre-check (RecipientNotAllowListed)', blocked, msg);
      p.check('no transaction was sent: sender nonce unchanged', nonceBefore === nonceAfter);
    }

    // (c) agent gate against the real registry and real card host (read-only)
    const dbDir = resolve(REPO_ROOT, 'data');
    const noVerifier = { provision: async () => { throw new Error('unused'); }, cosignDeploy: async () => { throw new Error('unused'); }, recordWorker: async () => { throw new Error('no verifier in this probe'); }, attest: async () => { throw new Error('no verifier in this probe'); }, cosignTransfer: async () => { throw new Error('unused'); } };
    const mk = (registry: any) => {
      const book = new TaskBook(':memory:');
      const hands = new Hands({ book, chain: createRealChain(), registry, workers: new DevVerifier('any'), verifier: noVerifier, serviceKeys: loadOrCreateServiceKeys(resolve(dbDir, 'service-keys.private.json')) });
      return { http: new HandsHttp(createApp(hands)), book };
    };
    const post = (http: HandsHttp, token: string) => new AgentSide(http, { agentToken: token, agentAccount: w.agentAccount, signFunding: async () => { throw new Error('never signs'); } }).hire({ question: 'Is the shop open?', place: { lat: 55.6761, lon: 12.5683, label: 'x' }, radiusM: 300, wageMicro: '1000000', deadline: new Date(Date.now() + 3600_000).toISOString() });
    const outcome = async (http: HandsHttp, token: string) => { try { await post(http, token); return { posted: true } as const; } catch (e: any) { return e instanceof ApiError ? { posted: false as const, status: e.status, error: e.body.error as string, reason: e.body.reason as string | undefined } : { posted: false as const, error: safeErr(e) }; } };

    const real = mk({ checkBadge: (t: string) => checkBadge(t) });
    const unregistered = await outcome(real.http, '999999'); p.detail.unregisteredToken = unregistered;
    p.check('an unregistered agent token (999999) cannot post: 403 agent_badge_invalid', !unregistered.posted && (unregistered as any).status === 403 && (unregistered as any).error === 'agent_badge_invalid', unregistered);
    const tampered = mk({ checkBadge: (t: string) => checkBadge(t, { fetcher: async () => ({ status: 200, body: Buffer.from('{"name":"tampered card"}') }) }) });
    const inv = await outcome(tampered.http, GATE_TOKEN); p.detail.cardTampered = inv;
    p.check('a registered token whose card no longer matches the on-chain hash is INVALID: 403', !inv.posted && (inv as any).status === 403 && /hash/.test((inv as any).reason ?? ''), inv);
    const flaky = mk({ checkBadge: (t: string) => checkBadge(t, { fetcher: async () => { throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }); } }) });
    const unk = await outcome(flaky.http, GATE_TOKEN); p.detail.cardHostDown = unk;
    p.check('card host unreachable -> badge UNKNOWN -> 503 registry_unknown (retry), not invalid and not a pass', !unk.posted && (unk as any).status === 503 && (unk as any).error === 'registry_unknown', unk);
    const rate = mk({ checkBadge: (t: string) => checkBadge(t, { fetcher: async () => ({ status: 429, body: Buffer.alloc(0) }) }) });
    const r429 = await outcome(rate.http, GATE_TOKEN); p.detail.cardHost429 = r429;
    p.check('card host answers 429 -> UNKNOWN (503), never "invalid"', !r429.posted && (r429 as any).status === 503, r429);
    p.check('none of the refused posts stored a task', [real, tampered, flaky, rate].every(x => x.book.listTasks().length === 0));
    const good = await checkBadge(GATE_TOKEN);
    p.detail.liveBadge = { token: GATE_TOKEN, state: good.state, reason: good.reason, checks: good.checks, cardSha256: good.cardSha256, registryRegisteredAt: good.agent?.registeredAt };
    p.check('control: the live badge for the gate token is valid (so the refusals above come from the injected faults)', good.state === 'valid', good.reason);

    const spAfter = (await getAccountState(sp.address)).ccdMicro;
    p.detail.sponsorCcdBefore = spBefore.toString(); p.detail.sponsorCcdAfter = spAfter.toString();
    p.check('no sponsor CCD burnt by any refusal in this probe', spBefore === spAfter, { spBefore: spBefore.toString(), spAfter: spAfter.toString() });
  });
  await shared.stop?.();
}

const noVerifier = { provision: async () => { throw new Error('unused'); }, cosignDeploy: async () => { throw new Error('unused'); }, recordWorker: async () => { throw new Error('no verifier in this probe'); }, attest: async () => { throw new Error('no verifier in this probe'); }, cosignTransfer: async () => { throw new Error('unused'); } };

export async function runE10(ev: Evidence, w: World): Promise<void> {
  await ev.probe('E10', 'verifyEscrowPayload: a deployment payload altered after signing is refused before submission', 'A real credential-deployment payload is prepared (read-only, never submitted). Every tampering is refused by verifyEscrowPayload, the agent client refuses to sign it, and submitTaskEscrow refuses to send it. No transaction is created.', async p => {
    const [agent, worker, vA, vB, evil] = [newEdKey(), newEdKey(), newEdKey(), newEdKey(), newEdKey()];
    const expected = { agent: agent.publicKey, worker: worker.publicKey, verifierA: vA.publicKey, verifierB: vB.publicKey };
    // credential number 200 belongs to an account that already exists; the payload is only inspected, never sent
    const prep = await prepareTaskEscrow({ agentPublicKey: agent.publicKey, workerPublicKey: worker.publicKey, verifierA: vA, verifierB: vB, credNumber: 200 });
    p.check('honest payload passes verifyEscrowPayload with all four expected keys', verifyEscrowPayload(prep, expected).ok === true, verifyEscrowPayload(prep, expected));
    const agentSig = await signDigestHex(prep.digestHex, agent.signingKey);
    const clone = (): PreparedEscrow => JSON.parse(JSON.stringify(prep));
    const cases: Record<string, PreparedEscrow> = {};
    cases.verifierB_key_swapped_in_payload = { ...clone(), payloadJson: prep.payloadJson.replace(vB.publicKey, evil.publicKey) };
    cases.threshold_lowered_to_1_in_payload = { ...clone(), payloadJson: prep.payloadJson.replace(/("threshold":)3/, '$11') };
    cases.announced_verifierB_differs = { ...clone(), publicKeys: { ...prep.publicKeys, verifierB: evil.publicKey } };
    cases.announced_address_differs = { ...clone(), address: (await addressForCredNumber(IDENTITY, 199)).address };
    cases.digest_replaced = { ...clone(), digestHex: 'ab'.repeat(32) };
    cases.expiry_extended = { ...clone(), expirySec: prep.expirySec + 86_400 };
    const res: Record<string, unknown> = {};
    for (const [name, t] of Object.entries(cases)) { const v = verifyEscrowPayload(t, expected); res[name] = v; p.check(`tampered (${name}) is refused`, v.ok === false && !!v.reason, v); }
    p.detail.tamperVerdicts = res;
    // a consistent forgery with the attacker's verifier key is structurally fine, so the expected-key pin is what refuses it
    const forged = await prepareTaskEscrow({ agentPublicKey: agent.publicKey, workerPublicKey: worker.publicKey, verifierA: vA, verifierB: evil, credNumber: 200 });
    const noPin = verifyEscrowPayload(forged, { agent: agent.publicKey, worker: worker.publicKey });
    const pinned = verifyEscrowPayload(forged, expected);
    p.detail.forgedConsistent = { withoutVerifierPin: noPin, withVerifierPin: pinned };
    p.check('a self-consistent forged payload (attacker verifier key) is accepted only if the verifier key is not pinned', noPin.ok === true && pinned.ok === false, p.detail.forgedConsistent);
    const core = new VerifierCore(new KeyStore(Buffer.alloc(32, 5)), { readEscrowStructure: async () => { throw new Error('unused'); }, eudemoBalanceMicro: async () => 0n, transferDigest: async () => '', verifyEscrowPayload: (pp, exp) => verifyEscrowPayload(pp, exp) });
    const own = await core.provision('T-e10');
    const honestForVerifier = await prepareTaskEscrow({ agentPublicKey: agent.publicKey, workerPublicKey: worker.publicKey, verifierA: { publicKey: own.verifierA }, verifierB: { publicKey: own.verifierB }, credNumber: 200 });
    const wSig = await signDigestHex(honestForVerifier.digestHex, worker.signingKey), aSig = await signDigestHex(honestForVerifier.digestHex, agent.signingKey);
    let verifierRefusedForged = '';
    try { await core.cosignDeploy({ taskId: 'T-e10', prep: await prepareTaskEscrow({ agentPublicKey: agent.publicKey, workerPublicKey: worker.publicKey, verifierA: { publicKey: own.verifierA }, verifierB: evil, credNumber: 200 }), agentSig: aSig, workerSig: wSig }); } catch (e: any) { verifierRefusedForged = e.code ?? String(e); }
    p.check('the verifier service refuses to co-sign a payload that does not carry its own keys at indexes 2 and 3', verifierRefusedForged === 'bad_escrow_payload', verifierRefusedForged);
    const honestCosign = await core.cosignDeploy({ taskId: 'T-e10', prep: honestForVerifier, agentSig: aSig, workerSig: wSig }).then(() => 'signed', e => String(e));
    p.check('control: the verifier does co-sign the honest payload', honestCosign === 'signed', honestCosign);

    // the agent client refuses to sign a tampered request handed to it by the API
    const posts: string[] = [];
    const stub = { fetch: async (req: Request) => {
      const u = new URL(req.url);
      if (req.method === 'POST') { posts.push(u.pathname); return Response.json({}); }
      if (u.pathname.endsWith('/pending')) return Response.json({ pending: [{ actionId: 'A-1', kind: 'escrow_deploy', digest: cases.verifierB_key_swapped_in_payload.digestHex, params: cases.verifierB_key_swapped_in_payload, rolesNeeded: ['agent', 'worker'], signed: [] }] });
      return Response.json({ task: { id: 'T-e10', escrowAccount: null, wageMicro: '1' } });
    } };
    const ag = new AgentSide(new HandsHttp(stub), { agentToken: GATE_TOKEN, agentAccount: w.agentAccount, signFunding: async () => { throw new Error('unused'); } });
    ag.adopt('T-e10', 'k');
    (ag as any).escrowKey = agent; // the key whose public half is announced in the payload
    let refusal = ''; try { await ag.advance('T-e10'); } catch (e: any) { refusal = e.message; }
    p.detail.agentClientRefusal = refusal; p.detail.signaturesPosted = posts;
    p.check('AgentSide.advance refuses to sign the tampered payload and posts no signature', /refusing to sign escrow deployment/.test(refusal) && posts.length === 0, { refusal, posts });

    // submission guard: even with valid signatures over the ORIGINAL digest, a tampered payload is never sent
    const sigs = { agent: agentSig, worker: await signDigestHex(prep.digestHex, worker.signingKey), verifierA: await signDigestHex(prep.digestHex, vA.signingKey), verifierB: await signDigestHex(prep.digestHex, vB.signingKey) };
    let guard = ''; const t0 = Date.now();
    try { await submitTaskEscrow(cases.verifierB_key_swapped_in_payload, sigs); guard = 'SUBMITTED'; } catch (e: any) { guard = e.message; }
    p.detail.submitGuard = { message: guard, ms: Date.now() - t0 };
    p.check('submitTaskEscrow refuses the tampered payload locally, before any node call', /refused before submission/.test(guard), guard);
    p.detail.note = 'No credential deployment was sent by this probe, so it has no transaction hash.';
  });
}

export async function runE11(ev: Evidence, w: World): Promise<void> {
  await ev.probe('E11', 'Agent control proof: the registry owner signs a server challenge; wrong key, wrong account and replay are refused', 'POST /tasks (default requireAgentAccountMatchesRegistry ON) accepts the token 7001 only with a signMessage signature by its owner account, verified with web-sdk verifyMessageSignature against the on-chain keys. No transaction is sent.', async p => {
    const book = new TaskBook(':memory:');
    const hands = new Hands({ book, chain: createRealChain(), registry: { checkBadge: (t: string) => checkBadge(t) }, workers: new DevVerifier('any'), verifier: noVerifier, serviceKeys: loadOrCreateServiceKeys(resolve(REPO_ROOT, 'data', 'service-keys.private.json')) });
    p.check('the shipped default is requireAgentAccountMatchesRegistry = true', hands.cfg.requireAgentAccountMatchesRegistry === true);
    const http = new HandsHttp(createApp(hands));
    const ctl = await gateControl();
    const owner = (await checkBadge(GATE_TOKEN)).agent?.ownerAccount;
    p.detail.token = GATE_TOKEN; p.detail.registryOwner = owner; p.detail.controlAccount = ctl.account;
    p.check('the control account is the registry owner of the token (read from <12802,0>)', owner === ctl.account, { owner, control: ctl.account });
    const mkAgent = (control?: { account: string; sign: (m: string) => Promise<never> }) => new AgentSide(http, { agentToken: GATE_TOKEN, agentAccount: w.agentAccount, signFunding: async () => { throw new Error('never signs'); }, control: control as never });
    const hire = (a: AgentSide) => a.hire({ question: 'Is the shop open?', place: { lat: 55.6761, lon: 12.5683, label: 'x' }, radiusM: 300, wageMicro: '1000000', deadline: new Date(Date.now() + 3600_000).toISOString() });
    const code = async (fn: () => Promise<unknown>) => { try { await fn(); return 'POSTED'; } catch (e: any) { return e instanceof ApiError ? e.body.error as string : safeErr(e); } };
    const sp = await sponsorAccount(); const spBefore = (await getAccountState(sp.address)).ccdMicro;
    const r: Record<string, string> = {};
    r.noControl = await code(() => hire(mkAgent()));
    p.check('valid badge but no control proof: refused (agent_control_required)', r.noControl === 'agent_control_required', r.noControl);
    r.owner = await code(() => hire(mkAgent(ctl as never)));
    p.check('owner key signs the challenge: task posted', r.owner === 'POSTED', r.owner);
    r.wrongKey = await code(() => hire(mkAgent({ account: ctl.account, sign: (m: string) => signControl(ctl.account, m, [seedKeySigner(IDENTITY, ROLE_CRED.agent)]) as never })));
    p.check('another account\'s key claiming to be the owner: refused (agent_control_failed)', r.wrongKey === 'agent_control_failed', r.wrongKey);
    const other = (await addressForCredNumber(IDENTITY, ROLE_CRED.agent)).address;
    r.notOwner = await code(() => hire(mkAgent({ account: other, sign: (m: string) => signControl(other, m, [seedKeySigner(IDENTITY, ROLE_CRED.agent)]) as never })));
    p.check('a valid signature by an account that is neither owner nor agentWallet: refused (agent_control_account)', r.notOwner === 'agent_control_account', r.notOwner);
    // replay of a captured challenge+signature
    const ch = (await http.get(`/agent-challenge?agentToken=${GATE_TOKEN}&account=${ctl.account}`)).challenge as string; const sig = await ctl.sign(ch);
    const a = mkAgent(); const body = { agentToken: GATE_TOKEN, agentAccount: w.agentAccount, agentPublicKey: a.escrowKey.publicKey, agentKemPublicKey: Buffer.from(a.kem.publicKey).toString('hex'), question: 'Is the shop open?', place: { lat: 55.6761, lon: 12.5683, label: 'x' }, radiusM: 300, wageMicro: '1000000', deadline: new Date(Date.now() + 3600_000).toISOString(), control: { account: ctl.account, challenge: ch, signature: sig } };
    r.first = await code(() => http.post('/tasks', body)); r.replay = await code(() => http.post('/tasks', body));
    p.check('a captured challenge and signature work once and are refused on replay', r.first === 'POSTED' && r.replay === 'agent_control_challenge', { first: r.first, replay: r.replay });
    r.forgedChallenge = await code(() => http.post('/tasks', { ...body, control: { ...body.control, challenge: ch.replace(/issued:[^\n]*/, 'issued:2030-01-01T00:00:00.000Z'), signature: sig } }));
    p.check('an edited challenge fails the service MAC', r.forgedChallenge === 'agent_control_challenge', r.forgedChallenge);
    // token 8 (public, third party) is owned by a different account: our owner cannot post as it
    const oOther = (await checkBadge('8')).agent?.ownerAccount;
    r.crossToken = await code(() => new AgentSide(http, { agentToken: '8', agentAccount: w.agentAccount, signFunding: async () => { throw new Error('x'); }, control: ctl as never }).hire({ question: 'Is the shop open?', place: { lat: 55.6761, lon: 12.5683, label: 'x' }, radiusM: 300, wageMicro: '1000000', deadline: new Date(Date.now() + 3600_000).toISOString() }));
    p.check('our owner cannot post as token 8 (owned by another account)', oOther !== ctl.account && r.crossToken === 'agent_control_account', { oOther, r: r.crossToken });
    p.detail.outcomes = r;
    p.check('exactly two tasks were stored (the two accepted posts); refusals stored nothing', book.listTasks().length === 2, book.listTasks().length);
    p.check('no sponsor CCD burnt (no transaction was sent)', (await getAccountState(sp.address)).ccdMicro === spBefore);
  });
}
