import { signRequest, type RecordWorkerRequest, type RecordWorkerResult, type AttestRequest, type AttestResult, type VerifierPort, type CosignDeployRequest, type CosignTransferRequest, type VerifierPublicKeys, type VerifierSigs, VerifierRefusal, type CreateV1RequestRequest, type CreateV1RequestResult, type RecordFromPresentationRequest, type RecordFromPresentationResult, type CreateBusinessRequestRequest, type AuditBusinessPresentationRequest, type BusinessAuditResult } from '@qhands/chain';

/** Talks to a verifier process over HTTP with an HMAC over method, path, timestamp and body. The API never holds verifier private keys. */
export class HttpVerifier implements VerifierPort {
  constructor(private baseUrl: string, private secret: string, private label = 'verifier') {
    if (!secret) throw new Error(label === 'verifier' ? 'VERIFIER_HMAC_SECRET is required to talk to the verifier' : `the HMAC secret for ${label} is required`);
  }
  private async call<T>(path: string, body: unknown): Promise<T> {
    const raw = JSON.stringify(body);
    const res = await fetch(this.baseUrl.replace(/\/$/, '') + path, { method: 'POST', headers: { 'content-type': 'application/json', ...signRequest(this.secret, 'POST', path, raw) }, body: raw, signal: AbortSignal.timeout(60_000) });
    const text = await res.text(); let j: any; try { j = text ? JSON.parse(text) : {}; } catch { j = { error: 'non_json', message: text.slice(0, 200) }; }
    // a refusal keeps its code; from a named service the message says which service refused
    if (res.status === 403 && j.refused) throw new VerifierRefusal(j.error, this.label === 'verifier' ? j.message : `${this.label} refused: ${j.message}`);
    if (!res.ok) throw new Error(`${this.label} ${path} answered ${res.status}: ${j.error ?? ''} ${j.message ?? ''}`.trim());
    return j as T;
  }
  provision(taskId: string) { return this.call<VerifierPublicKeys>('/provision', { taskId }); }
  cosignDeploy(req: CosignDeployRequest) { return this.call<VerifierSigs>('/cosign/deploy', req); }
  cosignTransfer(req: CosignTransferRequest) { return this.call<VerifierSigs>('/cosign/transfer', req); }
  recordWorker(req: RecordWorkerRequest) { return this.call<RecordWorkerResult>('/record/worker', req); }
  attest(req: AttestRequest) { return this.call<AttestResult>('/attest', req); }
  createV1Request(req: CreateV1RequestRequest) { return this.call<CreateV1RequestResult>('/v1/request', req); }
  recordFromPresentation(req: RecordFromPresentationRequest) { return this.call<RecordFromPresentationResult>('/v1/record', req); }
  auditPresentation(req: RecordFromPresentationRequest) { return this.call<RecordFromPresentationResult>('/v1/audit', req); }
  createBusinessRequest(req: CreateBusinessRequestRequest) { return this.call<CreateV1RequestResult>('/v1/business/request', req); }
  auditBusinessPresentation(req: AuditBusinessPresentationRequest) { return this.call<BusinessAuditResult>('/v1/business/audit', req); }
}

/**
 * Two separate verifier services behind one port. Verifier A (holds escrow key A, the policy verifier account, worker records and Verify & Access)
 * and verifier B (holds escrow key B only, own host, own HMAC secret, no database) are asked INDEPENDENTLY. The escrow needs both halves:
 * if either service refuses, nothing is signed and the refusal (code and the name of the service) is raised.
 * Escrow key A is taken from A only and key B from B only, whatever either one answers about the other's key.
 */
export class SplitVerifier implements VerifierPort {
  createV1Request?: VerifierPort['createV1Request']; recordFromPresentation?: VerifierPort['recordFromPresentation']; auditPresentation?: VerifierPort['auditPresentation'];
  createBusinessRequest?: VerifierPort['createBusinessRequest']; auditBusinessPresentation?: VerifierPort['auditBusinessPresentation'];
  constructor(private a: VerifierPort, private b: VerifierPort) {
    if (a.createV1Request) this.createV1Request = r => a.createV1Request!(r);
    if (a.recordFromPresentation) this.recordFromPresentation = r => a.recordFromPresentation!(r);
    if (a.auditPresentation) this.auditPresentation = r => a.auditPresentation!(r);
    if (a.createBusinessRequest) this.createBusinessRequest = r => a.createBusinessRequest!(r);
    if (a.auditBusinessPresentation) this.auditBusinessPresentation = r => a.auditBusinessPresentation!(r);
  }
  /** Both services answer; a refusal from either one wins over a plain failure so the named error reaches the caller. */
  private async both<T>(fa: Promise<T>, fb: Promise<T>): Promise<[T, T]> {
    const [ra, rb] = await Promise.allSettled([fa, fb]);
    if (ra.status === 'fulfilled' && rb.status === 'fulfilled') return [ra.value, rb.value];
    const failed = [ra, rb].filter((r): r is PromiseRejectedResult => r.status === 'rejected').map(r => r.reason);
    throw failed.find(e => e instanceof VerifierRefusal) ?? failed[0];
  }
  private need(v: string | undefined, what: string): string { if (!v) throw new Error(`${what} was not returned by its own service`); return v; }
  async provision(taskId: string): Promise<VerifierPublicKeys> {
    const [a, b] = await this.both(this.a.provision(taskId), this.b.provision(taskId));
    return { verifierA: this.need(a.verifierA, 'escrow key A'), verifierB: this.need(b.verifierB, 'escrow key B') };
  }
  async cosignDeploy(req: CosignDeployRequest): Promise<VerifierSigs> {
    const [a, b] = await this.both(this.a.cosignDeploy(req), this.b.cosignDeploy(req));
    return { verifierA: this.need(a.verifierA, 'signature A'), verifierB: this.need(b.verifierB, 'signature B') };
  }
  async cosignTransfer(req: CosignTransferRequest): Promise<VerifierSigs> {
    const [a, b] = await this.both(this.a.cosignTransfer(req), this.b.cosignTransfer(req));
    return { verifierA: this.need(a.verifierA, 'signature A'), verifierB: this.need(b.verifierB, 'signature B') };
  }
  recordWorker(req: RecordWorkerRequest) { return this.a.recordWorker(req); }
  attest(req: AttestRequest) { return this.a.attest(req); }
}
