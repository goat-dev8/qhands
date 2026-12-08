import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EXPLORER_TX, REPO_ROOT, newEdKey, safeErr, type EdKey } from '@qhands/chain';
import { sha256hex } from '@qhands/receipt';
import type { Hands } from '../service.js';
import { createApp } from '../app.js';
import { HandsHttp, ApiError } from '../client.js';
import { AgentSide } from '../agent-client.js';
import { WorkerSide } from '../worker-client.js';

/** Labelled team accounts used by the no-wallet demo. Never presented as outside users. */
export interface DemoTeam { agentToken: string; agentAccount: string; workerAccount: string; signFunding: (digestHex: string) => Promise<string>; /** control proof and post_task signing of the agent token's controller (the registry agentWallet in the hosted demo) */ control?: ConstructorParameters<typeof AgentSide>[1]['control']; hybridKeys?: ConstructorParameters<typeof AgentSide>[1]['hybridKeys']; /** worker ACCOUNT key (signs accept / submit_proof on the policy contract) */ workerAccountKey?: string }

export type StepKey = 'hire' | 'who' | 'accept' | 'escrow' | 'locked' | 'proof' | 'verify' | 'approve' | 'release' | 'anchor' | 'replay';
export const STEP_LABELS: Record<StepKey, string> = {
  hire: 'Agent hires a human', who: "Check who's behind the agent", accept: 'Worker accepts', escrow: 'Escrow account created (4 keys, threshold 4, no hirer key)',
  locked: 'Wage locked in escrow', proof: 'Live proof sealed to the agent', verify: 'Agent pays agent 1722 over x402 to check the photo hash', approve: 'Agent opens the proof and approves', release: 'Wage released (worker keys 1 + 4, verifier A + B)',
  anchor: 'Signed receipt anchored on chain', replay: 'Replay: every check recomputed from the chain',
};
export const STEP_ORDER = Object.keys(STEP_LABELS) as StepKey[];

export interface Step { key: StepKey; label: string; status: 'pending' | 'running' | 'done' | 'failed'; startedAt?: string; elapsedMs?: number; tx?: { hash: string; explorer: string }; detail?: string; data?: unknown }
export interface DemoJob {
  id: string; kind: 'loop'; label: string; state: 'running' | 'done' | 'failed'; startedAt: string; finishedAt?: string; elapsedMs?: number;
  taskId?: string; error?: string; steps: Step[];
  /** Everything a viewer needs to open this run's sealed proof in the browser. Demo keys only, created for this run. */
  ownerKit?: { kind: 'hands-owner-key'; label: string; agentToken: string; tasks: Record<string, string>; kemSecretKey: string };
  team: { label: 'TEAM DEMO'; agentToken: string; agentAccount: string; workerAccount: string };
}

export const DEMO_PLACE = { lat: 55.6761, lon: 12.5683, label: 'Test place (fixed coordinates, no real venue)' };
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');

/** The hirer agent pays a second agent (over x402) to check the proof photo's hash before approving. Wired by the hosted entry, which holds the payer. */
export type ProofCheck = (i: { url: string; sha256: string; taskId: string }) => Promise<{ status: 'paid'; tx: string; explorer: string; match: boolean; attestationOk: boolean; payTo: string; amountMicro: string } | { status: 'unavailable'; reason: string }>;
export const PUBLIC_DEMO_PHOTO = 'https://qhands.vercel.app/demo/proof-photo.png';

export interface DemoOpts { dailyLimit?: number; photoPath?: string; pollMs?: number; now?: () => Date; verifyEscrow?: ConstructorParameters<typeof AgentSide>[2] }

/** Runs the full loop against whatever chain the Hands instance is wired to, with the labelled team agent and worker. */
export class DemoService {
  readonly dailyLimit: number;
  private jobs = new Map<string, DemoJob>();
  private activeJobId: string | null = null;
  private http: HandsHttp;
  private pollMs: number; private photoPath: string; private now: () => Date;
  private proofCheck?: ProofCheck;
  setProofCheck(f: ProofCheck) { this.proofCheck = f; }
  /** The hirer agent pays agent 1722 over x402 to check a photo hash (same call the demo loop uses). */
  runProofCheck(a: { url: string; sha256: string; taskId: string }) { return this.proofCheck ? this.proofCheck(a) : Promise.resolve({ status: 'unavailable' as const, reason: 'no paying agent wired on this server' }); }
  private autopilots = new Map<string, { stop: () => void }>();

  constructor(readonly hands: Hands, readonly team: DemoTeam, private o: DemoOpts = {}) {
    this.dailyLimit = o.dailyLimit ?? Number(process.env.QHANDS_DEMO_PER_DAY ?? 30);
    this.http = new HandsHttp(createApp(hands));
    this.pollMs = o.pollMs ?? 1500;
    this.photoPath = o.photoPath ?? resolve(REPO_ROOT, 'fixtures/proof-photo.png');
    this.now = o.now ?? (() => new Date());
    hands.book.db.exec('CREATE TABLE IF NOT EXISTS photo_checks (task_id TEXT PRIMARY KEY, rec_json TEXT NOT NULL)');
    hands.book.db.exec('CREATE TABLE IF NOT EXISTS demo_runs (id TEXT PRIMARY KEY, day TEXT NOT NULL, started_at TEXT NOT NULL, kind TEXT NOT NULL, job_json TEXT NOT NULL)');
  }

  private day() { return this.now().toISOString().slice(0, 10); }
  usedToday(): number { return (this.hands.book.db.prepare('SELECT COUNT(*) AS n FROM demo_runs WHERE day = ?').get(this.day()) as { n: number }).n; }
  leftToday() { return Math.max(0, this.dailyLimit - this.usedToday()); }
  private record(job: DemoJob) {
    this.hands.book.db.prepare('INSERT OR REPLACE INTO demo_runs (id, day, started_at, kind, job_json) VALUES (?,?,?,?,?)').run(job.id, job.startedAt.slice(0, 10), job.startedAt, job.kind, JSON.stringify({ ...job, ownerKit: undefined }));
  }
  /** Counts a chain-spending demo action against the daily allowance. Throws a plain error when the allowance is gone. */
  private reserve(kind: string, id: string) {
    if (this.leftToday() <= 0) throw Object.assign(new Error(`The daily limit of ${this.dailyLimit} demo runs is used up (it resets at 00:00 UTC). The recorded run below is real and still verifiable.`), { code: 'rate_limited', http: 429 });
    this.hands.book.db.prepare('INSERT INTO demo_runs (id, day, started_at, kind, job_json) VALUES (?,?,?,?,?)').run(id, this.day(), this.now().toISOString(), kind, '{}');
  }

  status() {
    const rows = this.hands.book.db.prepare("SELECT job_json FROM demo_runs WHERE kind = 'loop' AND job_json != '{}' ORDER BY started_at DESC LIMIT 5").all() as { job_json: string }[];
    return {
      network: 'concordium-testnet', label: 'TEAM DEMO',
      team: { agentToken: this.team.agentToken, agentAccount: this.team.agentAccount, workerAccount: this.team.workerAccount, note: 'Team-run accounts on testnet. Not outside users.' },
      limit: { perDay: this.dailyLimit, usedToday: this.usedToday(), leftToday: this.leftToday(), resetsAt: new Date(Date.parse(this.day() + 'T00:00:00Z') + 86_400_000).toISOString() },
      activeJobId: this.activeJobId,
      recent: rows.map(r => { const j = JSON.parse(r.job_json) as DemoJob; return { jobId: j.id, state: j.state, startedAt: j.startedAt, elapsedMs: j.elapsedMs, taskId: j.taskId, steps: j.steps.map(s => ({ key: s.key, status: s.status, tx: s.tx })) }; }),
    };
  }
  getJob(id: string): DemoJob | undefined { return this.jobs.get(id); }

  /** Starts a run in the background. One at a time: the team agent account has one nonce sequence. */
  start(): { job: DemoJob } {
    if (this.activeJobId) { const j = this.jobs.get(this.activeJobId)!; throw Object.assign(new Error('A demo run is already in progress. Watch it instead.'), { code: 'busy', http: 409, jobId: j.id }); }
    const id = 'D-' + sha256hex(String(Math.random()) + Date.now()).slice(0, 8);
    this.reserve('loop', id);
    const job: DemoJob = {
      id, kind: 'loop', label: 'Full loop on testnet with TEAM DEMO accounts', state: 'running', startedAt: this.now().toISOString(),
      steps: STEP_ORDER.map(k => ({ key: k, label: STEP_LABELS[k], status: 'pending' as const })),
      team: { label: 'TEAM DEMO', agentToken: this.team.agentToken, agentAccount: this.team.agentAccount, workerAccount: this.team.workerAccount },
    };
    this.jobs.set(id, job); this.activeJobId = id; this.record(job);
    void this.runLoop(job).finally(() => { this.activeJobId = null; });
    return { job };
  }

  private async runLoop(job: DemoJob) {
    const t0 = Date.now();
    const step = (k: StepKey) => job.steps.find(s => s.key === k)!;
    const run = async <T>(k: StepKey, fn: (s: Step) => Promise<T>): Promise<T> => {
      const s = step(k); s.status = 'running'; s.startedAt = this.now().toISOString(); const a = Date.now();
      try { const r = await fn(s); s.status = 'done'; s.elapsedMs = Date.now() - a; return r; }
      catch (e) { s.status = 'failed'; s.elapsedMs = Date.now() - a; s.detail = e instanceof ApiError ? `${e.status} ${e.body?.error ?? ''}: ${e.body?.message ?? ''}`.trim() : safeErr(e); throw e; }
    };
    const link = (h?: string | null) => (h ? { hash: h, explorer: EXPLORER_TX(h) } : undefined);
    try {
      const agent = new AgentSide(this.http, { agentToken: this.team.agentToken, agentAccount: this.team.agentAccount, signFunding: this.team.signFunding, control: this.team.control, hybridKeys: this.team.hybridKeys }, this.o.verifyEscrow);
      const workerKey = newEdKey();
      const worker = new WorkerSide(this.http, this.team.workerAccount, workerKey, this.o.verifyEscrow, { accountKey: this.team.workerAccountKey });
      const photo = new Uint8Array(readFileSync(this.photoPath));
      const kemHex = hex(agent.kem.publicKey);
      const deadline = new Date(this.now().getTime() + 90 * 60_000).toISOString();

      const hired = await run('hire', async s => {
        const r = await agent.hire({ question: 'Is the shop open right now? Photograph the door sign. (TEAM DEMO task)', place: DEMO_PLACE, radiusM: 300, wageMicro: '1000000', deadline });
        s.detail = `Task ${r.task.id}: 1.0 EUDemo (test token), agent token #${r.task.agentToken}, badge ${r.badge.state}.`;
        return r;
      });
      const taskId = hired.task.id as string; job.taskId = taskId;
      await run('who', async s => {
        const w = await this.http.get(`/tasks/${taskId}/who`);
        s.detail = `Token #${w.agentToken}, badge ${w.badge.state}, card hash matches chain: ${w.cardHashMatch}, owner ${String(w.ownerAccount).slice(0, 8)}…, registry age ${w.registryAgeDays} d.`;
        s.data = { badge: w.badge.state, cardHashMatch: w.cardHashMatch, owner: w.ownerAccount, registryAgeDays: w.registryAgeDays };
        if (w.badge.state !== 'valid') throw new Error('agent badge is not valid: ' + w.badge.reason);
      });
      const accepted = await run('accept', async s => {
        // policy mode: post_task (signed by the controlling account) must be finalized on the contract before a worker can accept
        for (let i = 0; i < 90; i++) { await agent.advance(taskId); const t = (await this.http.get(`/tasks/${taskId}`)).task; if (!t?.policy || t.policy.txs?.post) break; await new Promise(r => setTimeout(r, i < 3 ? 200 : 2000)); }
        const r = await worker.accept(taskId); s.detail = `Worker ${this.team.workerAccount.slice(0, 8)}… (TEAM DEMO, level ${r.verification.level}). Nonce word issued: ${r.nonceWord}.`; return r; });
      void accepted;

      // Both sides sign the escrow deployment, then the agent signs the funding transfer.
      const view = async () => (await this.http.get(`/tasks/${taskId}`)).task;
      await run('escrow', async s => {
        for (let i = 0; i < 90; i++) {
          await worker.signPending(); await agent.advance(taskId);
          const t = await view(); if (t.txs.deploy) { s.tx = link(t.txs.deploy.hash); s.detail = t.custody?.version === 3 ? `Escrow ${t.escrowAccount.slice(0, 8)}…: 4 keys (0 worker, 1 worker B, 2 verifier A, 3 verifier B), credential threshold 4, no hirer key, holds 0 CCD. The worker (a labelled TEAM DEMO account) pre-signed the no-show refund with both keys.` : t.custody?.version === 2 ? `Escrow ${t.escrowAccount.slice(0, 8)}…: 5 keys (0 agent, 1 worker, 2 verifier A, 3 verifier B, 4 worker B), credential threshold 4, holds 0 CCD.` : `Escrow ${t.escrowAccount.slice(0, 8)}…: 4 keys (0 agent, 1 worker, 2 verifier A, 3 verifier B), credential threshold 3, holds 0 CCD.`; return; }
          await sleep(this.pollMs);
        }
        throw new Error('escrow was not created in time');
      });
      await run('locked', async s => {
        for (let i = 0; i < 90; i++) {
          await agent.advance(taskId).catch(e => { throw e; });
          const t = await view(); if (t.status === 'escrow_funded') { s.tx = link(t.txs.fund.hash); s.detail = '1.0 EUDemo moved from the agent account into the escrow. Fee sponsored.'; return; }
          await sleep(this.pollMs);
        }
        throw new Error('funding did not finish in time');
      });
      await run('proof', async s => {
        const t = await view();
        const r = await worker.submitProof(photo, kemHex, { capturedAt: this.now().toISOString(), lat: DEMO_PLACE.lat + 0.0001, lon: DEMO_PLACE.lon, dwellSeconds: 60, nonceWord: t.nonceWord });
        s.detail = `Photo encrypted in the worker client to the agent. Only hashes are public: ${r.task.proof.plaintextSha256.slice(0, 12)}… / ${r.task.proof.ciphertextSha256.slice(0, 12)}…. Nonce, radius and dwell checks passed.`;
      });
      await run('verify', async s => {
        const { photo: opened } = await agent.openProof(taskId);
        const sha = sha256hex(opened);
        if (!this.proofCheck) { s.detail = 'Not run: this server has no paying agent wired. The approval does not depend on this step.'; return; }
        const r = await this.proofCheck({ url: PUBLIC_DEMO_PHOTO, sha256: sha, taskId }).catch(e => ({ status: 'unavailable' as const, reason: safeErr(e) }));
        if (r.status !== 'paid') { s.detail = `Not run: ${r.reason}. The approval does not depend on this step (testnet spend guard).`; return; }
        this.hands.book.db.prepare('INSERT OR REPLACE INTO photo_checks (task_id, rec_json) VALUES (?,?)').run(taskId, JSON.stringify({ status: 'paid', tx: r.tx, match: r.match, attestationOk: r.attestationOk, payTo: r.payTo, amountMicro: r.amountMicro, sha256: sha, at: this.now().toISOString(), photo: 'public fixture photo (TEAM DEMO)' }));
        s.tx = link(r.tx);
        s.data = { payTo: r.payTo, amountMicro: r.amountMicro, match: r.match, attestationOk: r.attestationOk };
        if (!r.match || !r.attestationOk) throw new Error(`agent 1722 answered match=${r.match}, signature ok=${r.attestationOk}: the agent does not approve`);
        s.detail = `Agent 1716 paid agent 1722 ${Number(r.amountMicro) / 1e6} EUDemo over x402. 1722 fetched the public demo photo, hashed it and signed (Ed25519 + ML-DSA-65) that sha256 ${sha.slice(0, 12)}… equals the sealed proof photo. This run uses the fixed demo photo; real workers' photos stay sealed.`;
      });
      await run('approve', async s => {
        const { photo: opened } = await agent.openProof(taskId);
        const okHash = sha256hex(opened) === sha256hex(photo);
        if (!okHash) throw new Error('decrypted photo does not equal the sealed photo');
        await agent.approve(taskId);
        s.detail = 'The agent decrypted the photo locally (hash equal), then approved. The service asked the worker for the release signature.';
      });
      let releaseMs = 0;
      await run('release', async s => {
        const a = Date.now();
        await worker.signPending({ expectRelease: { escrow: (await view()).escrowAccount, micro: '1000000' } });
        releaseMs = Date.now() - a;
        const t = await view(); if (t.status !== 'released') throw new Error('task is ' + t.status + ', not released');
        s.tx = link(t.txs.release.hash); s.detail = t.custody?.version === 3 ? 'Signed by keys 0 worker, 1 worker B, 2 verifier A and 3 verifier B (custody v3, threshold 4, no hirer key). The worker account holds 0 CCD; the fee is sponsored.' : t.custody?.version === 2 ? 'Signed by keys 1 worker, 2 verifier A, 3 verifier B and 4 worker B (custody v2, threshold 4). The worker account holds 0 CCD; the fee is sponsored.' : 'Signed by keys 1 worker, 2 verifier A and 3 verifier B (custody v1, threshold 3). The worker account holds 0 CCD; the fee is sponsored.';
      });
      await run('anchor', async s => {
        const t = await view(); if (!t.txs.anchor) throw new Error('no anchor tx: ' + (t.anchorError ?? 'unknown'));
        s.tx = link(t.txs.anchor.hash); s.detail = `Receipt sha256 ${String(t.receiptHash).slice(0, 12)}… written to the chain. Sent in the same server call as the release (${releaseMs} ms for both).`;
      });
      await run('replay', async s => {
        const day = this.now().toISOString().slice(0, 10);
        const rep = await this.http.get(`/replay?agent=${this.team.agentToken}&date=${day}`);
        const mine = rep.tasks.find((x: { taskId: string }) => x.taskId === taskId);
        if (!mine || !mine.allOk) throw new Error('replay found a failing check: ' + JSON.stringify(mine?.lines.filter((l: { ok: boolean }) => !l.ok)).slice(0, 300));
        s.detail = `${mine.lines.length} checks recomputed from chain data, all ok.`; s.data = { lines: mine.lines.map((l: { ok: boolean; check: string }) => ({ ok: l.ok, check: l.check })) };
      });
      const agentKey = (agent as unknown as { keys: Map<string, string> }).keys.get(taskId)!;
      job.ownerKit = { kind: 'hands-owner-key', label: 'TEAM DEMO owner key for this run (demo keys, created for this run)', agentToken: this.team.agentToken, tasks: { [taskId]: agentKey }, kemSecretKey: hex(agent.kem.secretKey) };
      job.state = 'done';
    } catch (e) {
      job.state = 'failed'; job.error = e instanceof ApiError ? `${e.status} ${e.body?.error ?? ''}: ${e.body?.message ?? ''}` : safeErr(e);
    } finally {
      job.finishedAt = this.now().toISOString(); job.elapsedMs = Date.now() - t0; this.record(job);
    }
  }

  // ------------------------------------------------------------------ worker-app demo task (the human side is real, the agent side is the team agent)
  /** Posts a task at the given spot for a real person to take with the worker app. The team agent signs and approves automatically. */
  async postWorkerTask(lat: number, lon: number): Promise<{ taskId: string }> {
    if (![lat, lon].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw Object.assign(new Error('lat and lon are required numbers.'), { code: 'bad_request', http: 400 });
    const id = 'W-' + sha256hex(String(Math.random()) + Date.now()).slice(0, 8);
    this.reserve('worker-task', id);
    const agent = new AgentSide(this.http, { agentToken: this.team.agentToken, agentAccount: this.team.agentAccount, signFunding: this.team.signFunding, control: this.team.control, hybridKeys: this.team.hybridKeys }, this.o.verifyEscrow);
    const deadline = new Date(this.now().getTime() + 90 * 60_000).toISOString();
    const r = await agent.hire({ question: 'Photograph what is in front of you with the nonce word in the frame. (TEAM DEMO task, placed at the spot you opened the app)', place: { lat, lon, label: 'Where the worker app was opened (TEAM DEMO)' }, radiusM: 300, wageMicro: '1000000', deadline });
    this.autopilot(agent, r.task.id);
    return { taskId: r.task.id };
  }

  /** The team agent side of a worker-app task: signs the escrow and funding, opens the sealed proof, approves. Gives up when the task ends or after 90 minutes. */
  private autopilot(agent: AgentSide, taskId: string) {
    let stop = false; const until = Date.now() + 90 * 60_000;
    this.autopilots.set(taskId, { stop: () => { stop = true; } });
    void (async () => {
      let approved = false;
      while (!stop && Date.now() < until) {
        try {
          const t = (await this.http.get(`/tasks/${taskId}`)).task;
          if (['released', 'refunded', 'cancelled', 'disputed'].includes(t.status)) break;
          // policy mode: the agent's post_task is signed here too (the task is invisible to workers until it is on the contract)
          if ((t.status === 'posted' && !t.policy?.taskId) || t.status === 'accepted' || t.status === 'escrow_funded') await agent.advance(taskId);
          if (t.status === 'proof_submitted' && !approved) { const { photo } = await agent.openProof(taskId); if (photo.length > 0) { await agent.approve(taskId); approved = true; } }
        } catch { /* transient: the next tick retries; hard failures show in the task events */ }
        await sleep(2500);
      }
      this.autopilots.delete(taskId);
    })();
  }
  stopAll() { for (const a of this.autopilots.values()) a.stop(); }
}
export type { EdKey };
