import { signRequest, type RecordWorkerRequest, type RecordWorkerResult, type AttestRequest, type AttestResult, type VerifierPort, type CosignDeployRequest, type CosignTransferRequest, type VerifierPublicKeys, type VerifierSigs, VerifierRefusal, type CreateV1RequestRequest, type CreateV1RequestResult, type RecordFromPresentationRequest, type RecordFromPresentationResult, type CreateBusinessRequestRequest, type AuditBusinessPresentationRequest, type BusinessAuditResult } from '@qhands/chain';

/** Talks to the verifier process over HTTP with an HMAC over method, path, timestamp and body. The API never holds verifier private keys. */
export class HttpVerifier implements VerifierPort {
  constructor(private baseUrl: string, private secret: string) {
    if (!secret) throw new Error('VERIFIER_HMAC_SECRET is required to talk to the verifier');
  }
  private async call<T>(path: string, body: unknown): Promise<T> {
    const raw = JSON.stringify(body);
    const res = await fetch(this.baseUrl.replace(/\/$/, '') + path, { method: 'POST', headers: { 'content-type': 'application/json', ...signRequest(this.secret, 'POST', path, raw) }, body: raw, signal: AbortSignal.timeout(60_000) });
    const text = await res.text(); let j: any; try { j = text ? JSON.parse(text) : {}; } catch { j = { error: 'non_json', message: text.slice(0, 200) }; }
    if (res.status === 403 && j.refused) throw new VerifierRefusal(j.error, j.message);
    if (!res.ok) throw new Error(`verifier ${path} answered ${res.status}: ${j.error ?? ''} ${j.message ?? ''}`.trim());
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
