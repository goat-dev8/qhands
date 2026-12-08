import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  EXPLORER_TX, KEY_INDEX, KEY_INDEX_V2, KEY_INDEX_V3, presignedRefundParams, presignedRefundMemo, presignedRefundMemoV3, fixedSigner, localKeySigner, signDigestHex, verifyKeySig, registryAgeDays, safeErr, formatEUDemo,
  policyParams, approvalDigestHex, attestMemo, taskIdFromEvents, verifyAttestTx, POLICY, DEMO_VAA, withPolicyInstance, CURRENT_POLICY_INSTANCE, POLICY_INSTANCES,
  ConsentLedger, verifyConsent, hireHumanQuestion, fundMemo, type ConsentAnchorRead,
  type KeySigner, type PreparedEscrow, type TransferParams, type BadgeReport, type PolicyCallParams, type PolicyTx,
} from '@qhands/chain';
import {
  hybridSign, hybridVerifyDetailed, envelopeHash, ReceiptSchema, pqKeyHash,
  makeQSeal, verifyQSeal, verifyHire, dataHashOf, sealId, buildDay, verifyDay, recordHash, anchorMemo, historyKeyHash, QSEAL_KINDS,
  type HybridKeys, type HybridEnvelope, type Receipt, type SealedProof, type QSeal, type QSealKind, type HireSig, type DayBundle, type SignedDayRoot,
} from '@qhands/receipt';
import { TaskBook, type TaskRow, type ActionRow } from './db.js';
import { assertTransition, type Status } from './status.js';
import { checkProof, haversineM, newNonceWord, type ProofMeta } from './proofChecks.js';
import { HandsError } from './errors.js';
import type { ChainPort, RegistryPort, WorkerVerifier, PolicyPort } from './ports.js';
import type { VerifierPort, TransferFacts } from '@qhands/chain';

export interface HandsConfig {
  wageCapMicro: bigint; // per task value cap, a physical proof is a signal, not a certainty
  minDwellSeconds: number;
  nonceMaxAgeSeconds: number;
  autoReleaseGraceHours: number; // deadline + this, agent silent -> release to worker
  maxDeadlineHours: number;
  arbiterSecret: string;
  requireAgentAccountMatchesRegistry: boolean;
  /** Secret that authenticates the agent-control challenges we issue (random per process unless set). */
  challengeSecret: string;
  challengeMaxAgeSeconds: number;
  /** Dry-run the policy contract before storing state / opening signature requests (default true). */
  policyPreflight: boolean;
  /** Refuse hire requests without a valid Ed25519 + ML-DSA-65 hybrid signature (default false: additive, backward compatible). */
  requireAgentPq: boolean;
  /** Custody v2 for new tasks (default true): 5-key threshold-4 escrow; the team's 3 keys are below the threshold; the worker pre-signs the no-show refund. */
  custodyV2: boolean;
  /**
   * Custody v3 for new tasks (default true; wins over v2): the hirer's key is NOT on the escrow. 4 keys [worker, workerB, verifierA, verifierB] at threshold 4 of 4.
   * The worker pre-signs the no-show refund with BOTH keys at accept, so the sweeper completes it with the two verifiers alone.
   */
  custodyV3: boolean;
}
export const defaultHandsConfig = (): HandsConfig => ({
  wageCapMicro: 10_000_000n, minDwellSeconds: 20, nonceMaxAgeSeconds: 2 * 3600, autoReleaseGraceHours: 24, maxDeadlineHours: 48,
  arbiterSecret: process.env.HANDS_ARBITER_SECRET ?? randomBytes(16).toString('hex'), requireAgentAccountMatchesRegistry: true,
  challengeSecret: process.env.HANDS_CHALLENGE_SECRET ?? randomBytes(24).toString('hex'), challengeMaxAgeSeconds: 600,
  policyPreflight: true, requireAgentPq: false, custodyV2: process.env.QHANDS_CUSTODY_V2 !== '0', custodyV3: process.env.QHANDS_CUSTODY_V3 !== '0',
});

export interface Deps {
  book: TaskBook; chain: ChainPort; registry: RegistryPort; workers: WorkerVerifier; verifier: VerifierPort; serviceKeys: HybridKeys;
  cfg?: Partial<HandsConfig>; now?: () => Date; rand?: (n: number) => Buffer;
  /** qhands_policy port. Present = the contract is the source of truth for task facts. */
  policy?: PolicyPort;
  /** SLH-DSA key of the daily history root (Q3). */
  historyKeys?: { secretKey: Uint8Array; publicKey: Uint8Array };
  /** Owner consent carried by a task (consentTx): the single-use ledger (share the MCP door's file ledger) and, for tests, the anchor reader. */
  consent?: { ledger?: ConsentLedger; read?: (tx: string) => Promise<ConsentAnchorRead>; maxAgeMs?: number };
}

const hex = z.string().regex(/^[0-9a-f]+$/i);
export const CreateTaskSchema = z.object({
  agentToken: z.string().regex(/^\d{1,18}$/, 'agentToken is the decimal registry token id'),
  agentAccount: z.string().length(50),
  agentPublicKey: hex.length(64),
  agentKemPublicKey: hex.min(64),
  question: z.string().min(3).max(500),
  place: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), label: z.string().max(120).default('') }),
  radiusM: z.number().int().min(50).max(5000),
  wageMicro: z.string().regex(/^[1-9]\d{0,17}$/),
  deadline: z.string().datetime(),
  country: z.string().regex(/^[A-Z0-9]{2}$/).optional(),
  /** Art. 12 record keeping: what the calling agent software declares about itself. Free text, no personal data. */
  agentClient: z.string().max(120).optional(), agentModel: z.string().max(80).optional(),
  control: z.object({ account: z.string().length(50), challenge: z.string().max(800), signature: z.record(z.record(z.string())) }).optional(),
  /** Optional owner consent: the hash of a QHC1 RegisterData anchor sent from the registry owner account for exactly this hire. */
  consentTx: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
});
export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;

export const ProofSubmitSchema = z.object({
  sealed: z.object({
    suite: z.literal('ml_kem768_x25519+aes-256-gcm'), kemCiphertext: hex, nonce: hex.length(24), ciphertext: hex.min(32).max(8_000_000),
    plaintextSha256: hex.length(64), ciphertextSha256: hex.length(64),
  }),
  meta: z.object({ nonceWord: z.string().min(3).max(64), capturedAt: z.string().datetime(), lat: z.number(), lon: z.number(), dwellSeconds: z.number().min(0).max(86400) }),
});

const NL = String.fromCharCode(10);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** QHD1 dispute record digest: what the agent signs when it rejects a proof (the verifier recomputes the same bytes). */
const disputeDigestHex = (policyTaskId: string, proofHash: string | null | undefined, reasonSha256: string) => sha(`QHD1|${policyTaskId}|${proofHash ? proofHash.toLowerCase() : 'none'}|${reasonSha256.toLowerCase()}`);
const sha256Bytes = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export type Role = 'agent' | 'worker';
export type TaskView = ReturnType<Hands['view']>;

export class Hands {
  readonly book: TaskBook; readonly chain: ChainPort; readonly registry: RegistryPort; readonly workers: WorkerVerifier; readonly verifier: VerifierPort; readonly keys: HybridKeys;
  readonly policy?: PolicyPort; readonly historyKeys?: { secretKey: Uint8Array; publicKey: Uint8Array };
  readonly cfg: HandsConfig; private clock: () => Date; private rand: (n: number) => Buffer;
  private badgeCache = new Map<string, { at: number; report: BadgeReport }>();
  private consentDeps: { ledger: ConsentLedger; read?: (tx: string) => Promise<ConsentAnchorRead>; maxAgeMs?: number };

  constructor(d: Deps) {
    this.book = d.book; this.chain = d.chain; this.registry = d.registry; this.workers = d.workers; this.verifier = d.verifier; this.keys = d.serviceKeys;
    this.policy = d.policy; this.historyKeys = d.historyKeys; this.cfg = { ...defaultHandsConfig(), ...d.cfg }; this.clock = d.now ?? (() => new Date()); this.rand = d.rand ?? randomBytes;
    this.consentDeps = { ledger: d.consent?.ledger ?? new ConsentLedger(), read: d.consent?.read, maxAgeMs: d.consent?.maxAgeMs };
  }
  now() { return this.clock(); }
  private iso() { return this.now().toISOString(); }
  private id(prefix: string) { return prefix + this.rand(5).toString('hex'); }
  private log(taskId: string, type: string, data: unknown = {}) { this.book.addEvent(taskId, this.iso(), type, data); }
  /** Records a task event from a route (QHT1 identity request / record). Only the listed types are accepted. */
  logEvent(taskId: string, type: 'identity_request' | 'identity_for_task', data: Record<string, unknown>) { this.task(taskId); this.log(taskId, type, data); }
  /** QHT1: the task-bound Verify & Access request (VRA) and record (VAA, worker record) made for this task, or null. */
  identityFor(id: string): { tag: string; policyTaskId: string; request: { hash: string; explorer: string } | null; audit: { hash: string; explorer: string } | null; record: { hash: string; explorer: string } | null } | null {
    const ev = this.book.events(id); const rec = [...ev].reverse().find(x => x.type === 'identity_for_task'); const req = [...ev].reverse().find(x => x.type === 'identity_request');
    const e = rec ?? req; if (!e) return null;
    const link = (h: unknown) => (typeof h === 'string' && h ? { hash: h, explorer: EXPLORER_TX(h) } : null);
    return { tag: String(e.data.tag), policyTaskId: String(e.data.policyTaskId), request: link(rec?.data.vraTx ?? req?.data.vraTx), audit: link(rec?.data.vaaTx), record: link(rec?.data.recordTx) };
  }

  private task(id: string): TaskRow { const t = this.book.getTask(id); if (!t) throw new HandsError('task_not_found', 404, 'No such task.'); return t; }
  private setStatus(t: TaskRow, to: Status, patch: Partial<TaskRow> = {}): TaskRow {
    assertTransition(t.status, to);
    this.book.updateTask(t.id, { ...patch, status: to }, this.iso());
    this.log(t.id, 'status', { from: t.status, to });
    return this.task(t.id);
  }
  private requireAuth(t: TaskRow, role: Role, secret: string | undefined) {
    const h = role === 'agent' ? t.agentSecretHash : t.workerSecretHash;
    if (!secret || !h || !eq(sha(secret), h)) throw new HandsError('unauthorized', 401, `Missing or wrong ${role} key for this task.`);
  }
  requireArbiter(secret: string | undefined) { if (!secret || !eq(secret, this.cfg.arbiterSecret)) throw new HandsError('unauthorized', 401, 'Arbiter key required.'); }

  /** Routes can mark tasks whose exact place is personal (a phone's consented location); once the task is over, the public place is coarsened to about 1 km. */
  readonly privatePlace: Array<(taskId: string) => boolean> = [];
  private publicPlace(t: TaskRow) {
    const over = ['released', 'refunded', 'cancelled', 'rejected', 'disputed', 'expired'].includes(t.status);
    if (over && this.privatePlace.some(f => f(t.id))) return { lat: Math.round(t.lat * 100) / 100, lon: Math.round(t.lon * 100) / 100, label: t.placeLabel + ' (rounded to about 1 km)' };
    return { lat: t.lat, lon: t.lon, label: t.placeLabel };
  }
  /** Public view of a task, without any secret and without the sealed blob. */
  view(t: TaskRow) {
    const link = (h: string | null) => (h ? { hash: h, explorer: EXPLORER_TX(h) } : null);
    return {
      id: t.id, status: t.status, agentToken: t.agentToken, agentAccount: t.agentAccount, ownerAccount: t.ownerAccount, question: t.question,
      place: this.publicPlace(t), radiusM: t.radiusM, wageMicro: t.wageMicro, wage: formatEUDemo(BigInt(t.wageMicro)) + ' EUDemo (test wage token)', deadline: t.deadline,
      worker: t.workerAccount, nonceWord: t.nonceWord, escrowAccount: t.escrowAccount, ...((c => (c ? { consent: c } : {}))(this.consentFor(t.id))), ...((x => (x ? { identityForTask: x } : {}))(this.identityFor(t.id))),
      custody: this.custodyOf(t),
      txs: { deploy: link(t.deployTx), fund: link(t.fundTx), release: link(t.releaseTx), refund: link(t.refundTx), anchor: link(t.anchorTx) },
      proof: t.proofCiphertextSha256 ? { plaintextSha256: t.proofPlaintextSha256, ciphertextSha256: t.proofCiphertextSha256, submittedAt: t.proofSubmittedAt } : null,
      pqSigned: !!t.pqKeyHash, mlDsaKeyHash: t.pqKeyHash,
      policy: this.policy ? { contract: this.inst(t), taskId: t.policyTaskId, country: t.country, controlAccount: t.controlAccount, decision: t.attestTx ? (t.refundTx || t.status === 'refunded' ? 'attest_refund' : t.releaseTx || t.status === 'released' ? 'attest_release' : null) : null, txs: { post: link(t.policyPostTx), accept: link(t.policyAcceptTx), submitProof: link(t.policySubmitTx), attest: link(t.attestTx), workerRecord: link(t.workerRecordTx) } } : null,
      rejectReason: t.rejectReason, verdict: t.verdict, receiptHash: t.receiptHash, anchorError: t.anchorError, createdAt: t.createdAt, updatedAt: t.updatedAt,
    };
  }

  /** Who can move this task's wage, stated per custody version. */
  custodyOf(t: TaskRow) {
    if (isV3(t)) return {
      version: 3, keys: ['worker', 'workerB', 'verifierA', 'verifierB'], credentialThreshold: 4, teamKeys: 2,
      release: 'worker + workerB + verifierA + verifierB', refund: 'the worker\'s two pre-signatures (both worker keys, made at accept) + verifierA + verifierB, after attest_refund; no hirer key, no live worker',
      limit: 'The hirer holds no key of the escrow. The team (verifier A + B, 2 keys) cannot move the wage anywhere except back to the hirer with the fixed pre-signed refund. Worker + both verifier services colluding could still move it without the contract decision.',
    };
    if (isV2(t)) return {
      version: 2, keys: ['agent', 'worker', 'verifierA', 'verifierB', 'workerB'], credentialThreshold: 4, teamKeys: 3,
      release: 'worker + workerB + verifierA + verifierB', refund: 'agent + verifierA + verifierB + the worker\'s pre-signed refund (exact wage, back to the hirer only)',
      limit: 'The team alone cannot move a locked wage anywhere except back to the hirer before payout.',
    };
    return { version: 1, keys: ['agent', 'worker', 'verifierA', 'verifierB'], credentialThreshold: 3, teamKeys: 3, release: 'worker + verifierA + verifierB', refund: 'agent + verifierA + verifierB', limit: 'Task from before custody v2: the team holds 3 of 4 keys at threshold 3.' };
  }

  // ------------------------------------------------------------------ Q2: Q-Seal attestations
  /** Hybrid (Ed25519 + ML-DSA-65) attestation of one lifecycle event. Hashes and tx references only. Never blocks the flow. */
  private seal(t: TaskRow, kind: QSealKind, actor: string, body: unknown, refs: Record<string, string> = {}) {
    try {
      const s = makeQSeal({ kind, taskId: t.id, at: this.iso(), actor, dataHash: dataHashOf(body), refs }, this.keys);
      this.book.addSeal(sealId(s), t.id, kind, s.receipt.at, JSON.stringify(s));
    } catch (e) { this.log(t.id, 'seal_failed', { kind, error: safeErr(e) }); }
  }
  qsealsFor(id: string): QSeal[] { this.task(id); return this.book.sealsForTask(id).map(j => JSON.parse(j) as QSeal); }

  // ------------------------------------------------------------------ agent control proof
  private usedChallenges = new Map<string, number>();
  private challengeMac(body: string) { return createHmac('sha256', this.cfg.challengeSecret).update(body).digest('hex'); }

  /** GET /agent-challenge: a single-use message the agent must sign with an account key (registry owner or agentWallet). */
  issueChallenge(agentToken: string, account: string) {
    z.string().regex(/^\d{1,18}$/).parse(agentToken); z.string().length(50).parse(account);
    const body = ['hands-agent-control/v1', `token:${agentToken}`, `account:${account}`, `issued:${this.iso()}`, `nonce:${this.rand(12).toString('hex')}`].join(NL);
    return { challenge: body + NL + 'mac:' + this.challengeMac(body), expiresInSeconds: this.cfg.challengeMaxAgeSeconds, how: 'Sign the challenge string as an account message (Concordium signMessage) with the registry owner or agentWallet key and send it as "control" in POST /tasks.' };
  }

  private async requireControl(inp: CreateTaskInput, owner: string, wallet: string | null) {
    const c = inp.control;
    if (!c) throw new HandsError('agent_control_required', 401, 'Prove control of the agent token: GET /agent-challenge, sign the message with the registry owner or agentWallet account key, and send it as "control".');
    if (c.account !== owner && c.account !== wallet) throw new HandsError('agent_control_account', 403, 'The signing account is neither the registry owner nor the agentWallet of this token.');
    const i = c.challenge.lastIndexOf(NL + 'mac:');
    const body = i < 0 ? '' : c.challenge.slice(0, i), mac = i < 0 ? '' : c.challenge.slice(i + 5);
    if (!body || !eq(mac, this.challengeMac(body))) throw new HandsError('agent_control_challenge', 401, 'The challenge was not issued by this service.');
    const f = Object.fromEntries(body.split(NL).slice(1).map(l => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]));
    if (f.token !== inp.agentToken || f.account !== c.account) throw new HandsError('agent_control_challenge', 401, 'The challenge was issued for a different token or account.');
    const age = this.now().getTime() - Date.parse(f.issued ?? '');
    if (!(age >= -5000 && age <= this.cfg.challengeMaxAgeSeconds * 1000)) throw new HandsError('agent_control_challenge', 401, 'The challenge expired. Fetch a new one.');
    if (this.usedChallenges.has(f.nonce)) throw new HandsError('agent_control_challenge', 401, 'This challenge was already used.');
    const v = await this.chain.verifyControl(c.account, c.challenge, c.signature as never);
    if (!v.ok) throw new HandsError('agent_control_failed', 403, 'The control signature does not verify against the on-chain keys of the account: ' + (v.reason ?? ''));
    this.usedChallenges.set(f.nonce, Date.now());
    for (const [k, t] of this.usedChallenges) if (Date.now() - t > this.cfg.challengeMaxAgeSeconds * 2000) this.usedChallenges.delete(k);
  }

  // ------------------------------------------------------------------ POST /tasks
  async createTask(raw: unknown): Promise<{ task: TaskView; agentKey: string; badge: Pick<BadgeReport, 'state' | 'reason'>; awaiting?: { kind: string; actionId: string; from: Role } }> {
    const inp = CreateTaskSchema.parse(raw);
    // Q1: hybrid signature of the agent over the exact request body
    const hire = (raw as Record<string, unknown>)?.hybrid as HireSig | undefined;
    let hireCheck: ReturnType<typeof verifyHire> | null = null;
    if (hire) { hireCheck = verifyHire(hire, raw as Record<string, unknown>, inp.agentToken); if (!hireCheck.ok) throw new HandsError('hire_signature_invalid', 401, 'The hybrid (Ed25519 + ML-DSA-65) signature on the hire request does not verify: ' + (hireCheck.reason ?? ''), { ed25519: hireCheck.ed25519, mldsa65: hireCheck.mldsa65 }); }
    else if (this.cfg.requireAgentPq) throw new HandsError('hire_signature_required', 401, 'This service requires the hire request to carry a hybrid Ed25519 + ML-DSA-65 signature ("hybrid").');
    const wage = BigInt(inp.wageMicro);
    if (wage > this.cfg.wageCapMicro) throw new HandsError('wage_over_cap', 422, `Per-task wage cap is ${formatEUDemo(this.cfg.wageCapMicro)} EUDemo (a physical proof is a signal, not a certainty).`);
    const deadline = Date.parse(inp.deadline);
    if (deadline <= this.now().getTime() + 5 * 60_000) throw new HandsError('deadline_too_soon', 422, 'Deadline must be at least 5 minutes ahead.');
    if (deadline > this.now().getTime() + this.cfg.maxDeadlineHours * 3600_000) throw new HandsError('deadline_too_far', 422, `Deadline must be within ${this.cfg.maxDeadlineHours} hours.`);
    // Agent gate: valid badge and a known owner. 'unknown' means "cannot post now, retry", never a silent pass.
    const badge = await this.registry.checkBadge(inp.agentToken);
    if (badge.state === 'unknown') throw new HandsError('registry_unknown', 503, 'The agent registry could not be read right now, so the badge cannot be confirmed. Retry shortly. Nothing was posted.', { reason: badge.reason, retryAfterSec: 20 });
    if (badge.state === 'invalid' || !badge.agent) throw new HandsError('agent_badge_invalid', 403, `This agent token has no valid Concordium badge: ${badge.reason}.`, { reason: badge.reason, checks: badge.checks });
    const owner = badge.agent.ownerAccount;
    if (!owner) throw new HandsError('owner_unknown', 403, 'The registry shows no owner for this agent.');
    if (hireCheck?.pqKeyHash && badge.pqKeyHash && badge.pqKeyHash.toLowerCase() !== hireCheck.pqKeyHash.toLowerCase()) throw new HandsError('pq_key_mismatch', 403, 'The ML-DSA-65 key that signed this hire request is not the key registered for this agent in the CIS-8004 registry metadata.', { registry: badge.pqKeyHash, signed: hireCheck.pqKeyHash });
    if (this.cfg.requireAgentAccountMatchesRegistry || this.policy) await this.requireControl(inp, owner, badge.agent.agentWallet);
    // owner consent only when the task carries one: re-read on chain now, used up once the task is stored
    const consent = inp.consentTx ? await this.checkConsent(inp, owner) : null;
    const useConsent = () => { if (consent && !this.consentDeps.ledger.tryConsume(consent.tx)) throw new HandsError('consent_replayed', 403, 'this consent anchor was already used for a hire'); };
    const agentKey = this.rand(24).toString('hex');
    const t: TaskRow = {
      id: this.id('T-'), agentToken: inp.agentToken, agentAccount: inp.agentAccount, ownerAccount: owner, agentPublicKey: inp.agentPublicKey.toLowerCase(), agentKemPublicKey: inp.agentKemPublicKey.toLowerCase(),
      question: inp.question, placeLabel: inp.place.label, lat: inp.place.lat, lon: inp.place.lon, radiusM: inp.radiusM, wageMicro: inp.wageMicro, deadline: new Date(deadline).toISOString(),
      status: 'posted', workerAccount: null, workerPublicKey: null, nonceWord: null, nonceIssuedAt: null, escrowAccount: null, escrowCredNumber: null,
      deployTx: null, fundTx: null, releaseTx: null, refundTx: null, proofSealedJson: null, proofMetaJson: null, proofPlaintextSha256: null, proofCiphertextSha256: null, proofSubmittedAt: null,
      rejectReason: null, verdict: null, releaseKeyIndexesJson: null, receiptJson: null, receiptHash: null, anchorTx: null, anchorDataHex: null, anchorError: null,
      agentSecretHash: sha(agentKey), workerSecretHash: null,
      pqKeyHash: hireCheck?.pqKeyHash ?? null, hireSigJson: hire ? JSON.stringify(hire) : null,
      controlAccount: null, policyTaskId: null, policyPostTx: null, policyAcceptTx: null, policySubmitTx: null, attestTx: null, workerRecordTx: null, country: null, policyInstance: this.policy ? CURRENT_POLICY_INSTANCE : null,
      custodyVersion: this.cfg.custodyV3 ? '3' : this.cfg.custodyV2 ? '2' : null, workerPublicKeyB: null,
      createdAt: this.iso(), updatedAt: this.iso(),
    };
    let awaiting: { kind: string; actionId: string; from: Role } | undefined;
    if (this.policy) {
      // the contract is the source of truth: the controlling account posts the task on chain, then the task becomes visible
      const control = inp.control!.account; const country = inp.country ?? '00';
      t.controlAccount = control; t.country = country;
      t.escrowCredNumber = await this.chain.allocateCredNumber(t.id); t.escrowAccount = await this.chain.escrowAddressFor(t.escrowCredNumber);
      const paramHex = policyParams.postTask({ agentToken: t.agentToken, escrow: t.escrowAccount, wage: t.wageMicro, deadlineMs: deadline, country }).toString('hex');
      if (this.cfg.policyPreflight) { const pf = await this.policy.preflight({ sender: control, method: 'post_task', paramHex }); if (!pf.ok) throw new HandsError('policy_refused', 403, `The policy contract would refuse this task (${pf.reject ?? 'rejected'}). Nothing was posted.`, { reject: pf.reject, chainTxSent: false }); }
      useConsent(); this.book.insertTask(t);
      const act = await this.openPolicyAction(t, 'policy_post', control, 'post_task', paramHex, 'agent');
      awaiting = { kind: 'policy_post', actionId: act.id, from: 'agent' };
    } else { useConsent(); this.book.insertTask(t); }
    this.log(t.id, 'posted', { agentToken: t.agentToken, badge: badge.state, pqSigned: !!hireCheck, ...(inp.agentClient ? { agentClient: inp.agentClient } : {}), ...(inp.agentModel ? { agentModel: inp.agentModel } : {}) });
    if (consent) this.log(t.id, 'owner_consent', consent);
    this.seal(t, 'post', inp.agentAccount, { agentToken: t.agentToken, question: sha(t.question), wage: t.wageMicro, deadline: t.deadline, hire: hire ? envelopeHash(hire) : null }, { ...(hire ? { hireSigSha256: envelopeHash(hire) } : {}) });
    return { task: this.view(t), agentKey, badge: { state: badge.state, reason: badge.reason }, ...(awaiting ? { awaiting } : {}) };
  }

  /** Re-verifies a QHC1 owner consent anchor on chain for exactly this hire, without using it up (createTask consumes it once the task is stored). */
  private async checkConsent(inp: CreateTaskInput, owner: string): Promise<{ tx: string; questionHash: string; sender: string }> {
    const question = hireHumanQuestion({ agentToken: inp.agentToken, question: inp.question, place: inp.place, radiusM: inp.radiusM, wageMicro: inp.wageMicro, deadline: inp.deadline });
    const v = await verifyConsent({ txHash: inp.consentTx!, question, ownerAccount: owner, ledger: this.consentDeps.ledger, read: this.consentDeps.read, maxAgeMs: this.consentDeps.maxAgeMs, now: this.now().getTime(), consume: false });
    if (!v.ok) throw new HandsError('consent_' + v.code, v.code === 'unreadable' ? 503 : 403, `Owner consent refused (${v.code}): ${v.reason}. Nothing was posted.`, { chainTxSent: false });
    return { tx: inp.consentTx!.toLowerCase(), questionHash: v.questionHash, sender: v.sender };
  }
  /** The owner consent a task was posted with (QHC1 anchor tx and question hash), or null. */
  consentFor(id: string): { tx: string; questionHash: string } | null {
    const e = this.book.events(id).find(x => x.type === 'owner_consent');
    return e ? { tx: e.data.tx as string, questionHash: e.data.questionHash as string } : null;
  }

  // ------------------------------------------------------------------ GET /tasks/nearby
  nearby(lat: number, lon: number, radiusKm = 25) {
    return this.book.listTasks({ status: 'posted' })
      .filter(t => !this.policy || !!t.policyTaskId)
      .filter(t => Date.parse(t.deadline) > this.now().getTime())
      .map(t => ({ t, d: haversineM(lat, lon, t.lat, t.lon) }))
      .filter(x => x.d <= radiusKm * 1000)
      .sort((a, b) => a.d - b.d)
      .map(({ t, d }) => ({ ...this.view(t), distanceM: Math.round(d), escrow: 'created when a worker accepts' }));
  }

  // ------------------------------------------------------------------ GET /tasks/:id/who
  async who(id: string) {
    const t = this.task(id);
    const cached = this.badgeCache.get(t.agentToken);
    let report = cached && Date.now() - cached.at < 60_000 ? cached.report : undefined;
    if (!report) { report = await this.registry.checkBadge(t.agentToken); if (report.state !== 'unknown') this.badgeCache.set(t.agentToken, { at: Date.now(), report }); }
    // R35: one call to Concordium's registry MCP (convenience) next to the chain read (authority). No reputation: only identity facts (R16).
    const wib = this.registry.whoIsBehind ? await this.registry.whoIsBehind(t.agentToken).catch(() => undefined) : undefined;
    return {
      taskId: t.id,
      agentToken: t.agentToken,
      ownerAccount: t.ownerAccount,
      badge: { state: report.state, reason: report.reason, checks: report.checks },
      cardHashMatch: report.checks.hashMatchesChain,
      cardSha256: report.cardSha256,
      card: report.card,
      registeredAt: report.agent?.registeredAt ?? null,
      registryAgeDays: report.agent ? registryAgeDays(report.agent, this.now().getTime()) : null,
      pqKeyHash: report.pqKeyHash,
      /** Q1: the hire request carried a valid Ed25519 + ML-DSA-65 hybrid signature, and which ML-DSA key signed it */
      pq_signed: !!t.pqKeyHash,
      ml_dsa_key_hash: t.pqKeyHash,
      pq_registry_match: !t.pqKeyHash ? 'not_signed' : !report.pqKeyHash ? 'not_in_registry' : report.pqKeyHash.toLowerCase() === t.pqKeyHash.toLowerCase() ? 'match' : 'mismatch',
      /** R33: the three separate controls of one agent */
      controls: {
        identityOwner: { account: t.ownerAccount, what: 'The identity: owns the registry token. Can change the card, the payment wallet and revoke the agent.' },
        signer: { account: t.agentAccount, pqKeyHash: t.pqKeyHash, what: 'Signs the hire requests of this agent, and funds its escrows.' },
        paymentWallet: { account: report.agent?.agentWallet ?? null, separateFromOwner: !!report.agent?.agentWallet && report.agent.agentWallet !== t.ownerAccount, what: 'Where payments to the agent are routed (registry agentWallet).' },
      },
      convenience: wib?.convenience ?? null,
      authority: wib?.authority ?? null,
      ownerAgrees: wib?.ownerAgrees ?? null,
      note: 'Read from the CIS-8004 registry <12802,0> directly. state "unknown" means the read failed, not that the agent is bad.',
    };
  }

  // ------------------------------------------------------------------ POST /tasks/:id/accept
  /** Extra refusals registered by routes (for example: a task assigned to one worker account). Run before anything is created. */
  readonly acceptGuards: Array<(taskId: string, workerAccount: string) => void> = [];
  /** Checks the worker key secret of a task (used by routes that act for the worker on a separate device after the worker's own signed hand-over). */
  authWorker(id: string, secret: string | undefined) { this.requireAuth(this.task(id), 'worker', secret); }
  async accept(id: string, body: { workerAccount: string; workerPublicKey: string; workerPublicKeyB?: string }) {
    const b = z.object({ workerAccount: z.string().length(50), workerPublicKey: hex.length(64), workerPublicKeyB: hex.length(64).optional() }).parse(body);
    for (const g of this.acceptGuards) g(id, b.workerAccount);
    let t = this.task(id);
    const v2 = hasWorkerB(t), v3 = isV3(t);
    if (t.status !== 'posted') throw new HandsError('not_open', 409, `Task is ${t.status}, only posted tasks can be accepted.`);
    if (Date.parse(t.deadline) <= this.now().getTime()) throw new HandsError('deadline_passed', 409, 'The task deadline has passed.');
    if (this.policy && !t.policyTaskId) throw new HandsError('policy_pending', 409, 'The task is not on the policy contract yet (the agent has not signed post_task).');
    let check: { level: string; label: string };
    let recordTx: string | null = null;
    if (this.policy) {
      // the contract decides: a valid, unexpired WorkerRecord with a matching residence. The DEV allow-list only requests a labelled DEMO record.
      const wv = await withPolicyInstance(this.inst(t), () => this.policy!.viewWorker(b.workerAccount));
      if (!wv.ok && wv.reject !== 'WorkerNotFound') throw new HandsError('policy_unknown', 503, 'The policy contract could not be read right now. Retry shortly.', { error: wv.error ?? wv.reject });
      if (!wv.ok) {
        const dev = await this.workers.verify(b.workerAccount);
        if (!dev.ok) throw new HandsError('worker_not_verified', 403, `No worker record on the policy contract and this account is not a TEAM DEMO account; verify with Concordium Verify & Access at /w/me (${dev.reason ?? dev.level}).`, { level: dev.level });
        const rec = await this.verifier.recordWorker({ workerAccount: b.workerAccount, mode: 'DEV_DEMO', residence: t.country && t.country !== '00' ? t.country : 'DK' });
        recordTx = rec.recordTx;
        check = { level: 'DEV_DEMO', label: 'TEAM DEMO worker record (labelled demo VAA, not a verified identity)' };
      } else if (wv.value.vaaTx === DEMO_VAA) check = { level: 'DEV_DEMO', label: `TEAM DEMO worker record until ${new Date(wv.value.expiresMs).toISOString().slice(0, 10)} (labelled demo VAA, not a verified identity)` };
      else check = { level: 'V1_RECORD', label: `Worker record on the policy contract until ${new Date(wv.value.expiresMs).toISOString().slice(0, 10)}, residence ${wv.value.residence}` };
    } else {
      const dev = await this.workers.verify(b.workerAccount);
      if (!dev.ok) throw new HandsError('worker_not_verified', 403, `Worker not verified (${dev.level}): ${dev.reason ?? 'no reason given'}`, { level: dev.level });
      check = { level: dev.level, label: dev.label };
    }
    if (t.agentPublicKey === b.workerPublicKey.toLowerCase()) throw new HandsError('key_reuse', 422, 'Worker key must differ from the agent key.');
    if (v2 && !b.workerPublicKeyB) throw new HandsError('second_worker_key_required', 422, v3 ? 'This task uses custody v3: send workerPublicKeyB, a second key of the worker (the escrow is the worker\'s two keys and the two verifiers at 4 of 4; the hirer holds no key).' : 'This task uses custody v2: send workerPublicKeyB, a second key of the worker (the escrow has 5 keys at threshold 4, so the team\'s 3 keys cannot move the wage).');
    const keyB = v2 ? b.workerPublicKeyB!.toLowerCase() : null;
    if (keyB && (keyB === b.workerPublicKey.toLowerCase() || keyB === t.agentPublicKey)) throw new HandsError('key_reuse', 422, 'The worker\'s two keys must differ from each other and from the agent key.');
    let acceptParamHex = '';
    if (this.policy) {
      acceptParamHex = policyParams.taskId(BigInt(t.policyTaskId!)).toString('hex');
      if (this.cfg.policyPreflight) { const pf = await withPolicyInstance(this.inst(t), () => this.policy!.preflight({ sender: b.workerAccount, method: 'accept', paramHex: acceptParamHex })); if (!pf.ok) throw new HandsError('policy_refused', 403, `The policy contract refuses this worker (${pf.reject ?? 'rejected'}).`, { reject: pf.reject, chainTxSent: false }); }
    }
    await this.chain.ensureAllowListed(b.workerAccount); // the wage token only accepts allow-listed recipients
    const credNumber = this.policy ? t.escrowCredNumber! : await this.chain.allocateCredNumber(t.id);
    const vk = await this.verifier.provision(t.id); // the verifier process generates and keeps the private keys; we only learn the public keys
    const prep = await this.chain.prepareEscrow({ ...(v3 ? {} : { agentPublicKey: t.agentPublicKey }), workerPublicKey: b.workerPublicKey.toLowerCase(), ...(keyB ? { workerPublicKeyB: keyB } : {}), verifierA: { publicKey: vk.verifierA }, verifierB: { publicKey: vk.verifierB }, credNumber, taskId: t.id });
    if (this.policy && prep.address !== t.escrowAccount) throw new HandsError('escrow_address_mismatch', 500, 'The escrow address derived at accept differs from the one posted on the contract.');
    const workerKey = this.rand(24).toString('hex');
    t = this.setStatus(t, 'accepted', { workerAccount: b.workerAccount, workerPublicKey: b.workerPublicKey.toLowerCase(), nonceWord: newNonceWord(this.rand), nonceIssuedAt: this.iso(), escrowAccount: prep.address, escrowCredNumber: credNumber, workerSecretHash: sha(workerKey), ...(recordTx ? { workerRecordTx: recordTx } : {}), ...(keyB ? { workerPublicKeyB: keyB } : {}) });
    this.book.insertAction({ id: this.id('A-'), taskId: t.id, kind: 'escrow_deploy', paramsJson: JSON.stringify(prep), digest: prep.digestHex, rolesNeeded: v3 ? ['worker'] : ['agent', 'worker'], sigs: {}, state: 'open', resultTx: null, error: null, createdAt: this.iso() });
    if (v2) {
      // the worker pre-signs the one no-show refund now, while present: escrow nonce 1, the whole wage, back to the hirer. Nothing is funded before it is signed.
      if (!this.chain.sponsorAddress) throw new HandsError('custody_v2_unavailable', 501, 'This service cannot build the pre-signed refund.');
      const rp = presignedRefundParams({ escrow: prep.address, agentAccount: t.agentAccount, micro: t.wageMicro, sponsor: await this.chain.sponsorAddress(), deadline: t.deadline, taskId: t.id, ...(v3 ? { version: 3 as const } : {}) });
      this.book.insertAction({ id: this.id('A-'), taskId: t.id, kind: 'refund_presign', paramsJson: JSON.stringify(rp), digest: await this.chain.transferDigest(rp), rolesNeeded: ['worker'], sigs: {}, state: 'open', resultTx: null, error: null, createdAt: this.iso() });
    }
    let awaiting: { kind: string; actionId: string; from: Role } | undefined;
    if (this.policy) { const pa = await this.openPolicyAction(t, 'policy_accept', b.workerAccount, 'accept', acceptParamHex, 'worker'); awaiting = { kind: 'policy_accept', actionId: pa.id, from: 'worker' }; }
    this.seal(t, 'accept', b.workerAccount, { worker: b.workerAccount, escrow: prep.address }, { ...(recordTx ? { workerRecordTx: recordTx } : {}) });
    return { task: this.view(t), workerKey, nonceWord: t.nonceWord, nonceIssuedAt: t.nonceIssuedAt, escrowAccount: prep.address, verification: { level: check.level, label: check.label }, ...(awaiting ? { awaiting } : {}) };
  }

  // ------------------------------------------------------------------ policy contract actions (signed remotely by the account owners)
  /** The task's own qhands_policy instance: set at creation; rows from before the column are on the first instance <13225,0>. */
  private inst(t: TaskRow): string | null { return this.policy ? (t.policyInstance ?? POLICY_INSTANCES[0] ?? CURRENT_POLICY_INSTANCE) : null; }

  private async openPolicyAction(t: TaskRow, kind: 'policy_post' | 'policy_accept' | 'policy_submit_proof', sender: string, method: string, paramHex: string, role: Role): Promise<ActionRow> {
    const call = await withPolicyInstance(this.inst(t), () => this.policy!.prepareCall({ sender, method, paramHex }));
    const act: ActionRow = { id: this.id('A-'), taskId: t.id, kind, paramsJson: JSON.stringify({ call }), digest: await this.policy!.digest(call), rolesNeeded: [role], sigs: {}, state: 'open', resultTx: null, error: null, createdAt: this.iso() };
    this.book.insertAction(act);
    return act;
  }

  // ------------------------------------------------------------------ signature requests
  /** Actions that still need a signature from `role`. Expired requests are rebuilt with fresh parameters. */
  async pending(id: string, role: Role, secret: string | undefined) {
    const t = this.task(id); this.requireAuth(t, role, secret);
    const out = [];
    for (const a of this.book.actionsForTask(id)) {
      if (a.state !== 'open' || !a.rolesNeeded.includes(role) || a.sigs[role]) continue;
      const fresh = await this.refreshIfExpired(t, a);
      // wallet path for the worker's own contract calls: the same call, sponsor-signed, for sendSponsoredTransaction in the Concordium Browser Wallet
      let walletTx: string | undefined;
      if (role === 'worker' && (fresh.kind === 'policy_accept' || fresh.kind === 'policy_submit_proof') && this.policy?.sponsorForWallet) {
        try { const { call } = JSON.parse(fresh.paramsJson) as { call: PolicyCallParams }; walletTx = await this.policy.sponsorForWallet(call); } catch { /* the signature path still works */ }
      }
      const needsB = role === 'worker' && ((isV2(t) && (fresh.kind === 'escrow_deploy' || fresh.kind === 'release')) || (isV3(t) && (fresh.kind === 'escrow_deploy' || fresh.kind === 'release' || fresh.kind === 'refund_presign')));
      out.push({ actionId: fresh.id, kind: fresh.kind, role, digest: fresh.digest, params: JSON.parse(fresh.paramsJson), rolesNeeded: fresh.rolesNeeded, signed: Object.keys(fresh.sigs), ...(walletTx ? { walletTx } : {}), ...(needsB ? { signatureB: 'required: also sign this digest with your second key (workerB)' } : {}), ...(fresh.kind === 'refund_presign' ? { note: isV3(t) ? 'Custody v3: pre-sign, with BOTH of your keys, the one refund the escrow can make without you: the whole wage back to the hirer, escrow nonce 1, memo QHR3:<task>. Check sender, recipient, amount, nonce and memo before signing.' : 'Custody v2: pre-sign the refund the escrow can make without you: the whole wage back to the hirer, escrow nonce 1. Check sender, recipient, amount, nonce and memo before signing.' } : {}) });
    }
    return out;
  }

  private async refreshIfExpired(t: TaskRow, a: ActionRow): Promise<ActionRow> {
    const p = JSON.parse(a.paramsJson);
    const isPolicy = a.kind === 'policy_post' || a.kind === 'policy_accept' || a.kind === 'policy_submit_proof';
    if (a.kind === 'refund_presign' || (a.kind === 'refund' && hasWorkerB(t))) return a; // fixed at accept; never rebuilt (the worker may be gone)
    const exp: number = isPolicy ? (p.call as PolicyCallParams).expirySec : a.kind === 'escrow_deploy' ? (p as PreparedEscrow).expirySec : (p as TransferParams).expirySec;
    if (exp > Math.floor(this.now().getTime() / 1000) + 120) return a;
    if (isPolicy) {
      const c = p.call as PolicyCallParams; const call = await withPolicyInstance(c.contract ?? this.inst(t), () => this.policy!.prepareCall({ sender: c.sender, method: c.method, paramHex: c.paramHex }));
      this.book.updateAction(a.id, { paramsJson: JSON.stringify({ call }), digest: await this.policy!.digest(call), sigs: {} });
    } else if (a.kind === 'escrow_deploy') {
      const vk = await this.verifier.provision(t.id);
      const prep = await this.chain.prepareEscrow({ ...(isV3(t) ? {} : { agentPublicKey: t.agentPublicKey }), workerPublicKey: t.workerPublicKey!, ...(t.workerPublicKeyB ? { workerPublicKeyB: t.workerPublicKeyB } : {}), verifierA: { publicKey: vk.verifierA }, verifierB: { publicKey: vk.verifierB }, credNumber: t.escrowCredNumber!, taskId: t.id });
      this.book.updateAction(a.id, { paramsJson: JSON.stringify(prep), digest: prep.digestHex, sigs: {} });
    } else {
      const np = await this.chain.prepareTransfer({ sender: p.sender, recipient: p.recipient, micro: BigInt(p.micro), numSignatures: p.numSignatures, ...(p.memo ? { memo: p.memo } : {}) });
      this.book.updateAction(a.id, { paramsJson: JSON.stringify(np), digest: await this.chain.transferDigest(np), sigs: {} });
    }
    return this.book.getAction(a.id)!;
  }

  async submitSignature(id: string, role: Role, secret: string | undefined, body: { actionId: string; signature: string; signatureB?: string }) {
    const b = z.object({ actionId: z.string(), signature: hex.length(128), signatureB: hex.length(128).optional() }).parse(body);
    const t = this.task(id); this.requireAuth(t, role, secret);
    const a = this.book.getAction(b.actionId);
    if (!a || a.taskId !== id) throw new HandsError('action_not_found', 404, 'No such action for this task.');
    if (a.state !== 'open') throw new HandsError('action_closed', 409, `Action is ${a.state}.`);
    if (!a.rolesNeeded.includes(role)) throw new HandsError('wrong_role', 403, `Action does not need a ${role} signature.`);
    const pub = await this.signerPublicKey(t, a, role);
    if (!verifyKeySig(a.digest, b.signature, pub)) throw new HandsError('bad_signature', 422, 'Signature does not verify over the action digest with your registered key. (If the request was refreshed, fetch pending again.)');
    const sigs: Record<string, string> = { ...a.sigs, [role]: b.signature };
    if (role === 'worker' && ((isV2(t) && (a.kind === 'escrow_deploy' || a.kind === 'release')) || (isV3(t) && (a.kind === 'escrow_deploy' || a.kind === 'release' || a.kind === 'refund_presign')))) {
      if (!b.signatureB) throw new HandsError('second_signature_required', 422, `Custody v${isV3(t) ? 3 : 2}: this action also needs signatureB, the same digest signed with your second key (workerB).`);
      if (!verifyKeySig(a.digest, b.signatureB, t.workerPublicKeyB!)) throw new HandsError('bad_signature', 422, 'signatureB does not verify over the action digest with your second key.');
      sigs.workerB = b.signatureB;
    }
    this.book.updateAction(a.id, { sigs });
    if (a.kind === 'refund_presign') {
      this.book.updateAction(a.id, { state: 'done' });
      this.log(id, 'refund_presigned', { digest: a.digest });
      const dep = this.book.actionsForTask(id).find(x => x.kind === 'escrow_deploy' && x.state === 'open' && x.rolesNeeded.every(r => x.sigs[r]));
      if (dep && (!this.policy || this.task(id).policyAcceptTx)) { await this.execute(this.task(id), dep); return { task: this.view(this.task(id)), executed: true, waitingFor: [] as string[] }; }
      return { task: this.view(this.task(id)), executed: false, waitingFor: [] as string[] };
    }
    if (!a.rolesNeeded.every(r => sigs[r])) return { task: this.view(this.task(id)), executed: false, waitingFor: a.rolesNeeded.filter(r => !sigs[r]) };
    if (this.policy && a.kind === 'escrow_deploy' && !this.task(id).policyAcceptTx) return { task: this.view(this.task(id)), executed: false, waitingFor: ['policy_accept'] };
    if (a.kind === 'escrow_deploy' && !this.presignDone(id)) return { task: this.view(this.task(id)), executed: false, waitingFor: ['refund_presign'] };
    await this.execute(this.task(id), this.book.getAction(a.id)!);
    return { task: this.view(this.task(id)), executed: true, waitingFor: [] as string[] };
  }

  /**
   * Wallet path: the worker's wallet signed and sent the sponsored call itself. We wait for finalization and accept it only if the chain shows
   * exactly this call: same sender, same entrypoint, same parameters, on this task's policy instance. The contract's own answer decides.
   */
  /**
   * The wallet sent the worker's own contract call, but the page never reported it (the wallet answered late, or a retry hit "Duplicate nonce"
   * because the sponsored transaction was already on chain). Anyone may report the hash: the transaction itself is the authorization; it is
   * checked on chain exactly as in walletSent (sender = this task's worker account, method, parameter and contract equal the open action).
   * Without a hash, the worker account's recent transactions are read from the public wallet-proxy to find it.
   */
  async walletTxFound(id: string, body: { txHash?: string }) {
    const t = this.task(id);
    const a = this.book.actionsForTask(id).find(x => x.state === 'open' && (x.kind === 'policy_accept' || x.kind === 'policy_submit_proof'));
    if (!a) throw new HandsError('action_not_found', 404, 'No open wallet action for this task.');
    let txHash = body?.txHash ? hex.length(64).parse(body.txHash) : '';
    if (!txHash) {
      const { call } = JSON.parse(a.paramsJson) as { call: PolicyCallParams };
      const r = await fetch(`https://wallet-proxy.testnet.concordium.com/v1/accTransactions/${call.sender}?limit=20&order=descending`);
      const j = await r.json().catch(() => ({})) as { transactions?: Array<{ transactionHash: string; details?: { outcome?: string; events?: string[] } }> };
      const hit = (j.transactions ?? []).find(x => x.details?.outcome === 'success' && (x.details.events ?? []).some(e => e.includes(`function= ${call.method}`) && e.includes(`message=${call.paramHex}`)));
      if (!hit) throw new HandsError('wallet_tx_not_found', 404, 'No matching transaction from the worker account was found on chain yet.');
      txHash = hit.transactionHash;
    }
    return this.walletSent(id, undefined, { actionId: a.id, txHash }, true);
  }
  async walletSent(id: string, secret: string | undefined, body: { actionId: string; txHash: string }, chainIsAuth = false) {
    const b = z.object({ actionId: z.string(), txHash: hex.length(64) }).parse(body);
    const t = this.task(id); if (!chainIsAuth) this.requireAuth(t, 'worker', secret);
    const a = this.book.getAction(b.actionId);
    if (!a || a.taskId !== id) throw new HandsError('action_not_found', 404, 'No such action for this task.');
    if (a.state !== 'open') throw new HandsError('action_closed', 409, `Action is ${a.state}.`);
    if (a.kind !== 'policy_accept' && a.kind !== 'policy_submit_proof') throw new HandsError('wrong_action', 422, 'Only the worker\'s own contract calls can be sent by the wallet.');
    if (!this.policy?.waitTx) throw new HandsError('wallet_path_unavailable', 501, 'This service cannot read wallet transactions.');
    const { call } = JSON.parse(a.paramsJson) as { call: PolicyCallParams };
    const tx = await withPolicyInstance(this.inst(t), () => this.policy!.waitTx!(b.txHash.toLowerCase()));
    if (tx.sender !== call.sender) throw new HandsError('wallet_tx_mismatch', 422, 'The transaction was not sent by the worker account of this task.');
    if (tx.ok && (tx.method !== call.method || (tx.paramHex ?? '') !== call.paramHex || tx.contract !== this.inst(t))) throw new HandsError('wallet_tx_mismatch', 422, 'The transaction is not this task\'s contract call.');
    await this.execute(this.task(id), { ...a, sigs: { ...a.sigs, worker: 'wallet' } }, tx);
    return { task: this.view(this.task(id)), executed: true, tx: { hash: tx.hash, explorer: tx.explorer, ok: tx.ok, reject: tx.reject } };
  }

  /** The public key that must have produced the signature for this role and action. */
  private async signerPublicKey(t: TaskRow, a: ActionRow, role: Role): Promise<string> {
    if (a.kind === 'fund' || a.kind === 'policy_post' || a.kind === 'policy_accept' || a.kind === 'policy_submit_proof') {
      // These transactions are sent by an ordinary account (funding account, controlling account, worker account): its key is read from the chain.
      const sender = a.kind === 'fund' ? t.agentAccount : (JSON.parse(a.paramsJson).call as PolicyCallParams | undefined)?.sender ?? t.agentAccount;
      const s = await this.chain.readEscrowStructure(sender);
      const k = s.keys[0];
      if (!k) throw new HandsError('agent_account_keys', 422, 'Could not read the funding account key from the chain.');
      return k;
    }
    return role === 'agent' ? t.agentPublicKey : t.workerPublicKey!;
  }

  // ------------------------------------------------------------------ execution of fully signed actions
  private presign(taskId: string) { return this.book.actionsForTask(taskId).find(x => x.kind === 'refund_presign'); }
  /** v1 tasks have no pre-signed refund; v2 tasks need it signed before the escrow is created. */
  private presignDone(taskId: string) { const t = this.task(taskId); if (!hasWorkerB(t)) return true; const p = this.presign(taskId); return !!p && p.state === 'done' && !!p.sigs.worker && (!isV3(t) || !!p.sigs.workerB); }
  private ctx(t: TaskRow) { return { agentId: t.agentToken, workerId: t.workerAccount ?? undefined }; }

  private async execute(t: TaskRow, a: ActionRow, sent?: PolicyTx): Promise<void> {
    try {
      if (a.kind === 'policy_post' || a.kind === 'policy_accept' || a.kind === 'policy_submit_proof') return await this.execPolicy(t, a, sent);
      if (a.kind === 'escrow_deploy') return await this.execDeploy(t, a);
      if (a.kind === 'fund') return await this.execFund(t, a);
      if (a.kind === 'release') return await this.execRelease(t, a);
      if (a.kind === 'refund') return await this.execRefund(t, a);
    } catch (e) {
      if (e instanceof HandsError) throw e;
      const msg = safeErr(e);
      this.book.updateAction(a.id, { state: 'failed', error: msg });
      this.log(t.id, 'action_failed', { kind: a.kind, error: msg });
      throw new HandsError('chain_action_failed', 502, `On-chain step ${a.kind} failed: ${msg}`, { actionId: a.id });
    }
  }

  /** Sends a fully signed, sponsored call to the policy contract and records the result. A contract reject closes the action and, for post and accept, the task. */
  private async execPolicy(t: TaskRow, a: ActionRow, sent?: PolicyTx) {
    const { call } = JSON.parse(a.paramsJson) as { call: PolicyCallParams };
    const tx = sent ?? await this.policy!.submit(call, a.sigs.agent ?? a.sigs.worker!, a.digest);
    if (!tx.ok) {
      this.book.updateAction(a.id, { state: 'failed', resultTx: tx.hash, error: `contract rejected: ${tx.reject}` });
      this.log(t.id, 'policy_rejected', { kind: a.kind, reject: tx.reject, tx: tx.hash });
      if (a.kind !== 'policy_submit_proof') this.setStatus(this.task(t.id), 'cancelled');
      throw new HandsError('policy_refused', 409, `The policy contract rejected ${call.method} on chain (${tx.reject}).`, { reject: tx.reject, tx: tx.hash, explorer: tx.explorer });
    }
    this.book.updateAction(a.id, { state: 'done', resultTx: tx.hash });
    if (a.kind === 'policy_post') {
      const id = taskIdFromEvents(tx.events);
      if (!id) throw new Error('post_task succeeded but no TaskPosted event was found');
      this.book.updateTask(t.id, { policyTaskId: id, policyPostTx: tx.hash }, this.iso());
      this.log(t.id, 'policy_posted', { policyTaskId: id, tx: tx.hash });
      this.seal(this.task(t.id), 'post', t.controlAccount!, { policyTaskId: id, escrow: t.escrowAccount, wage: t.wageMicro }, { policyPostTx: tx.hash });
    } else if (a.kind === 'policy_accept') {
      this.book.updateTask(t.id, { policyAcceptTx: tx.hash }, this.iso());
      this.log(t.id, 'policy_accepted', { tx: tx.hash });
      const dep = this.book.actionsForTask(t.id).find(x => x.kind === 'escrow_deploy' && x.state === 'open' && x.rolesNeeded.every(r => x.sigs[r]));
      if (dep && this.presignDone(t.id)) await this.execute(this.task(t.id), dep);
    } else {
      this.book.updateTask(t.id, { policySubmitTx: tx.hash }, this.iso());
      this.log(t.id, 'policy_proof_submitted', { tx: tx.hash });
    }
  }

  private async execDeploy(t: TaskRow, a: ActionRow) {
    const prep = JSON.parse(a.paramsJson) as PreparedEscrow;
    if (!this.presignDone(t.id)) throw new HandsError('refund_not_presigned', 409, 'Custody v2: the worker has not pre-signed the no-show refund yet, so the escrow is not created and nothing is funded.');
    const vs = await this.verifier.cosignDeploy({ taskId: t.id, prep, ...(a.sigs.agent ? { agentSig: a.sigs.agent } : {}), workerSig: a.sigs.worker!, ...(a.sigs.workerB ? { workerSigB: a.sigs.workerB } : {}) });
    const created = await this.chain.submitEscrow(prep, { ...(a.sigs.agent ? { agent: a.sigs.agent } : {}), worker: a.sigs.worker!, verifierA: vs.verifierA, verifierB: vs.verifierB, ...(a.sigs.workerB ? { workerB: a.sigs.workerB } : {}) });
    this.book.updateAction(a.id, { state: 'done', resultTx: created.txHash });
    this.book.updateTask(t.id, { deployTx: created.txHash }, this.iso());
    this.log(t.id, 'escrow_deployed', { escrow: created.address, tx: created.txHash });
    await this.chain.ensureAllowListed(created.address);
    const consent = this.consentFor(t.id);
    const params = await this.chain.prepareTransfer({ sender: t.agentAccount, recipient: created.address, micro: BigInt(t.wageMicro), numSignatures: 1, memo: consent ? fundMemo(consent.tx) : `QHF0:${t.id}` });  // every wage-fund transfer names its task (QHF0) or the owner's consent anchor (QHF1)
    this.book.insertAction({ id: this.id('A-'), taskId: t.id, kind: 'fund', paramsJson: JSON.stringify(params), digest: await this.chain.transferDigest(params), rolesNeeded: ['agent'], sigs: {}, state: 'open', resultTx: null, error: null, createdAt: this.iso() });
  }

  /** R32: before any money moves, owner and status are re-read from finalized chain state (not from the hosted convenience check). */
  private async requireAgentStillValid(t: TaskRow) {
    const b = await this.registry.checkBadge(t.agentToken);
    if (b.state === 'unknown') throw new HandsError('registry_unknown', 503, 'The agent registry could not be read from chain right now, so no money moves. Retry shortly.', { reason: b.reason, retryable: true });
    if (b.state === 'invalid' || !b.agent || b.agent.status !== 'Active' || b.agent.ownerAccount !== t.ownerAccount) throw new HandsError('agent_changed', 409, 'The registry no longer shows this agent as active under the same owner, so no money moves.', { reason: b.reason });
  }

  private async execFund(t: TaskRow, a: ActionRow) {
    await this.requireAgentStillValid(t);
    const params = JSON.parse(a.paramsJson) as TransferParams;
    // the no-show refund is fixed at accept: the wage is only locked if that refund returns it to the account that pays it in
    const pre = hasWorkerB(t) ? this.presign(t.id) : undefined;
    if (pre && (JSON.parse(pre.paramsJson) as TransferParams).recipient !== params.sender) throw new HandsError('refund_recipient_mismatch', 409, 'The pre-signed no-show refund does not return the wage to the funding account, so nothing is funded.', { chainTxSent: false });
    const r = await this.chain.submitTransfer(params, [fixedSigner(0, a.sigs.agent, a.digest)], this.ctx(t));
    if (!r.ok) throw new Error('funding transaction failed on chain: ' + (r.rejectReason ?? r.status));
    this.book.updateAction(a.id, { state: 'done', resultTx: r.hash });
    this.setStatus(this.task(t.id), 'escrow_funded', { fundTx: r.hash });
  }

  private async openTransferAction(t: TaskRow, kind: 'release' | 'refund', recipient: string, roles: Role[], memo?: string) {
    if (kind === 'refund' && hasWorkerB(t)) {
      // custody v2 and v3: the refund is exactly the transfer the worker pre-signed at accept (its memo is fixed; the attest tx is still required by the verifier)
      const pre = this.presign(t.id);
      if (!pre || pre.state !== 'done' || !pre.sigs.worker) throw new HandsError('no_presigned_refund', 409, `Custody v${isV3(t) ? 3 : 2}: no worker-pre-signed refund is stored for this task.`);
      const act: ActionRow = { id: this.id('A-'), taskId: t.id, kind, paramsJson: pre.paramsJson, digest: pre.digest, rolesNeeded: roles, sigs: {}, state: 'open', resultTx: null, error: null, createdAt: this.iso() };
      this.book.insertAction(act);
      return act;
    }
    const params = await this.chain.prepareTransfer({ sender: t.escrowAccount!, recipient, micro: BigInt(t.wageMicro), numSignatures: hasWorkerB(t) ? 4 : 3, ...(memo ? { memo } : {}) });
    const act: ActionRow = { id: this.id('A-'), taskId: t.id, kind, paramsJson: JSON.stringify(params), digest: await this.chain.transferDigest(params), rolesNeeded: roles, sigs: {}, state: 'open', resultTx: null, error: null, createdAt: this.iso() };
    this.book.insertAction(act);
    return act;
  }

  /** Asks the verifier process to co-sign. It re-checks the chain and the facts itself and may refuse. */
  private async verifierSigners(t: TaskRow, a: ActionRow, kind: 'release' | 'refund', partySig: string, reason: TransferFacts['reason'], extraSignatures?: Record<number, string>): Promise<KeySigner[]> {
    const params = JSON.parse(a.paramsJson) as TransferParams;
    const vs = await this.verifier.cosignTransfer({
      taskId: t.id, kind, params, digest: a.digest, partySignature: partySig, ...(extraSignatures ? { extraSignatures } : {}),
      ...(this.policy && t.policyTaskId && t.attestTx ? { policyAttest: { policyTaskId: t.policyTaskId, attestTx: t.attestTx }, ...(this.inst(t) ? { policyInstance: this.inst(t)! } : {}) } : {}),
      facts: { reason, recipient: kind === 'release' ? t.workerAccount! : t.agentAccount, amountMicro: t.wageMicro, deadline: t.deadline, autoReleaseGraceHours: this.cfg.autoReleaseGraceHours, proofCiphertextSha256: t.proofCiphertextSha256, proofPlaintextSha256: t.proofPlaintextSha256, ...(kind === 'refund' && t.fundTx ? { fundTx: t.fundTx } : {}) },
    });
    return [fixedSigner(KEY_INDEX.verifierA, vs.verifierA, a.digest), fixedSigner(KEY_INDEX.verifierB, vs.verifierB, a.digest)];
  }

  private async execRelease(t: TaskRow, a: ActionRow) {
    await this.requireAgentStillValid(t);
    const params = JSON.parse(a.paramsJson) as TransferParams;
    const reason = t.verdict === 'auto_released' ? 'auto_release' : t.verdict === 'arbiter_released' ? 'arbiter_release' : 'approved';
    const v2 = isV2(t), v3 = isV3(t);
    const signers = v3
      ? [...(await this.verifierSigners(t, a, 'release', a.sigs.worker!, reason, { [KEY_INDEX_V3.workerB]: a.sigs.workerB! })), fixedSigner(KEY_INDEX_V3.worker, a.sigs.worker!, a.digest), fixedSigner(KEY_INDEX_V3.workerB, a.sigs.workerB!, a.digest)]
      : [...(await this.verifierSigners(t, a, 'release', a.sigs.worker, reason, v2 ? { [KEY_INDEX_V2.workerB]: a.sigs.workerB! } : undefined)), fixedSigner(KEY_INDEX.worker, a.sigs.worker, a.digest), ...(v2 ? [fixedSigner(KEY_INDEX_V2.workerB, a.sigs.workerB!, a.digest)] : [])];
    const r = await this.chain.submitTransfer(params, signers, this.ctx(t));
    if (!r.ok) throw new Error('release transaction failed on chain: ' + (r.rejectReason ?? r.status));
    this.book.updateAction(a.id, { state: 'done', resultTx: r.hash });
    this.seal(t, 'release', t.workerAccount!, { amount: t.wageMicro, to: t.workerAccount, verdict: t.verdict }, { releaseTx: r.hash, ...(t.attestTx ? { attestTx: t.attestTx } : {}) });
    const verdict = t.verdict === 'auto_released' || t.verdict === 'arbiter_released' ? t.verdict : 'approved';
    const next = this.setStatus(this.task(t.id), 'released', { releaseTx: r.hash, releaseKeyIndexesJson: JSON.stringify(v3 ? [0, 1, 2, 3] : v2 ? [1, 2, 3, 4] : [1, 2, 3]) });
    await this.issueReceipt(next, verdict as Receipt['verdict']);
  }

  private async execRefund(t: TaskRow, a: ActionRow) {
    const params = JSON.parse(a.paramsJson) as TransferParams;
    const v2 = isV2(t), v3 = isV3(t);
    const pre = v2 || v3 ? this.presign(t.id) : undefined;
    if ((v2 || v3) && (!pre?.sigs.worker || (v3 && !pre.sigs.workerB) || pre.digest !== a.digest)) throw new HandsError('no_presigned_refund', 409, `Custody v${v3 ? 3 : 2}: the refund must be exactly the worker-pre-signed transfer.`);
    const refundReason = t.verdict === 'arbiter_refunded' ? 'arbiter_refund' : 'no_proof_by_deadline';
    // custody v3: no hirer signature exists or is needed; the two stored worker pre-signatures (keys 0 and 1) + both verifier services complete the refund
    const signers = v3
      ? [...(await this.verifierSigners(t, a, 'refund', pre!.sigs.worker!, refundReason, { [KEY_INDEX_V3.workerB]: pre!.sigs.workerB! })), fixedSigner(KEY_INDEX_V3.worker, pre!.sigs.worker!, a.digest), fixedSigner(KEY_INDEX_V3.workerB, pre!.sigs.workerB!, a.digest)]
      : [...(await this.verifierSigners(t, a, 'refund', a.sigs.agent, refundReason, v2 ? { [KEY_INDEX_V2.worker]: pre!.sigs.worker! } : undefined)), fixedSigner(KEY_INDEX.agent, a.sigs.agent, a.digest), ...(v2 ? [fixedSigner(KEY_INDEX_V2.worker, pre!.sigs.worker!, a.digest)] : [])];
    const r = await this.chain.submitTransfer(params, signers, this.ctx(t));
    if (!r.ok) throw new Error('refund transaction failed on chain: ' + (r.rejectReason ?? r.status));
    this.book.updateAction(a.id, { state: 'done', resultTx: r.hash });
    this.seal(t, 'refund', t.agentAccount, { amount: t.wageMicro, to: t.agentAccount, verdict: t.verdict }, { refundTx: r.hash, ...(t.attestTx ? { attestTx: t.attestTx } : {}) });
    this.setStatus(this.task(t.id), 'refunded', { refundTx: r.hash, releaseKeyIndexesJson: JSON.stringify(v3 ? [0, 1, 2, 3] : v2 ? [0, 1, 2, 3] : [0, 2, 3]) });
  }

  /** Builds the hybrid-signed receipt, stores it, and anchors its hash. An anchor failure leaves the task released with anchorError set. */
  private async issueReceipt(t: TaskRow, verdict: Receipt['verdict']) {
    const consent = this.consentFor(t.id);
    const receipt: Receipt = ReceiptSchema.parse({
      v: 1, type: 'hands-receipt', network: 'concordium-testnet', taskId: t.id, agentToken: t.agentToken, agentAccount: t.agentAccount, workerAccount: t.workerAccount, escrowAccount: t.escrowAccount,
      asset: 'EUDemo', amountMicro: t.wageMicro, decimals: 6, nonceWord: t.nonceWord ?? '', proofPlaintextSha256: t.proofPlaintextSha256, proofCiphertextSha256: t.proofCiphertextSha256,
      fundTx: t.fundTx, releaseTx: t.releaseTx, releaseKeyIndexes: isV3(t) ? [0, 1, 2, 3] : [1, 2, 3], verdict, decidedAt: this.iso(), signerPqKeyHash: pqKeyHash(this.keys.mldsa65.publicKey),
      ...(consent ? { consent } : {}),
    });
    const env = hybridSign(receipt, this.keys);
    const hash = envelopeHash(env);
    this.book.updateTask(t.id, { receiptJson: JSON.stringify(env), receiptHash: hash }, this.iso());
    await this.anchorReceipt(t.id);
  }

  async anchorReceipt(id: string) {
    const t = this.task(id);
    if (!t.receiptHash) throw new HandsError('no_receipt', 409, 'No receipt to anchor yet.');
    if (t.anchorTx) return this.view(t);
    try {
      const r = await this.chain.anchor(t.receiptHash, this.ctx(t));
      if (!r.tx.ok) throw new Error('anchor tx failed: ' + (r.tx.rejectReason ?? r.tx.status));
      this.book.updateTask(id, { anchorTx: r.tx.hash, anchorDataHex: r.dataHex, anchorError: null }, this.iso());
      this.log(id, 'anchored', { tx: r.tx.hash });
    } catch (e) { this.book.updateTask(id, { anchorError: safeErr(e) }, this.iso()); this.log(id, 'anchor_failed', { error: safeErr(e) }); }
    return this.view(this.task(id));
  }

  // ------------------------------------------------------------------ POST /tasks/:id/proof
  async submitProof(id: string, secret: string | undefined, raw: unknown, viaCapture = false) {
    const t = this.task(id); if (!viaCapture) this.requireAuth(t, 'worker', secret);
    if (t.status !== 'escrow_funded') throw new HandsError('wrong_state', 409, `Task is ${t.status}. A proof can only be submitted once the wage is locked on chain (escrow_funded).`);
    const body = ProofSubmitSchema.safeParse(raw);
    if (!body.success) throw new HandsError('bad_proof_format', 422, 'Proof body is malformed.', { issues: body.error.issues.slice(0, 5) });
    const { sealed, meta } = body.data;
    const v = checkProof({ nonceWord: t.nonceWord!, nonceIssuedAt: t.nonceIssuedAt!, deadline: t.deadline, lat: t.lat, lon: t.lon, radiusM: t.radiusM, minDwellSeconds: this.cfg.minDwellSeconds, nonceMaxAgeSeconds: this.cfg.nonceMaxAgeSeconds }, meta as ProofMeta, this.now());
    if (!v.ok) { this.log(id, 'proof_refused', { code: v.code }); throw new HandsError('proof_' + v.code, 422, v.message, { code: v.code, distanceM: v.distanceM, chainTxSent: false }); }
    const ctHash = sha256Bytes(Buffer.from(sealed.ciphertext, 'hex'));
    if (ctHash !== sealed.ciphertextSha256.toLowerCase()) throw new HandsError('proof_hash_mismatch', 422, 'ciphertextSha256 does not match the ciphertext.', { chainTxSent: false });
    const next = this.setStatus(t, 'proof_submitted', {
      proofSealedJson: JSON.stringify(sealed), proofMetaJson: JSON.stringify(meta), proofPlaintextSha256: sealed.plaintextSha256.toLowerCase(), proofCiphertextSha256: sealed.ciphertextSha256.toLowerCase(), proofSubmittedAt: this.iso(),
    });
    this.seal(next, 'proof', next.workerAccount!, { plaintextSha256: next.proofPlaintextSha256, ciphertextSha256: next.proofCiphertextSha256 }, {});
    let awaiting: { kind: string; actionId: string; from: Role } | undefined;
    if (this.policy) {
      const paramHex = policyParams.submitProof({ taskId: next.policyTaskId!, proofHash: next.proofPlaintextSha256! }).toString('hex');
      const act = await this.openPolicyAction(next, 'policy_submit_proof', next.workerAccount!, 'submit_proof', paramHex, 'worker');
      awaiting = { kind: 'policy_submit_proof', actionId: act.id, from: 'worker' };
    }
    return { task: this.view(next), distanceM: Math.round(v.distanceM), ...(awaiting ? { awaiting } : {}) };
  }

  /** The agent fetches the sealed blob to open it with its KEM secret key. */
  sealedProof(id: string, secret: string | undefined): { sealed: SealedProof; meta: ProofMeta } {
    const t = this.task(id); this.requireAuth(t, 'agent', secret);
    if (!t.proofSealedJson) throw new HandsError('no_proof', 404, 'No proof submitted yet.');
    return { sealed: JSON.parse(t.proofSealedJson), meta: JSON.parse(t.proofMetaJson!) };
  }

  // ------------------------------------------------------------------ approve / reject / resolve
  /** Policy mode: the proof must be on the contract (submit_proof), the agent signs an approval with its escrow key, the verifier sends attest_release and only then is the release opened. */
  /**
   * Identity at payment time: before any release attest, the API re-reads the worker's WorkerRecord from qhands_policy. It must still exist,
   * be unexpired and match the task's residence rule. The verifier re-reads it again on its own before it attests (apps/verifier/src/core.ts).
   */
  private async recheckWorkerIdentity(t: TaskRow) {
    if (!this.policy || !t.workerAccount) return;
    const at = this.iso(); const now = this.now().getTime();
    const wv = await withPolicyInstance(this.inst(t), () => this.policy!.viewWorker(t.workerAccount!));
    if (!wv.ok && wv.reject !== 'WorkerNotFound') throw new HandsError('policy_unknown', 503, 'The worker record could not be re-read from the policy contract at release time. Retry shortly.', { error: wv.error ?? wv.reject });
    const rec = wv.ok ? wv.value : null;
    const reason = !rec ? 'no worker record on the policy contract' : rec.expiresMs <= now ? `worker record expired ${new Date(rec.expiresMs).toISOString()}` : t.country && t.country !== '00' && rec.residence !== t.country ? `worker record says residence ${rec.residence}, the task requires ${t.country}` : null;
    const data = { at, worker: t.workerAccount, ok: !reason, reason, source: `qhands_policy view_worker on ${this.inst(t) ?? 'the policy contract'}`,
      ...(rec ? { expires: new Date(rec.expiresMs).toISOString(), residence: rec.residence, record: rec.vaaTx === DEMO_VAA ? 'TEAM DEMO record (labelled demo VAA)' : 'Verify & Access V1 record', vaaTx: rec.vaaTx } : {}) };
    // fresh evidence at release, beyond the record re-read: the Verify & Access audit transaction the record points to is read from the chain again (it must still be a finalized success),
    // and the whole result is anchored with its timestamp ("QHI1" + sha256) so the check itself is public. A new wallet presentation is NOT requested per release (V1 allows 3 requests per account per UTC day); it is only needed when the record expires.
    const extra: Record<string, unknown> = {};
    if (!reason && rec && rec.vaaTx !== DEMO_VAA) {
      try { const x = await this.policy.readTx(rec.vaaTx); extra.vaaTxOnChain = x.ok ? 'finalized, success' : 'found but not a success'; extra.vaaTxSender = x.sender; }
      catch (e) { extra.vaaTxOnChain = 'could not be read now: ' + safeErr(e).slice(0, 80); }
    }
    Object.assign(data, extra);
    if (!reason && this.chain.anchorRaw) {
      try {
        const h = createHash('sha256').update(JSON.stringify(data)).digest('hex');
        const a = await this.chain.anchorRaw(Buffer.from('QHI1').toString('hex') + h, { agentId: t.agentToken ?? undefined });
        if (a.tx.ok) Object.assign(data, { anchorTx: a.tx.hash, anchorHash: h, anchorMemo: 'QHI1 + sha256 of this record as logged before the anchor' });
        else Object.assign(data, { anchorError: a.tx.rejectReason ?? a.tx.status });
      } catch (e) { Object.assign(data, { anchorError: safeErr(e).slice(0, 120) }); }
    }
    this.log(t.id, 'identity_rechecked_at_release', data);
    if (reason) throw new HandsError('worker_identity_lapsed', 409, `The worker's identity no longer holds at payment time (${reason}); nothing was attested and no wage moved.`, { chainTxSent: false });
  }

  private async attestOrThrow(t: TaskRow, kind: 'release' | 'refund', reason: Parameters<Hands['verifier']['attest']>[0]['reason'], approvalSig?: string): Promise<string> {
    if (kind === 'release') await this.recheckWorkerIdentity(t);
    try {
      const r = await this.verifier.attest({ taskId: t.id, policyTaskId: t.policyTaskId!, policyInstance: this.inst(t) ?? undefined, kind, reason, ...(approvalSig ? { approvalSig } : {}), ...(isV3(t) ? { agentPublicKey: t.agentPublicKey } : {}) });
      this.book.updateTask(t.id, { attestTx: r.attestTx }, this.iso());
      this.log(t.id, 'attested', { kind, reason, tx: r.attestTx });
      this.seal(this.task(t.id), 'attest', 'verifier', { kind, reason, policyTaskId: t.policyTaskId }, { attestTx: r.attestTx });
      return r.attestTx;
    } catch (e: any) {
      if (e?.name === 'VerifierRefusal') throw new HandsError('attest_refused', 409, `The verifier refused to attest ${kind}: ${e.message}`, { code: e.code, chainTxSent: false });
      throw e;
    }
  }

  async approve(id: string, secret: string | undefined, body?: { approvalSig?: string }) {
    const t = this.task(id); this.requireAuth(t, 'agent', secret);
    if (this.policy) {
      if (!t.policySubmitTx) throw new HandsError('policy_pending', 409, 'The worker has not yet put the proof hash on the policy contract (submit_proof). Retry shortly.');
      const sig = body?.approvalSig;
      if (!sig || !verifyKeySig(approvalDigestHex(t.policyTaskId!, t.proofPlaintextSha256!), sig, t.agentPublicKey)) throw new HandsError('approval_signature_required', 422, 'Sign approvalDigestHex(policyTaskId, proofPlaintextSha256) with the agent escrow key and send it as approvalSig.');
      const attestTx = await this.attestOrThrow(t, 'release', 'approved', sig);
      const a2 = this.setStatus(this.task(id), 'approved', { verdict: 'approved' });
      const act2 = await this.openTransferAction(a2, 'release', a2.workerAccount!, ['worker'], attestMemo(attestTx));
      return { task: this.view(this.task(id)), awaiting: { kind: 'release', actionId: act2.id, from: 'worker' }, attestTx };
    }
    const a = this.setStatus(t, 'approved', { verdict: 'approved' });
    const act = await this.openTransferAction(a, 'release', a.workerAccount!, ['worker']);
    return { task: this.view(this.task(id)), awaiting: { kind: 'release', actionId: act.id, from: 'worker' } };
  }

  /**
   * Rejection opens a dispute. A wrongful rejection is resolved by the arbiter (a labelled team role).
   * The agent may sign the rejection: disputeSig = signature of the agent approval key over
   * sha256("QHD1|<policyTaskId>|<proofHash or none>|<sha256(reason)>"). Verifier A attests an arbiter refund only with that signature.
   */
  reject(id: string, secret: string | undefined, reason: string, disputeSig?: string) {
    const t = this.task(id); this.requireAuth(t, 'agent', secret);
    const r = z.string().min(3).max(500).parse(reason);
    let sig: string | null = null;
    if (disputeSig !== undefined && disputeSig !== null && disputeSig !== '') {
      if (!t.policyTaskId) throw new HandsError('bad_dispute_signature', 422, 'This task has no policy task id, so there is no dispute record to sign.');
      if (!/^[0-9a-f]{128}$/i.test(disputeSig) || !verifyKeySig(disputeDigestHex(t.policyTaskId, t.proofPlaintextSha256, sha(r)), disputeSig, t.agentPublicKey)) throw new HandsError('bad_dispute_signature', 422, 'disputeSig must be the agent approval key\'s signature over sha256("QHD1|<policyTaskId>|<proofHash or none>|<sha256(reason)>").');
      sig = disputeSig.toLowerCase();
    }
    const rej = this.setStatus(t, 'rejected', { rejectReason: r, ...(sig ? { disputeSig: sig } : {}) });
    const d = this.setStatus(rej, 'disputed');
    this.seal(d, 'dispute', d.agentAccount, { reason: sha(r), ...(sig ? { agentSigned: true } : {}) }, {});
    return { task: this.view(d), disputeSigned: !!sig, note: sig ? 'Dispute opened with the agent-signed rejection. The arbiter resolves it; until then the wage stays locked in the escrow.' : 'Dispute opened. The arbiter resolves it; until then the wage stays locked in the escrow. Without the agent-signed rejection (disputeSig) the verifier will not attest a refund, only a release.' };
  }

  /** Arbiter resolution of a dispute: 'release' pays the worker, 'refund' returns the wage to the agent (only with the agent-signed rejection). */
  async resolve(id: string, arbiterSecret: string | undefined, outcome: 'release' | 'refund') {
    this.requireArbiter(arbiterSecret);
    const t = this.task(id);
    if (t.status !== 'disputed') throw new HandsError('wrong_state', 409, `Task is ${t.status}, only disputed tasks can be resolved.`);
    const prevVerdict = t.verdict;
    this.book.updateTask(id, { verdict: outcome === 'release' ? 'arbiter_released' : 'arbiter_refunded' }, this.iso());
    const t2 = this.task(id);
    let memo: string | undefined;
    try {
      memo = this.policy ? attestMemo(outcome === 'release' ? await this.attestOrThrow(t2, 'release', 'arbiter_release') : await this.attestDisputeRefund(t2)) : undefined;
    } catch (e) { this.book.updateTask(id, { verdict: prevVerdict }, this.iso()); throw e; }
    const act = outcome === 'release' ? await this.openTransferAction(t2, 'release', t2.workerAccount!, ['worker'], memo) : await this.openTransferAction(t2, 'refund', t2.agentAccount, isV3(t2) ? [] : ['agent'], memo);
    if (outcome === 'refund' && isV3(t2)) { await this.execute(this.task(id), act); return { task: this.view(this.task(id)), executed: true }; }
    return { task: this.view(this.task(id)), awaiting: { kind: act.kind, actionId: act.id, from: outcome === 'release' ? 'worker' : 'agent' } };
  }

  /** attest_refund for a dispute: sends the stored agent-signed rejection (QHD1) so the verifier can check it against the agent key. */
  private async attestDisputeRefund(t: TaskRow): Promise<string> {
    const disputeProof = t.disputeSig && t.rejectReason ? { signature: t.disputeSig, reasonSha256: sha(t.rejectReason) } : undefined;
    const req = { taskId: t.id, policyTaskId: t.policyTaskId!, policyInstance: this.inst(t) ?? undefined, kind: 'refund' as const, reason: 'arbiter_refund' as const, ...(isV3(t) ? { agentPublicKey: t.agentPublicKey } : {}), ...(disputeProof ? { disputeProof } : {}) };
    try {
      const r = await this.verifier.attest(req);
      this.book.updateTask(t.id, { attestTx: r.attestTx }, this.iso());
      this.log(t.id, 'attested', { kind: 'refund', reason: 'arbiter_refund', tx: r.attestTx, disputeSigned: !!disputeProof });
      this.seal(this.task(t.id), 'attest', 'verifier', { kind: 'refund', reason: 'arbiter_refund', policyTaskId: t.policyTaskId }, { attestTx: r.attestTx });
      return r.attestTx;
    } catch (e: any) {
      if (e?.name === 'VerifierRefusal') throw new HandsError('attest_refused', 409, `The verifier refused to attest refund: ${e.message}`, { code: e.code, chainTxSent: false });
      throw e;
    }
  }

  /**
   * Time rules. (1) proof submitted and the agent stayed silent past deadline + grace: release to the worker (verifier A+B + worker).
   * (2) funded but no proof by the deadline: refund to the agent. This opens the signature request; the worker/agent signature is still required.
   */
  async sweepTimeouts() {
    const now = this.now().getTime(); const opened: { taskId: string; rule: string }[] = [];
    for (const t of this.book.listTasks({ status: 'proof_submitted' })) {
      if (now > Date.parse(t.deadline) + this.cfg.autoReleaseGraceHours * 3600_000) {
        let memo: string | undefined;
        if (this.policy) { if (!t.policySubmitTx) continue; try { memo = attestMemo(await this.attestOrThrow(t, 'release', 'auto_release')); } catch (e) { this.log(t.id, 'auto_release_attest_skipped', { error: safeErr(e) }); continue; } }
        this.book.updateTask(t.id, { verdict: 'auto_released' }, this.iso());
        const s = this.setStatus(this.task(t.id), 'approved');
        await this.openTransferAction(s, 'release', s.workerAccount!, ['worker'], memo);
        this.log(t.id, 'auto_release_opened', { reason: 'agent silent past deadline + grace' });
        opened.push({ taskId: t.id, rule: 'auto_release_to_worker' });
      }
    }
    for (const t of this.book.listTasks({ status: 'escrow_funded' })) {
      if (isV3(t)) { // custody v3: the sweeper itself completes the no-show refund (pre-signed by both worker keys + both verifier services); no hirer or worker signature is needed
        const r = await this.sweepV3Refund(t, now); if (r) opened.push({ taskId: t.id, rule: r });
        continue;
      }
      const refundAt = Date.parse(t.deadline) + (this.policy ? 24 * 3600_000 : 0); // the contract allows a no-proof refund only after deadline + 24 h
      if (now > refundAt && !this.book.actionsForTask(t.id).some(a => a.kind === 'refund' && a.state === 'open')) {
        let memo: string | undefined;
        if (this.policy) { try { memo = attestMemo(await this.attestOrThrow(t, 'refund', 'no_proof_by_deadline')); } catch (e) { this.log(t.id, 'refund_attest_skipped', { error: safeErr(e) }); continue; } }
        await this.openTransferAction(t, 'refund', t.agentAccount, ['agent'], memo);
        this.log(t.id, 'no_show_refund_opened', {});
        opened.push({ taskId: t.id, rule: 'refund_no_show' });
      }
    }
    return opened;
  }

  /**
   * Custody v3 no-show: after deadline (+ 24 h when the contract is used) the sweeper asks the contract's verifier to attest the refund, opens the one
   * pre-signed refund and executes it with both verifier services. Safe to repeat: an attest already recorded is reused, a failed execution is retried next sweep.
   */
  private async sweepV3Refund(t: TaskRow, now: number): Promise<string | null> {
    if (this.refundBlocked.has(t.id)) return null;
    const refundAt = Date.parse(t.deadline) + (this.policy ? 24 * 3600_000 : 0); // the contract allows a no-proof refund only after deadline + 24 h
    if (!(now > refundAt)) return null;
    let memo: string | undefined;
    if (this.policy) {
      if (t.attestTx) memo = attestMemo(t.attestTx);
      else { try { memo = attestMemo(await this.attestOrThrow(t, 'refund', 'no_proof_by_deadline')); } catch (e) { this.log(t.id, 'refund_attest_skipped', { error: safeErr(e) }); return null; } }
    }
    const open = this.book.actionsForTask(t.id).find(a => a.kind === 'refund' && a.state === 'open');
    const act = open ?? await this.openTransferAction(this.task(t.id), 'refund', t.agentAccount, [], memo);
    if (!open) this.log(t.id, 'no_show_refund_opened', { custody: 3, signers: 'two stored worker pre-signatures + verifier A + verifier B' });
    try { await this.execute(this.task(t.id), act); this.log(t.id, 'no_show_refund_executed', { custody: 3 }); return 'refund_no_show_v3_executed'; }
    catch (e) {
      const msg = safeErr(e); const m = /VerifierRefusal \[([a-z_]+)\]/.exec(msg);
      if (m && TERMINAL_REFUSALS.has(m[1]!)) { this.refundBlocked.set(t.id, msg); this.log(t.id, 'no_show_refund_blocked', { code: m[1], error: msg, retry: 'after the next deploy of the service' }); }
      else this.log(t.id, 'no_show_refund_failed', { error: msg });
      return null;
    }
  }
  /** Tasks whose no-show refund a verifier refused for a reason that a retry cannot change (kept in memory: a new build retries once). */
  readonly refundBlocked = new Map<string, string>();

  // ------------------------------------------------------------------ R44/R21: EU AI Act Art. 12 style record
  /** Logging record for one task, for the agent's operator. Hashes, ids and tx references only: no photo, no name, no contact data. Needs the agent key. */
  art12(id: string, secret: string | undefined) {
    const t0 = this.task(id); this.requireAuth(t0, 'agent', secret);
    return this.art12Of(id);
  }
  /** For the hosted MCP, which acts as the team agent for every caller: the record of any task posted by that agent token, including tasks created by other sessions or before a restart. Same data as the public proof page. */
  art12ForAgentToken(id: string, agentToken: string) {
    const t = this.task(id);
    if (String(t.agentToken) !== String(agentToken)) throw new Error('unknown task for this agent: ' + id);
    return this.art12Of(id);
  }
  private art12Of(id: string) {
    const t = this.task(id);
    const ev = this.book.events(id) as { at: string; type: string; data: unknown }[];
    const posted = ev.find(e => e.type === 'posted')?.data as Record<string, unknown> | undefined;
    const decisions = ev.filter(e => ['status', 'attested', 'policy_rejected'].includes(e.type)).map(e => ({ at: e.at, type: e.type, data: e.data }));
    const errors = groupErrors(ev.filter(e => /failed|rejected|error|blocked/.test(e.type)));
    const link = (h: string | null) => (h ? { hash: h, explorer: EXPLORER_TX(h) } : null);
    const overrides = ev.filter(e => e.type === 'status' && ['rejected', 'disputed', 'released', 'refunded'].includes(String((e.data as { to?: string }).to)) && ['rejected', 'disputed'].includes(String((e.data as { to?: string }).to)))
      .map(e => ({ at: e.at, by: 'agent operator or arbiter', to: (e.data as { to: string }).to }));
    return {
      schema: 'qhands.art12/v1', network: 'concordium-testnet', generatedAt: this.iso(),
      note: 'Record-keeping log in the spirit of EU AI Act Article 12 (automatic event logging). It is evidence of what QHands saw and did, not legal advice and not a conformity assessment. The badge shows who stands behind the agent and that its card is unchanged. It does not authorise spending; spending above the cap needs the owner\'s approval in the Concordium Browser Wallet. Anchoring: the receipt hash is anchored on chain (payment.txs.anchor); this record itself is not anchored.',
      task: { id: t.id, question: t.question, place: this.publicPlace(t), radiusM: t.radiusM, deadline: t.deadline, createdAt: t.createdAt, status: t.status },
      agent: { registryToken: t.agentToken, agentAccount: t.agentAccount, ownerAccount: t.ownerAccount, paymentWallet: this.badgeCache.get(t.agentToken)?.report.agent?.agentWallet ?? null,
        client: (posted?.agentClient as string | undefined) ?? null, model: (posted?.agentModel as string | undefined) ?? null, modelNote: 'Declared by the calling software when it created the task; QHands cannot verify it.' },
      givenBy: { instruction: 'the agent posted this task through the QHands API or MCP server', agentOperator: t.ownerAccount, workerAccount: t.workerAccount },
      identity: { agentBadge: posted?.badge ?? null, controlAccount: t.controlAccount, policyContract: this.policy ? this.inst(t) : null, policyTaskId: t.policyTaskId },
      decisions,
      payment: { token: 'EUDemo (test wage token)', amountMicro: t.wageMicro, amount: formatEUDemo(BigInt(t.wageMicro)), escrowAccount: t.escrowAccount, recipient: t.workerAccount,
        txs: { deploy: link(t.deployTx), fund: link(t.fundTx), attest: link(t.attestTx), release: link(t.releaseTx), refund: link(t.refundTx), anchor: link(t.anchorTx) } },
      errors, humanOverrides: overrides, rejectReason: t.rejectReason,
      timestamps: { created: t.createdAt, proofSubmitted: t.proofSubmittedAt, updated: t.updatedAt },
      retention: { testnetRetentionUntil: '2027-01-03', productionTargetMonths: 6, note: 'On this free testnet deployment records are kept only until the free database expires on 2027-01-03 (a few weeks, not six months); export the record if you need it. A production deployment would keep records for at least six months after a task closes (paid database and exports).' },
      qSealIds: this.book.sealsForTask(t.id).map(j => sealId(JSON.parse(j) as QSeal)),
      personalData: 'No names, contact data, identity documents or photos. The record does hold pseudonymous data that GDPR can still treat as personal data: the worker account address, the task place and coordinates, and timestamps. On testnet these are team test accounts.',
      lawfulRouteToOwner: 'QHands cannot unmask anyone. The registry owner account above is the on-chain owner of the agent. A lawful route to the person or company behind that account is: the owner account, then the identity provider that issued its Concordium credential, then a court order served through the Privacy Guardians. QHands holds no identity data and takes no part in unmasking.',
    };
  }
  taskEvents(id: string) { this.task(id); return this.book.events(id); }
  taskRow(id: string) { return this.task(id); }

  // ------------------------------------------------------------------ GET /proof/:id
  async proofPage(id: string, live = true) {
    const t = this.task(id);
    const env: HybridEnvelope | null = t.receiptJson ? JSON.parse(t.receiptJson) : null;
    const pinned = pqKeyHash(this.keys.mldsa65.publicKey);
    const verdict = env ? hybridVerifyDetailed(env, { mldsa65PkSha256: pinned }) : null;
    const expected = t.anchorDataHex;
    const out: Record<string, unknown> = {
      taskId: t.id, status: t.status, agentToken: t.agentToken, ownerAccount: t.ownerAccount, worker: t.workerAccount ?? null, wage: formatEUDemo(BigInt(t.wageMicro)) + ' EUDemo (test wage token)',
      escrow: (() => { const c = this.custodyOf(t); return { account: t.escrowAccount, custodyVersion: c.version, keys: c.keys.length, credentialThreshold: c.credentialThreshold, keyRoles: Object.fromEntries(c.keys.map((k, i) => [String(i), k])),
        design: c.version === 3 ? '4 keys [0 worker, 1 workerB (the worker\'s second key), 2 verifierA, 3 verifierB], credential threshold 4 of 4, account threshold 1, NO hirer key (custody v3)' : c.version === 2 ? '5 keys [0 agent, 1 worker, 2 verifierA, 3 verifierB, 4 workerB (the worker\'s second key)], credential threshold 4, account threshold 1 (custody v2)' : '4 keys [0 agent, 1 worker, 2 verifierA, 3 verifierB], credential threshold 3, account threshold 1 (custody v1, tasks from before custody v2)' }; })(),
      txs: this.view(t).txs,
      identityAtRelease: (() => { const e = (this.book.events(t.id) as { at: string; type: string; data: any }[]).filter(x => x.type === 'identity_rechecked_at_release').at(-1); return e ? { ...e.data, alsoByVerifier: 'The verifier re-reads the same record itself before it attests.' } : null; })(),
      hashes: { proofPlaintextSha256: t.proofPlaintextSha256, proofCiphertextSha256: t.proofCiphertextSha256, receiptSha256: t.receiptHash, anchoredData: expected },
      signerSets: { release: t.releaseKeyIndexesJson ? JSON.parse(t.releaseKeyIndexesJson) : null, source: 'recorded by the service; the "chain" section below is read from the node' },
      receipt: env ? { envelope: env, verify: verdict, pqKeyHashPinned: pinned } : null,
      qseals: this.book.sealsForTask(t.id).map(j => { const q = JSON.parse(j) as QSeal; const v = verifyQSeal(q, { mldsa65PkSha256: pqKeyHash(this.keys.mldsa65.publicKey) }); return { id: sealId(q), kind: q.receipt.kind, at: q.receipt.at, refs: q.receipt.refs, dataHash: q.receipt.dataHash, ed25519: v.ed25519, mldsa65: v.mldsa65, ok: v.ok, envelope: q }; }),
      pq: { signedHire: !!t.pqKeyHash, agentMlDsaKeyHash: t.pqKeyHash, serviceMlDsaKeyHash: pinned, note: 'Q1 hire signature and Q2 Q-Seals are Ed25519 + ML-DSA-65 hybrids; the daily history root (Q3) is SLH-DSA.' },
      policy: this.policy ? await (async () => {
        // which decision the attest transaction recorded: a refund (no-show) or a release
        const refundDecided = !!t.refundTx || t.status === 'refunded' || (this.book.events(t.id) as { type: string; data: any }[]).some(e => e.type === 'attested' && e.data?.kind === 'refund');
        const decision = t.attestTx ? (refundDecided ? 'attest_refund' : 'attest_release') : null;
        // custody v2/v3 refunds carry the memo the worker pre-signed at accept (QHR2:/QHR3:<task>); releases and v1 refunds carry the attest tx hash
        const memo = !t.attestTx && !t.refundTx ? null : refundDecided && (isV3(t) || isV2(t)) ? (isV3(t) ? presignedRefundMemoV3(t.id) : presignedRefundMemo(t.id)) : t.attestTx ? attestMemo(t.attestTx) : null;
        let decidedBy: string | null = null;
        if (decision && live) { try { decidedBy = await Promise.race([withPolicyInstance(this.inst(t), () => this.policy!.verifierAccount()), new Promise<null>(r => setTimeout(() => r(null), 5000))]); } catch { decidedBy = null; } }
        return { contract: this.inst(t), policyTaskId: t.policyTaskId, txs: { post: t.policyPostTx, workerRecord: t.workerRecordTx, accept: t.policyAcceptTx, submitProof: t.policySubmitTx, attest: t.attestTx }, decision, memo, memoKind: memo ? (decision === 'attest_refund' ? 'refund' : 'release') : null, attestMemo: t.attestTx ? attestMemo(t.attestTx) : null, decidedBy };
      })() : null,
      refundState: t.refundTx ? 'refunded' : this.refundBlocked.has(t.id) ? 'blocked' : t.status === 'escrow_funded' && t.attestTx && (this.book.events(t.id) as { type: string; data: any }[]).some(e => e.type === 'attested' && e.data?.kind === 'refund') ? 'decided' : null,
      refundBlockedReason: this.refundBlocked.get(t.id) ?? null,
      sealed: 'The photo is encrypted to the agent. Only its hashes are public.',
      limits: ['Testnet only. EUDemo is a test wage token.', 'Worker identity: Concordium Verify & Access V1 (18+, country of residence) has run live three times through a Browser Wallet on team test accounts, each anchored on chain: worker, owner and business (see /judges). The TEAM DEMO accounts of the no-wallet demo are labelled and are not identity verification. No outside users yet.', 'Accounts are Ed25519 and not quantum-safe; only the proof signature and the sealed proof are post-quantum hybrid.'],
    };
    if (live) {
      const chain: Record<string, unknown> = {};
      try {
        if (t.anchorTx && expected) {
          chain.anchor = await this.chain.readAnchor(t.anchorTx, expected);
          // bogus control: a random hash must not match the anchored data
          const bogus = '484e4431' + sha(this.rand(8).toString('hex'));
          const bc = await this.chain.readAnchor(t.anchorTx, bogus);
          chain.bogusHashControl = { tested: bogus, matchesChain: bc.matches, expected: false, pass: !bc.matches };
          chain.receiptHashEqualsAnchor = env ? '484e4431' + envelopeHash(env) === expected : null;
        }
        if (t.releaseTx) chain.releaseSignerSet = await this.chain.readSignerSet(t.releaseTx);
        if (t.refundTx) chain.refundSignerSet = await this.chain.readSignerSet(t.refundTx);
        if (this.policy && t.policyTaskId) { const v = await withPolicyInstance(this.inst(t), () => this.policy!.viewTask(t.policyTaskId!)); chain.policyTask = v.ok ? v.value : { unreadable: v.reject ?? v.error }; }
      } catch (e) { chain.error = safeErr(e); }
      out.chain = chain;
    }
    return out;
  }

  // ------------------------------------------------------------------ GET /replay
  /** Rebuilds the day for one agent from chain data and recomputes the hashes. Every line is a check with ok true/false. */
  async replay(agentToken: string, date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HandsError('bad_date', 422, 'date must be YYYY-MM-DD (UTC).');
    const tasks = this.book.listTasks({ agentToken }).filter(t => t.createdAt.startsWith(date) || t.updatedAt.startsWith(date));
    const out = [];
    for (const t of tasks) {
      const lines: { check: string; ok: boolean; detail?: unknown }[] = [];
      const add = (check: string, ok: boolean, detail?: unknown) => lines.push({ check, ok, detail });
      try {
        if (t.escrowAccount && t.deployTx) {
          const s = await this.chain.readEscrowStructure(t.escrowAccount);
          if (isV3(t)) {
            add('escrow account on chain (custody v3): credential threshold 4, account threshold 1, 4 keys, NO hirer key', s.credentialThreshold === 4 && s.accountThreshold === 1 && s.keyIndexes.join(',') === '0,1,2,3', { credentialThreshold: s.credentialThreshold, keys: s.keyIndexes });
            add('escrow holds both worker keys announced at accept (keys 0 and 1) and no other worker or hirer key', s.keys[0] === t.workerPublicKey && s.keys[1] === t.workerPublicKeyB && !Object.values(s.keys).includes(t.agentPublicKey));
          } else if (isV2(t)) {
            add('escrow account on chain (custody v2): credential threshold 4, account threshold 1, 5 keys; the team holds 3', s.credentialThreshold === 4 && s.accountThreshold === 1 && s.keyIndexes.length === 5, { credentialThreshold: s.credentialThreshold, keys: s.keyIndexes });
            add('escrow holds the agent key and both worker keys announced at accept', s.keys[0] === t.agentPublicKey && s.keys[1] === t.workerPublicKey && s.keys[4] === t.workerPublicKeyB);
          } else {
          add('escrow account on chain: credential threshold 3, account threshold 1, 4 keys', s.credentialThreshold === 3 && s.accountThreshold === 1 && s.keyIndexes.length === 4, { credentialThreshold: s.credentialThreshold, keys: s.keyIndexes });
          add('escrow holds the agent and worker keys announced at accept', s.keys[0] === t.agentPublicKey && s.keys[1] === t.workerPublicKey);
          }
          add('escrow account paid no CCD (fees are sponsored)', s.ccdMicro === '0', s.ccdMicro);
        }
        if (this.policy && t.policyTaskId) await withPolicyInstance(this.inst(t), () => this.replayPolicy(t, add));
        if (t.fundTx) {
          const f = await this.chain.readTransfer(t.fundTx);
          const ok = f.ok && f.transfers.some(x => x.from === t.agentAccount && x.to === t.escrowAccount && x.amountMicro === t.wageMicro && x.tokenId === 'EUDemo');
          add('funding tx: agent account -> escrow, amount equals the wage', ok, { tx: t.fundTx, transfers: f.transfers });
        }
        for (const [label, tx, to] of [['release', t.releaseTx, t.workerAccount], ['refund', t.refundTx, t.agentAccount]] as const) {
          if (!tx) continue;
          const r = await this.chain.readTransfer(tx);
          add(`${label} tx: escrow -> ${label === 'release' ? 'worker' : 'agent'}, amount equals the wage`, r.ok && r.transfers.some(x => x.from === t.escrowAccount && x.to === to && x.amountMicro === t.wageMicro), { tx, transfers: r.transfers });
          const ss = await this.chain.readSignerSet(tx);
          const idx = ss?.senderKeyIndexes ?? [];
          const v2 = isV2(t), v3 = isV3(t);
          const required = v3 ? [0, 1, 2, 3] : label === 'release' ? (v2 ? [1, 2, 3, 4] : [1, 2, 3]) : (v2 ? [0, 1, 2, 3] : [0, 2, 3]);
          const memoTx = (r.transfers.find(x => x.from === t.escrowAccount) as any)?.memo as string | undefined;
          if ((v2 || v3) && label === 'refund') { const m = v3 ? presignedRefundMemoV3(t.id) : presignedRefundMemo(t.id); add(`refund memo on chain is the worker-pre-signed refund memo (${m}); the attest tx is checked on the contract`, memoTx === m, { memo: memoTx ?? null }); }
          else if (this.policy && t.attestTx) add(`${label} transfer memo on chain carries the attest tx hash (${attestMemo(t.attestTx).slice(0, 14)}...)`, memoTx === attestMemo(t.attestTx), { memo: memoTx ?? null });
          const who = v3 ? 'both worker keys, signed live for a release and pre-signed at accept for a refund, no hirer key' : label === 'release' ? (v2 ? 'both worker keys' : 'worker') : (v2 ? 'agent + the worker\'s pre-signature' : 'agent');
          add(`${label} signer set read from chain is exactly keys ${required.join(',')} (both verifiers + ${who})`, idx.join(',') === required.join(','), idx);
        }
        { const seals = this.book.sealsForTask(t.id).map(j => JSON.parse(j) as QSeal); if (seals.length) { const okn = seals.filter(q => verifyQSeal(q, { mldsa65PkSha256: pqKeyHash(this.keys.mldsa65.publicKey) }).ok).length; add(`Q-Seals recomputed: ${okn}/${seals.length} verify (Ed25519 AND ML-DSA-65, pinned service key)`, okn === seals.length, seals.map(q => q.receipt.kind)); } }
        if (t.receiptJson && t.receiptHash) {
          const env = JSON.parse(t.receiptJson) as HybridEnvelope;
          add('receipt hash recomputed from the stored envelope equals the recorded hash', envelopeHash(env) === t.receiptHash);
          add('receipt verifies: Ed25519 AND ML-DSA-65, with the pinned service key', hybridVerifyDetailed(env, { mldsa65PkSha256: pqKeyHash(this.keys.mldsa65.publicKey) }).ok);
          if (t.anchorTx) {
            const rb = await this.chain.readAnchor(t.anchorTx, '484e4431' + t.receiptHash);
            add('anchor on chain equals "HND1" + receipt hash', rb.found && rb.matches, { tx: t.anchorTx });
          } else add('anchor on chain equals "HND1" + receipt hash', false, { note: 'not anchored', error: t.anchorError });
        }
      } catch (e) { add('replay could read the chain', false, safeErr(e)); }
      out.push({ taskId: t.id, status: t.status, lines, allOk: lines.length > 0 && lines.every(l => l.ok) });
    }
    return { agent: agentToken, date, tasks: out, allOk: out.length > 0 && out.every(x => x.allOk), note: 'Rebuilt from the chain and the stored envelopes, hashes recomputed. ok=true is the check mark.' };
  }

  /** Every contract step of one task, re-read from the chain: each line is recomputed, not trusted from the book. */
  private async replayPolicy(t: TaskRow, add: (check: string, ok: boolean, detail?: unknown) => void) {
    const P = this.policy!;
    const step = async (label: string, hash: string | null, method: string, sender: string | null) => {
      if (!hash) { add(`${label}: transaction recorded`, false, { note: 'missing' }); return; }
      const x = await P.readTx(hash);
      add(`${label} tx on chain: finalized, success, ${POLICY.name}.${method}${sender ? ' sent by the expected account' : ''}`, x.ok && x.method === method && (!sender || x.sender === sender), { tx: hash, ok: x.ok, reject: x.reject, sender: x.sender });
      return x;
    };
    const post = await step('post_task', t.policyPostTx, 'post_task', t.controlAccount);
    if (post) add('post_task event carries the policy task id', taskIdFromEvents(post.events) === t.policyTaskId, { policyTaskId: t.policyTaskId });
    if (t.workerRecordTx) await step('record_worker', t.workerRecordTx, 'record_worker', await P.verifierAccount());
    if (t.policyAcceptTx) await step('accept', t.policyAcceptTx, 'accept', t.workerAccount);
    if (t.policySubmitTx) {
      const x = await step('submit_proof', t.policySubmitTx, 'submit_proof', t.workerAccount);
      if (x) add('submit_proof parameter carries the plaintext sha256 of the sealed photo', x.paramHex?.slice(16) === t.proofPlaintextSha256, { proofHash: t.proofPlaintextSha256 });
    }
    if (t.attestTx) {
      const kind = t.refundTx ? 'refund' : 'release';
      await step(`attest_${kind}`, t.attestTx, `attest_${kind}`, await P.verifierAccount());
      const v = await verifyAttestTx(t.attestTx, { kind, policyTaskId: t.policyTaskId!, verifier: await P.verifierAccount(), read: h => P.readTx(h) });
      add(`attest tx re-verified: success, ${kind}, this policy task, sent by the contract verifier`, v.ok, v);
    }
    const tv = await P.viewTask(t.policyTaskId!);
    if (tv.ok) {
      add('contract view_task: escrow, wage and agent token equal the task book', tv.value.escrow === t.escrowAccount && tv.value.wage === t.wageMicro && tv.value.agentToken === t.agentToken, { escrow: tv.value.escrow, wage: tv.value.wage });
      if (t.releaseTx) add('contract view_task status is Released', tv.value.status === 'Released', tv.value.status);
      if (t.refundTx) add('contract view_task status is Refunded', tv.value.status === 'Refunded', tv.value.status);
    } else add('contract view_task readable', false, tv);
  }

  // ------------------------------------------------------------------ Q3: daily history root
  /** Builds, signs (SLH-DSA) and stores the root of one UTC day. Immutable once built. Anchored on chain with "QH1R" + record hash when the chain port supports raw anchors. */
  async closeDay(date: string, o: { anchor?: boolean } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HandsError('bad_date', 422, 'date must be YYYY-MM-DD (UTC).');
    if (!this.historyKeys) throw new HandsError('history_disabled', 501, 'No SLH-DSA history key is configured.');
    let row = this.book.getDayRoot(date);
    if (!row) {
      const seals = this.book.sealsForDay(date).map(j => JSON.parse(j) as QSeal);
      if (!seals.length) throw new HandsError('no_seals', 404, 'No Q-Seals were recorded on this day.');
      const prevRow = this.book.latestDayRootBefore(date);
      let prev: { signed: SignedDayRoot; anchor: { txHash: string; blockHash: string } } | null = null;
      if (prevRow) {
        let pr = prevRow;
        if (!pr.anchorTx && o.anchor !== false && this.chain.anchorRaw) { await this.anchorDay(pr.date); pr = this.book.getDayRoot(pr.date)! as typeof pr; }
        if (!pr.anchorTx || !pr.anchorBlock) throw new HandsError('previous_unanchored', 409, `The previous day root (${pr.date}) is not anchored yet, so the chain link cannot be set.`);
        prev = { signed: JSON.parse(pr.json), anchor: { txHash: pr.anchorTx, blockHash: pr.anchorBlock } };
      }
      const d = buildDay(date, seals, this.historyKeys, prev);
      this.book.putDayRoot(date, JSON.stringify(d.signed), JSON.stringify(d.ids), this.iso());
      row = this.book.getDayRoot(date)!;
    }
    if (o.anchor !== false && !row.anchorTx && this.chain.anchorRaw) await this.anchorDay(date);
    return this.dayBundle(date);
  }

  async anchorDay(date: string) {
    const row = this.book.getDayRoot(date); if (!row) throw new HandsError('no_day_root', 404, 'Close the day first.');
    if (row.anchorTx) return row;
    if (!this.chain.anchorRaw) throw new HandsError('anchor_unsupported', 501, 'The chain adapter cannot anchor raw data.');
    try {
      const memoHex = Buffer.from(anchorMemo(JSON.parse(row.json))).toString('hex');
      const r = await this.chain.anchorRaw(memoHex, { agentId: 'qhands-history' });
      if (!r.tx.ok) throw new Error('anchor tx failed: ' + (r.tx.rejectReason ?? r.tx.status));
      const rb = await this.chain.readAnchor(r.tx.hash, memoHex);
      if (!rb.found || !rb.matches || !rb.blockHash) throw new Error('anchor readback did not match');
      this.book.setDayAnchor(date, r.tx.hash, rb.blockHash, null);
    } catch (e) { this.book.setDayAnchor(date, null, null, safeErr(e)); throw new HandsError('anchor_failed', 502, 'Day root anchor failed: ' + safeErr(e)); }
    return this.book.getDayRoot(date)!;
  }

  /** Everything `qhands verify-day` needs: the signed root, the sealed events, the previous record and the anchor. */
  dayBundle(date: string): DayBundle & { date: string; historyKeySha256: string; serviceMlDsaSha256: string; anchorExplorer: string | null } {
    const row = this.book.getDayRoot(date); if (!row) throw new HandsError('no_day_root', 404, 'This day has no closed history root.');
    const signed = JSON.parse(row.json) as SignedDayRoot;
    const seals = this.book.sealsForDay(date).map(j => JSON.parse(j) as QSeal);
    const prevRow = signed.record.prevRecordHash ? this.book.latestDayRootBefore(date) : undefined;
    return { date, signed, seals, previous: prevRow ? JSON.parse(prevRow.json) : null, anchor: row.anchorTx ? { txHash: row.anchorTx, blockHash: row.anchorBlock ?? undefined } : null,
      historyKeySha256: historyKeyHash(signed.pk), serviceMlDsaSha256: pqKeyHash(this.keys.mldsa65.publicKey), anchorExplorer: row.anchorTx ? EXPLORER_TX(row.anchorTx) : null };
  }
  historyDays() { return { days: this.book.sealDays(), roots: this.book.listDayRoots() }; }
}

/** Verifier refusal codes that the same request will always get again: retrying them every sweep only repeats the error. */
const TERMINAL_REFUSALS = new Set(['bad_transfer', 'bad_memo', 'bad_digest', 'bad_escrow', 'bad_party_signature', 'no_presigned_refund']);
/** Identical errors (same type and data) become one row with a count and the first and last time, in order of first appearance. */
function groupErrors(ev: { at: string; type: string; data: unknown }[]) {
  const rows = new Map<string, { at: string; lastAt: string; count: number; type: string; data: unknown }>();
  for (const e of ev) {
    const k = e.type + '\u0000' + JSON.stringify(e.data); const r = rows.get(k);
    if (r) { r.count++; r.lastAt = e.at; } else rows.set(k, { at: e.at, lastAt: e.at, count: 1, type: e.type, data: e.data });
  }
  return [...rows.values()];
}
/** Custody v2 task (5-key threshold-4 escrow, worker-pre-signed refund). */
function isV2(t: Pick<TaskRow, 'custodyVersion'>): boolean { return t.custodyVersion === '2'; }
/** Custody v3 task (the hirer's key is not on the escrow; the worker pre-signs the no-show refund with both keys). */
function isV3(t: Pick<TaskRow, 'custodyVersion'>): boolean { return t.custodyVersion === '3'; }
/** v2 and v3 tasks both have the worker's second key and a pre-signed refund. */
function hasWorkerB(t: Pick<TaskRow, 'custodyVersion'>): boolean { return isV2(t) || isV3(t); }
