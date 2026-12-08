import type { PreparedEscrow } from './escrow.js';
import type { TransferParams } from './tx.js';

/** Wire protocol between the Hands API and the verifier process (apps/verifier). The verifier owns keys A and B; the API never sees them. */
export interface VerifierSigs { verifierA: string; verifierB: string }
export interface VerifierPublicKeys { verifierA: string; verifierB: string }
/**
 * Two independent verifier services (v15): verifier A holds ONLY escrow key A, verifier B holds ONLY escrow key B (own HMAC secret, own host, no database).
 * Each answers with its own half; the API puts the two halves together. A service that holds both keys (local development) answers with both.
 */
export interface VerifierPartialSigs { verifierA?: string; verifierB?: string }
export interface VerifierPartialKeys { verifierA?: string; verifierB?: string }
export type VerifierRole = 'a' | 'b' | 'ab';

export interface CosignDeployRequest { taskId: string; prep: PreparedEscrow; /** absent in custody v3 (no hirer key on the escrow) */ agentSig?: string; workerSig: string; /** custody v2: the worker's second key */ workerSigB?: string }

export type ReleaseReason = 'approved' | 'auto_release' | 'arbiter_release';
export type RefundReason = 'no_proof_by_deadline' | 'arbiter_refund';

export interface TransferFacts {
  reason: ReleaseReason | RefundReason;
  /** Who must receive the wage: the worker for a release, the agent account for a refund. */
  recipient: string;
  amountMicro: string;
  deadline: string;
  autoReleaseGraceHours: number;
  proofCiphertextSha256: string | null;
  proofPlaintextSha256: string | null;
  /** Refunds: the transaction that funded the escrow. The verifier reads it from the chain to confirm the refund goes back to the account that paid the wage in. */
  fundTx?: string | null;
}
export interface CosignTransferRequest {
  taskId: string;
  kind: 'release' | 'refund';
  params: TransferParams;
  digest: string;
  /** Signature of the party (worker for release, agent for refund) over the digest. The verifier checks it against the key read from the chain. */
  partySignature: string;
  /** Custody v2: further signatures over the same digest, by key index (release: workerB = 4; refund: the worker's pre-signature = 1). Checked against the chain. */
  extraSignatures?: Record<number, string>;
  facts: TransferFacts;
  /** The attest transaction on qhands_policy that authorises this transfer. Required when the verifier runs with requirePolicyAttest (default). */
  policyAttest?: { policyTaskId: string; attestTx: string };
  /** The task's qhands_policy instance "<index,subindex>" (absent = the service's current instance). Only the instances in config/deployment.json are accepted. */
  policyInstance?: string;
}

/** DEV_DEMO: the team's labelled demo worker verification (a fixed, real V&A audit-record hash from the v11 lab, NOT the worker's own presentation). */
export interface RecordWorkerRequest { workerAccount: string; mode: 'DEV_DEMO'; residence: string; ttlDays?: number }
export interface RecordWorkerResult { recordTx: string; vaaTx: string; expiresMs: number; mode: string }
/** V1 path: the worker's wallet produced a VerifiablePresentationV1 for the request the verifier anchored. */
export interface CreateV1RequestRequest { workerAccount: string; /** QHT1: bind the request to one qhands_policy task id (digits); without it nothing changes */ taskId?: string }
/**
 * requestMac: `v1.<issuedMs>.<hex HMAC>` issued by the verifier over the worker account, the issue time and the exact (canonical) request JSON.
 * The verifier records a worker only for a request it issued itself, for that account, inside the validity window, and only once.
 */
export interface CreateV1RequestResult { requestJson: unknown; vraTx: string; requestMac: string; expiresAtMs: number }
export interface RecordFromPresentationRequest { workerAccount: string; requestJson: unknown; requestMac: string; presentationJson: unknown; /** QHT1 policy task id the request was bound to */ taskId?: string; ttlDays?: number; /** audit and anchor (VRA, VAA) but do NOT write a worker record: used for the agent owner's identity proof */ auditOnly?: boolean }
/** Business-owner proof: the business identity's revealed legal name (Verify & Access V1, business identity providers only). No record is written. */
export interface CreateBusinessRequestRequest { account: string; /** what the proof is for, e.g. "agent 1716 owner 3a82..." (printable ASCII) */ context: string }
export interface AuditBusinessPresentationRequest { account: string; requestJson: unknown; requestMac: string; presentationJson: unknown }
export interface BusinessAuditResult { vraTx: string; vaaTx: string; legalName: string; legalCountry: string | null; issuerIdp: number | null; expiresMs: number }
export interface RecordFromPresentationResult { recordTx: string; vraTx: string; vaaTx: string; expiresMs: number; residence: string; mode: 'V1' }
export interface AttestRequest {
  taskId: string; policyTaskId: string; kind: 'release' | 'refund'; reason: ReleaseReason | RefundReason;
  /** release by the agent: signature of the agent's escrow key over approvalDigestHex(policyTaskId, proofHash) */
  approvalSig?: string;
  /** custody v3 only: the hirer's approval key (the escrow holds no hirer key, so the approval is checked against the key announced at hire) */
  agentPublicKey?: string;
  /** the task's qhands_policy instance "<index,subindex>" (absent = the verifier's current instance) */
  policyInstance?: string;
}
export interface AttestResult { attestTx: string }

export interface VerifierPort {
  provision(taskId: string): Promise<VerifierPublicKeys>;
  cosignDeploy(req: CosignDeployRequest): Promise<VerifierSigs>;
  cosignTransfer(req: CosignTransferRequest): Promise<VerifierSigs>;
  /** Sends record_worker from the verifier policy account. */
  recordWorker(req: RecordWorkerRequest): Promise<RecordWorkerResult>;
  /** Reads the task from the chain, checks the facts itself and sends attest_release / attest_refund. Throws VerifierRefusal if it or the contract refuses. */
  attest(req: AttestRequest): Promise<AttestResult>;
  /** Optional (V1 path): builds and anchors the verification request for a worker. */
  createV1Request?(req: CreateV1RequestRequest): Promise<CreateV1RequestResult>;
  /** Optional (V1 path): verifies a VerifiablePresentationV1, anchors VAA, checks holder binding and records the worker on the policy contract. */
  recordFromPresentation?(req: RecordFromPresentationRequest): Promise<RecordFromPresentationResult>;
  /** same checks as recordFromPresentation, but no worker record is written (recordTx is empty) */
  auditPresentation?(req: RecordFromPresentationRequest): Promise<RecordFromPresentationResult>;
  /** Optional (V1 path): an anchored request for a business identity's legal name and legal country. */
  createBusinessRequest?(req: CreateBusinessRequestRequest): Promise<CreateV1RequestResult>;
  /** Optional (V1 path): verifies a business presentation and anchors its audit record (VAA); writes no record. */
  auditBusinessPresentation?(req: AuditBusinessPresentationRequest): Promise<BusinessAuditResult>;
}

export class VerifierRefusal extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'VerifierRefusal'; }
}
