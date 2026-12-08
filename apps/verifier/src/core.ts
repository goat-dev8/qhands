import { createHash, randomBytes } from 'node:crypto';
import { presignedRefundMemo, presignedRefundMemoV3, custodyVersionOf, signDigestHex, verifyKeySig, VerifierRefusal, policyParams, approvalDigestHex, attestMemo, verifyAttestTx, type PolicyTx, type PolicyTask, type PolicyWorker, type PolicyRead, type RecordWorkerRequest, type RecordWorkerResult, type AttestRequest, type AttestResult, type CosignDeployRequest, type CosignTransferRequest, type VerifierPort, type VerifierPublicKeys, type VerifierSigs, currentPolicyInstance, type PreparedEscrow, type TransferParams, type CreateV1RequestResult, type BusinessAuditResult, type RecordFromPresentationRequest, type RecordFromPresentationResult, withPolicyInstance } from '@qhands/chain';
import { issueRequestMac, checkRequestMac, V1_REQUEST_TTL_MS } from './v1-mac.js';
import { KeyStore, type TaskKeys } from './keystore.js';
import type { V1Port } from './v1.js';
import { verifyDisputeProof, taskTag, taskTagsIn, type DisputeProof } from './dispute.js';
/** MAC domain of business-owner requests: never valid on the worker path, and the reverse. */
const BUSINESS_MAC_PREFIX = 'business|';

/** What the verifier reads from the chain itself. It never takes balances or keys from the API's word. */
export interface ChainView {
  readEscrowStructure(address: string): Promise<{ credentialThreshold: number; keyIndexes: number[]; keys: Record<number, string> }>;
  eudemoBalanceMicro(address: string): Promise<bigint>;
  transferDigest(p: TransferParams): Promise<string>;
  verifyEscrowPayload(prep: PreparedEscrow, expected: { verifierA?: string; verifierB?: string }): { ok: boolean; reason?: string };
  /** Token transfers of a finalized transaction, read from the node. Used to confirm who funded an escrow. */
  readTransfer?(hash: string): Promise<{ ok: boolean; transfers: { from: string; to: string; amountMicro: string; tokenId: string }[] }>;
}

/** The verifier's own connection to qhands_policy: it reads the contract itself and sends record_worker / attest_* from the policy verifier account. */
export interface PolicyClient {
  verifierAddress(): Promise<string>;
  viewTask(id: string): Promise<PolicyRead<PolicyTask>>;
  viewWorker(account: string): Promise<PolicyRead<PolicyWorker>>;
  /** Sends a call from the verifier account (it pays its own fee) and waits for finalization. A contract reject comes back as ok=false. */
  send(method: 'record_worker' | 'attest_release' | 'attest_refund', paramHex: string): Promise<PolicyTx>;
  readTx(hash: string): Promise<PolicyTx>;
}

export interface VerifierOptions {
  /** Default TRUE: no co-signature without a successful attest tx on qhands_policy that matches the transfer. Tests of the M1 behaviour pass false. */
  requirePolicyAttest?: boolean;
  policy?: PolicyClient;
  /** The labelled DEV/TEAM DEMO worker records. Default true in M3 (worker verification is still a DEV allow-list). */
  allowDevWorkerRecords?: boolean;
  autoReleaseGraceHours?: number;
  /** Verify & Access V1 port for recordFromPresentation. */
  v1?: V1Port;
  now?: () => Date;
}
/** Real V&A V1 audit-record hash from the v11 lab, used as the labelled TEAM DEMO value of DEV worker records. NOT a presentation by the worker. */
export { DEMO_VAA } from '@qhands/chain';
import { DEMO_VAA } from '@qhands/chain';

const refuse = (code: string, msg: string): never => { throw new VerifierRefusal(code, msg); };
/** Attest request with the agent-signed dispute record that an arbiter refund needs (see dispute.ts). */
export type AttestRequestWithDispute = AttestRequest & { disputeProof?: DisputeProof };
/** V&A worker request, optionally bound to one policy task (QHT1). Without taskId nothing changes. */
export type CreateV1RequestInput = { workerAccount: string; taskId?: string };
export type RecordFromPresentationInput = RecordFromPresentationRequest & { taskId?: string };
const POLICY_TASK_ID = /^\d{1,18}$/;

/**
 * The verifier signs only after re-checking everything it can on chain. It is a co-signer, not a rubber stamp:
 *  - deploy: both party signatures verify, and the payload carries exactly its own two keys at indexes 2 and 3
 *  - transfer: the escrow on chain has the 4 expected keys at threshold 3 with ITS keys at 2 and 3, the transfer is exactly
 *    "whole wage, escrow -> the declared recipient", the digest is recomputed, the party signature verifies against the key read
 *    from the chain, the escrow holds the wage, the reason fits the facts, and the task was not already decided the other way.
 */
export class VerifierCore implements VerifierPort {
  private requirePolicy: boolean;
  private inFlightV1 = new Set<string>();
  /** Which escrow key(s) this process holds (from its key store): 'a' = verifier A service, 'b' = verifier B service, 'ab' = local development. */
  private ownA: boolean; private ownB: boolean;
  constructor(private store: KeyStore, private chain: ChainView, private opts: VerifierOptions = {}) {
    this.ownA = store.roles !== 'b'; this.ownB = store.roles !== 'a';
    // verifier B never runs without the contract's decision: the option cannot switch it off
    this.requirePolicy = store.roles === 'b' ? true : opts.requirePolicyAttest ?? true;
  }
  /** The key halves this process signs with: A is escrow key index 2, B is key index 3. */
  private sign(digest: string, k: TaskKeys): Promise<VerifierSigs> { return signHalves(digest, k, this.ownA, this.ownB); }
  private now = () => (this.opts.now ?? (() => new Date()))();

  /** A single-role service (verifier A or B) answers with ITS half only: the other field is absent on the wire (the API's SplitVerifier joins the two halves). */
  async provision(taskId: string): Promise<VerifierPublicKeys> {
    const k = this.store.getOrCreate(taskId);
    return { ...(this.ownA ? { verifierA: k.a.publicKey } : {}), ...(this.ownB ? { verifierB: k.b.publicKey } : {}) } as VerifierPublicKeys;
  }

  async cosignDeploy(req: CosignDeployRequest): Promise<VerifierSigs> {
    if (!this.store.has(req.taskId)) refuse('unknown_task', 'No verifier keys were provisioned for this task.');
    const k = this.store.getOrCreate(req.taskId);
    const v = this.chain.verifyEscrowPayload(req.prep, { ...(this.ownA ? { verifierA: k.a.publicKey } : {}), ...(this.ownB ? { verifierB: k.b.publicKey } : {}) } );
    if (!v.ok) refuse('bad_escrow_payload', 'Escrow deployment payload rejected: ' + v.reason);
    if ((this.ownA && req.prep.publicKeys.verifierA !== k.a.publicKey) || (this.ownB && req.prep.publicKeys.verifierB !== k.b.publicKey)) refuse('bad_escrow_payload', 'Escrow does not carry this verifier\'s key at its index (2 for A, 3 for B).');
    const v3 = custodyVersionOf(req.prep.publicKeys) === 3;
    if (v3 && (req.agentSig || !req.prep.publicKeys.workerB)) refuse('bad_escrow_payload', 'Custody v3: the escrow has exactly the worker, worker B, verifier A and verifier B keys and no hirer key.');
    if (!v3 && (!req.prep.publicKeys.agent || !req.agentSig || !verifyKeySig(req.prep.digestHex, req.agentSig, req.prep.publicKeys.agent))) refuse('bad_party_signature', 'Agent signature over the deployment digest does not verify.');
    if (!verifyKeySig(req.prep.digestHex, req.workerSig, req.prep.publicKeys.worker)) refuse('bad_party_signature', 'Worker signature over the deployment digest does not verify.');
    if (req.prep.publicKeys.workerB && (!req.workerSigB || !verifyKeySig(req.prep.digestHex, req.workerSigB, req.prep.publicKeys.workerB))) refuse('bad_party_signature', 'Custody v2/v3: the worker\'s second-key signature over the deployment digest does not verify.');
    return this.sign(req.prep.digestHex, k);
  }

  /** Runs on the task's own policy instance (only the instances in config/deployment.json are accepted). */
  cosignTransfer(req: CosignTransferRequest): Promise<VerifierSigs> { return withPolicyInstance(req.policyInstance, () => this.cosignTransferOn(req)); }
  private async cosignTransferOn(req: CosignTransferRequest): Promise<VerifierSigs> {
    if (!this.store.has(req.taskId)) refuse('unknown_task', 'No verifier keys were provisioned for this task.');
    const k = this.store.getOrCreate(req.taskId);
    const { params, facts } = req;
    const isRelease = req.kind === 'release';

    // 1. internal consistency of the request
    const releaseReasons = ['approved', 'auto_release', 'arbiter_release'], refundReasons = ['no_proof_by_deadline', 'arbiter_refund'];
    if (!(isRelease ? releaseReasons : refundReasons).includes(facts.reason)) refuse('bad_reason', `Reason "${facts.reason}" is not valid for a ${req.kind}.`);
    const s = await this.chain.readEscrowStructure(params.sender).catch(() => refuse('bad_escrow', 'The sender escrow could not be read on chain.'));
    // custody v1: 4 keys, threshold 3. custody v2: 5 keys [agent, worker, verifierA, verifierB, workerB], threshold 4 (the team's 3 keys are below it).
    // custody v3: 4 keys [worker, workerB, verifierA, verifierB], threshold 4 of 4 (no hirer key). Same indexes as v1 for the verifiers (2 and 3).
    const v2 = s.credentialThreshold === 4 && s.keyIndexes.join(',') === '0,1,2,3,4';
    const v3 = s.credentialThreshold === 4 && s.keyIndexes.join(',') === '0,1,2,3';
    if (!v2 && !v3 && !(s.credentialThreshold === 3 && s.keyIndexes.join(',') === '0,1,2,3')) refuse('bad_escrow', 'Sender is not a supported escrow: custody v1 (4 keys, threshold 3), v2 (5 keys, threshold 4) or v3 (4 keys, threshold 4, no hirer key).');
    if (params.numSignatures !== (v2 || v3 ? 4 : 3)) refuse('bad_transfer', `Transfers out of this escrow must carry exactly ${v2 || v3 ? 4 : 3} signatures.`);
    if (params.recipient !== facts.recipient) refuse('bad_transfer', 'Transfer recipient differs from the declared recipient.');
    if (params.micro !== facts.amountMicro) refuse('bad_transfer', 'Transfer amount differs from the wage.');
    const digest = await this.chain.transferDigest(params);
    if (digest !== req.digest) refuse('bad_digest', 'The digest does not match the transfer parameters.');

    // 2. chain truth: the escrow's own keys and balance
    if ((this.ownA && s.keys[2] !== k.a.publicKey) || (this.ownB && s.keys[3] !== k.b.publicKey)) refuse('bad_escrow', 'This escrow does not hold this verifier\'s key at its index (2 for A, 3 for B).');
    if (facts.recipient === params.sender) refuse('bad_transfer', 'Recipient cannot be the escrow itself.');
    const bal = await this.chain.eudemoBalanceMicro(params.sender);
    if (bal < BigInt(params.micro)) refuse('insufficient_escrow', `Escrow holds ${bal} micro EUDemo on chain, less than the wage ${params.micro}.`);

    // 3. the party key: worker for a release, agent for a refund. Read from the chain, not from the request.
    const partyKey = v3 ? s.keys[0] : isRelease ? s.keys[1] : s.keys[0];
    if (!partyKey || !verifyKeySig(digest, req.partySignature, partyKey)) refuse('bad_party_signature', `The ${isRelease || v3 ? 'worker' : 'agent'} signature does not verify against the key held by the escrow on chain.`);
    // 3b. policy mode: the facts come from qhands_policy on chain, not from the API
    if (this.requirePolicy) await this.checkPolicyFacts(req, s.keys, v3 ? 3 : v2 ? 2 : 1);

    // 3c. custody v3: the second worker key (index 1) signed too, for the release (live) and for the refund (pre-signed at accept). The refund is the fixed one.
    if (v3) {
      const extra = req.extraSignatures?.[1];
      if (!extra || !s.keys[1] || !verifyKeySig(digest, extra, s.keys[1]!)) refuse('bad_party_signature', isRelease ? 'Custody v3: the worker\'s second-key signature does not verify against key 1 of the escrow on chain.' : 'Custody v3: the worker\'s second pre-signature does not verify against key 1 of the escrow on chain.');
      if (!isRelease && (String(params.nonce) !== '1' || params.memo !== presignedRefundMemoV3(req.taskId))) refuse('bad_transfer', 'Custody v3: a refund must be the pre-signed transfer (escrow nonce 1, the QHR3 refund memo).');
    }
    // 3d. custody v2 extra signatures (checked after the policy facts so a missing attest is reported first)
    if (v2) {
      // release: the worker's second key (4) also signed; refund: the worker's pre-signature (key 1) covers exactly this digest,
      // and the refund is the fixed one: escrow nonce 1, the whole wage, back to the agent account, with the pre-signed refund memo.
      const idx = isRelease ? 4 : 1;
      const extra = req.extraSignatures?.[idx];
      if (!extra || !s.keys[idx] || !verifyKeySig(digest, extra, s.keys[idx]!)) refuse('bad_party_signature', isRelease ? 'Custody v2: the worker\'s second-key signature does not verify against key 4 of the escrow on chain.' : 'Custody v2: the worker\'s pre-signed refund signature does not verify against key 1 of the escrow on chain.');
      if (!isRelease && (String(params.nonce) !== '1' || params.memo !== presignedRefundMemo(req.taskId))) refuse('bad_transfer', 'Custody v2: a refund must be the worker-pre-signed transfer (escrow nonce 1, the pre-signed refund memo).');
    }

    // 4. the reason must fit the facts (M1 behaviour, kept when no policy contract is used)
    const hasProof = !!facts.proofCiphertextSha256 && !!facts.proofPlaintextSha256;
    if (!this.requirePolicy) {
    const deadline = Date.parse(facts.deadline), now = this.now().getTime();
    if (isRelease && !hasProof) refuse('no_proof', 'A release needs a submitted proof (hashes are missing).');
    if (facts.reason === 'auto_release' && !(now > deadline + facts.autoReleaseGraceHours * 3600_000)) refuse('too_early', 'Auto-release is only allowed after the deadline plus the grace period.');
    if (facts.reason === 'no_proof_by_deadline') {
      if (hasProof) refuse('has_proof', 'A no-show refund is not allowed when a proof was submitted.');
      if (!(now > deadline)) refuse('too_early', 'A no-show refund is only allowed after the deadline.');
    }

    }
    // 5. never both directions for one escrow
    const prior = this.store.decision(req.taskId);
    if (prior && prior !== req.kind) refuse('already_decided', `This task was already decided as a ${prior}; the opposite direction is refused.`);

    this.store.decide(req.taskId, req.kind);
    return this.sign(digest, k);
  }

  // ------------------------------------------------------------------ qhands_policy
  private policy(): PolicyClient { if (!this.opts.policy) refuse('policy_unavailable', 'No policy client is configured on this verifier.'); return this.opts.policy!; }

  /** DEV / TEAM DEMO worker record: labelled, and only when the operator allows it. */
  async recordWorker(req: RecordWorkerRequest): Promise<RecordWorkerResult> {
    if (req.mode !== 'DEV_DEMO' || !(this.opts.allowDevWorkerRecords ?? true)) refuse('dev_records_disabled', 'DEV worker records are not enabled on this verifier.');
    const pc = this.policy();
    const expiresMs = this.now().getTime() + (req.ttlDays ?? 30) * 86_400_000;
    const tx = await pc.send('record_worker', policyParams.recordWorker({ worker: req.workerAccount, vaaTx: DEMO_VAA, expiresMs, residence: req.residence }).toString('hex'));
    if (!tx.ok) refuse('policy_refused', `record_worker was refused on chain: ${tx.reject ?? 'failed'}`);
    return { recordTx: tx.hash, vaaTx: DEMO_VAA, expiresMs, mode: 'DEV_DEMO (labelled team demo value, not the worker\'s own presentation)' };
  }

  /**
   * Reads qhands_policy itself, checks that this task's escrow is one this verifier guards and that the reason fits the on-chain facts,
   * then sends attest_release / attest_refund. Only after a finalized success may cosignTransfer sign.
   */
  async createV1Request(req: CreateV1RequestInput): Promise<CreateV1RequestResult & { taskBinding?: string }> {
    if (!this.opts.v1) refuse('v1_unavailable', 'Verify & Access V1 is not configured on this verifier.');
    if (req.taskId !== undefined && !POLICY_TASK_ID.test(req.taskId)) refuse('bad_request', 'taskId must be a policy task id (digits).');
    const issuedMs = this.now().getTime();
    // QHT1: a task-bound request carries the policy task id in its anchored context string, so the VRA on chain names the task
    const contextString = `qhands-worker-onboarding|${req.workerAccount}` + (req.taskId !== undefined ? `|${taskTag(req.taskId)}` : '');
    const r = await this.opts.v1!.createRequest({ contextString, connectionId: req.workerAccount, nonceHex: createHash('sha256').update(req.workerAccount + '|' + issuedMs + '|' + randomBytes(16).toString('hex')).digest('hex') });
    // The MAC binds the exact request JSON this verifier built and anchored to the worker account and the issue time (security fix: the
    // verifier never trusts a request JSON sent back by a client; a self-made easier request has no valid MAC).
    const requestMac = issueRequestMac(this.store.macKey('v1-request'), req.workerAccount, issuedMs, r.requestJson);
    const out = { requestJson: r.requestJson, vraTx: r.vraTx, requestMac, expiresAtMs: issuedMs + V1_REQUEST_TTL_MS };
    return req.taskId !== undefined ? { ...out, taskBinding: taskTag(req.taskId) } : out;
  }

  /**
   * V1 path. Refuses first, before any chain call, unless the request carries a valid requestMac from this verifier for this account,
   * inside its window, never used before. Then the presentation is verified server-side against the anchored request (VRA), the
   * audit record is anchored (VAA), and the holder credential must belong to the worker account. Only then record_worker is sent,
   * with the VAA tx hash and an expiry (at most ttlDays, at most the credential's own validity).
   */
  /**
   * Business-owner proof (agent owner is a business): an anchored request that asks a business identity to reveal its legal name and
   * legal country. The MAC is issued in a separate domain ("business|<account>"), so a business request can never be used on the worker
   * path and a worker request can never be used here.
   */
  async createBusinessRequest(req: { account: string; context: string }): Promise<CreateV1RequestResult> {
    if (!this.opts.v1) refuse('v1_unavailable', 'Verify & Access V1 is not configured on this verifier.');
    if (!/^[\x20-\x7e]{1,200}$/.test(req.context)) refuse('bad_request', 'The context must be printable ASCII, at most 200 characters.');
    const issuedMs = this.now().getTime();
    const r = await this.opts.v1!.createRequest({ kind: 'business', contextString: `qhands-business-owner|${req.account}|${req.context}`, connectionId: req.account, nonceHex: createHash('sha256').update('business|' + req.account + '|' + issuedMs + '|' + randomBytes(16).toString('hex')).digest('hex') });
    const requestMac = issueRequestMac(this.store.macKey('v1-request'), BUSINESS_MAC_PREFIX + req.account, issuedMs, r.requestJson);
    return { requestJson: r.requestJson, vraTx: r.vraTx, requestMac, expiresAtMs: issuedMs + V1_REQUEST_TTL_MS };
  }

  /** Checks a business presentation (MAC, one use, holder, node verification, VAA anchor) and returns the revealed legal name. Writes no record. */
  async auditBusinessPresentation(req: { account: string; requestJson: unknown; requestMac: string; presentationJson: unknown }): Promise<BusinessAuditResult> {
    if (!this.opts.v1) refuse('v1_unavailable', 'Verify & Access V1 is not configured on this verifier.');
    const mac = checkRequestMac(this.store.macKey('v1-request'), BUSINESS_MAC_PREFIX + req.account, req.requestJson, req.requestMac, this.now().getTime());
    if (!mac.ok) return refuse(mac.code, mac.reason);
    const id = (mac as { id: string }).id;
    if (this.store.isV1Used(id) || this.inFlightV1.has(id)) refuse('request_replayed', 'This verification request was already used. Ask for a new one.');
    this.inFlightV1.add(id);
    try {
      if (this.opts.v1!.holderOf) {
        const h = await this.opts.v1!.holderOf(req.presentationJson).catch(() => null);
        if (h && h !== req.account) return refuse('holder_mismatch', mismatchText(h, req.account));
      }
      const a = await this.opts.v1!.audit({ requestJson: req.requestJson, presentationJson: req.presentationJson });
      if (!a.ok) return refuse('presentation_refused', 'The presentation was refused by the verifier-side check: ' + a.reason);
      this.store.consumeV1(id, this.now().getTime());
      if (a.holderAccount !== req.account) refuse('holder_mismatch', mismatchText(a.holderAccount, req.account));
      const legalName = a.revealed?.legalName ?? '';
      if (!legalName.trim()) refuse('no_legal_name', 'The presentation does not reveal a legal name (a business identity is needed).');
      const now = this.now().getTime();
      const expiresMs = Math.min(now + 90 * 86_400_000, a.validToMs ?? Number.MAX_SAFE_INTEGER);
      if (expiresMs <= now) refuse('credential_expired', 'The credential is no longer valid.');
      return { vraTx: a.vraTx, vaaTx: a.vaaTx, legalName, legalCountry: a.revealed?.legalCountry ?? null, issuerIdp: a.issuerIdp ?? null, expiresMs };
    } finally { this.inFlightV1.delete(id); }
  }

  /** Same checks as recordFromPresentation; no worker record is written (used for the agent owner's identity proof). */
  auditPresentation(req: RecordFromPresentationInput): Promise<RecordFromPresentationResult & { taskBinding?: string }> { return this.recordFromPresentation({ ...req, auditOnly: true }); }

  async recordFromPresentation(req: RecordFromPresentationInput): Promise<RecordFromPresentationResult & { taskBinding?: string }> {
    if (!this.opts.v1) refuse('v1_unavailable', 'Verify & Access V1 is not configured on this verifier.');
    const pc = this.policy();
    const mac = checkRequestMac(this.store.macKey('v1-request'), req.workerAccount, req.requestJson, req.requestMac, this.now().getTime());
    if (!mac.ok) return refuse(mac.code, mac.reason);
    const id = (mac as { id: string }).id;
    // QHT1: the request (bound to this verifier by its MAC) must name exactly this task, and the presentation may not name another one.
    // Checked before any chain call, so a presentation for another task never spends an audit anchor.
    if (req.taskId !== undefined) {
      if (!POLICY_TASK_ID.test(req.taskId)) refuse('bad_request', 'taskId must be a policy task id (digits).');
      const inRequest = taskTagsIn(req.requestJson);
      if (inRequest.length !== 1 || inRequest[0] !== req.taskId) refuse('task_mismatch', `The verification request is not bound to policy task ${req.taskId} (it names ${inRequest.length ? inRequest.map(taskTag).join(', ') : 'no task'}).`);
      const inPresentation = taskTagsIn(req.presentationJson);
      if (inPresentation.some(x => x !== req.taskId)) refuse('task_mismatch', `The presentation was made for ${inPresentation.filter(x => x !== req.taskId).map(taskTag).join(', ')}, not ${taskTag(req.taskId)}.`);
    }
    const bind = req.taskId !== undefined ? { taskBinding: taskTag(req.taskId) } : {};
    if (this.store.isV1Used(id) || this.inFlightV1.has(id)) refuse('request_replayed', 'This verification request was already used. Ask for a new one.');
    this.inFlightV1.add(id);
    try {
      if (this.opts.v1!.holderOf) {
        const h = await this.opts.v1!.holderOf(req.presentationJson).catch(() => null);
        if (h && h !== req.workerAccount) return refuse('holder_mismatch', mismatchText(h, req.workerAccount));
      }
      const a = await this.opts.v1!.audit({ requestJson: req.requestJson, presentationJson: req.presentationJson });
      if (!a.ok) return refuse('presentation_refused', 'The presentation was refused by the verifier-side check: ' + a.reason);
      // from here a VAA exists on chain for this request: it can never be presented again
      this.store.consumeV1(id, this.now().getTime());
      if (a.holderAccount !== req.workerAccount) refuse('holder_mismatch', mismatchText(a.holderAccount, req.workerAccount));
      if (!a.residence || !/^[A-Z0-9]{2}$/.test(a.residence)) refuse('no_residence', 'The presentation does not reveal a country of residence.');
      const now = this.now().getTime();
      const ttl = (req.ttlDays ?? 90) * 86_400_000;
      const expiresMs = Math.min(now + ttl, a.validToMs ?? Number.MAX_SAFE_INTEGER);
      if (expiresMs <= now) refuse('credential_expired', 'The credential is no longer valid.');
      if (req.auditOnly) return { recordTx: '', vraTx: a.vraTx, vaaTx: a.vaaTx, expiresMs, residence: a.residence!, mode: 'V1' as const, ...bind };
      const tx = await pc.send('record_worker', policyParams.recordWorker({ worker: req.workerAccount, vaaTx: a.vaaTx, expiresMs, residence: a.residence! }).toString('hex'));
      if (!tx.ok) refuse('policy_refused', `The contract refused record_worker: ${tx.reject ?? 'failed'}.`);
      return { recordTx: tx.hash, vraTx: a.vraTx, vaaTx: a.vaaTx, expiresMs, residence: a.residence!, mode: 'V1' as const, ...bind };
    } finally { this.inFlightV1.delete(id); }
  }

  /** Runs on the task's own policy instance (only the instances in config/deployment.json are accepted). */
  async attest(req: AttestRequestWithDispute): Promise<AttestResult> { return withPolicyInstance(req.policyInstance, () => this.attestOn(req)); }
  private async attestOn(req: AttestRequestWithDispute): Promise<AttestResult> {
    // no dispute record at all: refused before any key, contract or chain read (the full check against the agent key follows below)
    if (req.kind === 'refund' && req.reason === 'arbiter_refund' && !req.disputeProof) refuse('no_dispute_record', 'An arbiter refund needs the agent\'s signed rejection (QHD1) of this task, proof hash and reason; the request carries none.');
    if (!this.store.has(req.taskId)) refuse('unknown_task', 'No verifier keys were provisioned for this task.');
    const k = this.store.getOrCreate(req.taskId); const pc = this.policy();
    const t = await pc.viewTask(req.policyTaskId);
    if (!t.ok) refuse('policy_unreadable', `Could not read the policy task: ${t.reject ?? t.error ?? 'unknown'}.`);
    const task = (t as { ok: true; value: PolicyTask }).value;
    const esc = await this.chain.readEscrowStructure(task.escrow).catch(() => null);
    if (!esc || (this.ownA && esc.keys[2] !== k.a.publicKey) || (this.ownB && esc.keys[3] !== k.b.publicKey)) refuse('bad_escrow', 'The policy task\'s escrow is not an escrow guarded by this verifier for this task.');
    const prior = this.store.decision(req.taskId);
    if (prior && prior !== req.kind) refuse('already_decided', `This task was already decided as a ${prior}; the opposite direction is refused.`);
    const now = this.now().getTime();
    if (req.kind === 'release') {
      if (task.status !== 'ProofSubmitted' || !task.proofHash || !task.worker) refuse('bad_policy_state', `Policy task is ${task.status}; a release needs ProofSubmitted with a worker and a proof hash.`);
      // the worker's identity record is re-read from the contract at release time: it must still exist, be unexpired and match the task's residence rule
      const wr = await pc.viewWorker(task.worker!);
      if (!wr.ok) refuse('worker_record_missing', `No worker record on the policy contract at release time (${wr.reject ?? wr.error ?? 'unreadable'}); nothing was attested.`);
      const rec = (wr as { ok: true; value: { expiresMs: number; residence: string } }).value;
      if (rec.expiresMs <= now) refuse('worker_record_expired', 'The worker identity record has expired; the verifier does not attest a release to a worker whose record is no longer valid.');
      if (task.country && task.country !== '00' && rec.residence !== task.country) refuse('worker_residence_mismatch', `The worker record says residence ${rec.residence}, the task requires ${task.country}; nothing was attested.`);
      if (req.reason === 'approved') {
        const sig = req.approvalSig;
        // custody v3 escrows hold no hirer key: the approval is checked against the agent key announced at hire (a policy input, not a custody key)
        const isV3 = esc!.credentialThreshold === 4 && esc!.keyIndexes.join(',') === '0,1,2,3';
        const agentKey = isV3 ? req.agentPublicKey : esc!.keys[0];
        if (isV3 && !agentKey) refuse('no_agent_key', 'Custody v3: the attest request must carry the hirer\'s approval key.');
        if (!sig || !agentKey || !verifyKeySig(approvalDigestHex(req.policyTaskId, task.proofHash!), sig, agentKey)) refuse('no_agent_approval', isV3 ? 'The agent has not signed approval of this exact proof hash (checked against the agent approval key announced at hire).' : 'The agent has not signed approval of this exact proof hash (checked against the agent key the escrow holds on chain).');
      } else if (req.reason === 'auto_release') {
        const grace = (this.opts.autoReleaseGraceHours ?? 24) * 3600_000;
        if (!(now > task.deadlineMs + grace)) refuse('too_early', 'Auto-release is only allowed after the on-chain deadline plus the grace period.');
      } else if (req.reason !== 'arbiter_release') refuse('bad_reason', `Reason "${req.reason}" is not valid for a release.`);
    } else {
      if (!['Posted', 'Accepted'].includes(task.status) && !(req.reason === 'arbiter_refund' && task.status === 'ProofSubmitted')) refuse('bad_policy_state', `Policy task is ${task.status}; a refund is not possible now.`);
      if (req.reason !== 'no_proof_by_deadline' && req.reason !== 'arbiter_refund') refuse('bad_reason', `Reason "${req.reason}" is not valid for a refund.`);
      if (req.reason === 'arbiter_refund') {
        // a dispute refund needs the agent's own signed rejection of THIS task, THIS proof hash (read from the contract) and THIS reason hash.
        // The verifier alone (or with the arbiter) cannot take a submitted wage back from the worker.
        const isV3 = esc!.credentialThreshold === 4 && esc!.keyIndexes.join(',') === '0,1,2,3';
        const agentKey = isV3 ? req.agentPublicKey : esc!.keys[0];
        if (!verifyDisputeProof(req.disputeProof, { policyTaskId: req.policyTaskId, proofHash: task.proofHash, agentKey })) refuse('no_dispute_record', isV3 ? 'An arbiter refund needs the agent\'s signed rejection (QHD1) of this task, proof hash and reason, checked against the agent approval key announced at hire; none verifies.' : 'An arbiter refund needs the agent\'s signed rejection (QHD1) of this task, proof hash and reason, checked against the agent key the escrow holds on chain; none verifies.');
      }
    }
    const method = req.kind === 'release' ? 'attest_release' : 'attest_refund';
    const param = req.kind === 'release' ? policyParams.taskId(req.policyTaskId) : policyParams.attestRefund({ taskId: req.policyTaskId, disputeForAgent: req.reason === 'arbiter_refund' });
    const tx = await pc.send(method, param.toString('hex'));
    if (!tx.ok) refuse('policy_refused', `The contract refused ${method}: ${tx.reject ?? 'failed'}.`);
    return { attestTx: tx.hash };
  }

  /** True when `fundTx` is a finalized transaction whose only EUDemo transfer into `escrow` is exactly `wage`, sent by `funder`. Read from the node, not from the API. */
  private async fundedEscrow(fundTx: string | null | undefined, funder: string, escrow: string, wage: string): Promise<boolean> {
    if (!fundTx || !/^[0-9a-f]{64}$/i.test(fundTx) || !this.chain.readTransfer) return false;
    const r = await this.chain.readTransfer(fundTx).catch(() => null);
    if (!r?.ok) return false;
    const into = r.transfers.filter(x => x.to === escrow && x.tokenId === 'EUDemo');
    return into.length === 1 && into[0]!.from === funder && into[0]!.amountMicro === wage;
  }

  /** The cosign checks in policy mode. Every fact is read from qhands_policy and the chain, the API's claims are only compared. */
  private async checkPolicyFacts(req: CosignTransferRequest, escrowKeys: Record<number, string>, custody: 1 | 2 | 3) {
    const pc = this.policy(); const { params, facts } = req;
    const a = req.policyAttest;
    if (!a) refuse('no_attest', 'No attest transaction was provided. The verifier signs only after attest_release / attest_refund succeeded on qhands_policy.');
    const presigned = req.kind === 'refund' && params.numSignatures === 4 && params.memo === (custody === 3 ? presignedRefundMemoV3(req.taskId) : presignedRefundMemo(req.taskId));
    // custody v2 refunds carry the memo fixed when the worker pre-signed; the attest tx is still required and checked below
    if (!presigned && params.memo !== attestMemo(a!.attestTx)) refuse('bad_memo', 'The transfer memo must carry the attest transaction hash.');
    const vAcc = await pc.verifierAddress();
    const v = await verifyAttestTx(a!.attestTx, { kind: req.kind, policyTaskId: a!.policyTaskId, verifier: vAcc, ...(req.policyInstance ? { contract: currentPolicyInstance() } : {}), read: h => pc.readTx(h) });
    if (!v.ok) refuse('bad_attest', 'Attest transaction check failed: ' + v.reason);
    // an arbiter refund is co-signed only on an attest_refund sent as a dispute (flag set), which verifier A sends only with a valid QHD1 record
    if (req.kind === 'refund' && facts.reason === 'arbiter_refund') {
      const at = await pc.readTx(a!.attestTx);
      const flag = at.paramHex && at.paramHex.length >= 18 ? Buffer.from(at.paramHex, 'hex')[8] : undefined;
      if (flag !== 1) refuse('no_dispute_record', 'The attest transaction is not a dispute refund (attest_refund without the dispute flag); an arbiter refund needs the agent-signed rejection.');
    }
    const t = await pc.viewTask(a!.policyTaskId);
    if (!t.ok) refuse('policy_unreadable', `Could not read the policy task: ${t.reject ?? t.error ?? 'unknown'}.`);
    const task = (t as { ok: true; value: PolicyTask }).value;
    if (task.status !== (req.kind === 'release' ? 'Released' : 'Refunded')) refuse('bad_policy_state', `Policy task is ${task.status}, not ${req.kind === 'release' ? 'Released' : 'Refunded'}.`);
    if (task.escrow !== params.sender) refuse('bad_transfer', 'The transfer does not come from the escrow recorded in the policy task.');
    if (task.wage !== params.micro) refuse('bad_transfer', 'The transfer amount differs from the wage recorded on chain.');
    const to = req.kind === 'release' ? task.worker : task.agentAccount;
    // a refund may also go back to the account that paid the wage in: the agent's funding account can differ from the account that posted the task
    if (!to || to !== params.recipient) {
      if (req.kind === 'release') refuse('bad_transfer', 'The recipient differs from the worker recorded on chain.');
      if (!(await this.fundedEscrow(facts.fundTx, params.recipient, task.escrow, task.wage))) refuse('bad_transfer', 'The recipient is neither the agent account recorded on chain nor the account that funded this escrow with the wage.');
    }
    if (req.kind === 'release' && (!task.proofHash || (facts.proofPlaintextSha256 && facts.proofPlaintextSha256.toLowerCase() !== task.proofHash))) refuse('bad_transfer', 'The proof hash differs from the one recorded on chain.');
    void escrowKeys;
  }
}

async function signHalves(digest: string, k: TaskKeys, a: boolean, b: boolean): Promise<VerifierSigs> {
  return { ...(a ? { verifierA: await signDigestHex(digest, k.a.signingKey) } : {}), ...(b ? { verifierB: await signDigestHex(digest, k.b.signingKey) } : {}) } as VerifierSigs;
}

/** Tells the worker which account the wallet used and how to pick the right one. The wallet's request dialog offers every account of the seed; it preselects the first. */
function mismatchText(holder: string, worker: string): string {
  return `The presentation was made with the credential of account ${holder}, not the worker account ${worker}. In the wallet's request dialog open the account selector and choose ${worker} (the wallet preselects its first account), then verify again.`;
}
