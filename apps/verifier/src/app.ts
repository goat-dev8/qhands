import { Hono } from 'hono';
import { z } from 'zod';
import { HMAC_HEADERS, verifyRequest, safeErr, VerifierRefusal } from '@qhands/chain';
import type { VerifierCore } from './core.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{3,64}$/);
const hex = z.string().regex(/^[0-9a-f]+$/i);
const policyTaskId = z.string().regex(/^\d{1,18}$/);

/**
 * Every request must carry an HMAC over method, path, timestamp and body hash. Signatures are single use inside the time window.
 * Used by verifier A and by verifier B, each with ITS OWN secret and its own replay memory.
 */
export function hmacGuard(app: Hono, hmacSecret: string, envName = 'VERIFIER_HMAC_SECRET') {
  if (!hmacSecret || hmacSecret.length < 16) throw new Error(envName + ' must be at least 16 characters');
  const seen = new Map<string, number>();
  app.use('*', async (c, next) => {
    if (c.req.path === '/health') return next();
    const body = c.req.method === 'GET' ? '' : await c.req.text();
    const sig = c.req.header(HMAC_HEADERS.sig);
    const v = verifyRequest(hmacSecret, c.req.method, c.req.path, body, { ts: c.req.header(HMAC_HEADERS.ts), sig });
    if (!v.ok) return c.json({ error: 'unauthorized', message: v.reason }, 401);
    const now = Date.now(); for (const [k, t] of seen) if (now - t > 120_000) seen.delete(k);
    if (seen.has(sig!)) return c.json({ error: 'unauthorized', message: 'replayed request' }, 401);
    seen.set(sig!, now);
    c.set('rawBody' as never, body as never);
    await next();
  });
}

export function createVerifierApp(core: VerifierCore, hmacSecret: string, role: 'a' | 'ab' = 'ab') {
  const app = new Hono();
  hmacGuard(app, hmacSecret);
  app.onError((e, c) => {
    if (e instanceof VerifierRefusal) return c.json({ error: e.code, message: e.message, refused: true }, 403);
    if (e instanceof z.ZodError) return c.json({ error: 'bad_request', message: 'Invalid request.' }, 400);
    return c.json({ error: 'internal', message: safeErr(e) }, 500);
  });
  const body = (c: { get(k: never): unknown }) => JSON.parse(c.get('rawBody' as never) as string);
  app.get('/health', c => c.json(role === 'a'
    ? { ok: true, service: 'hands-verifier', role: 'verifier A', escrowSigner: 'A only', custody: 'Supports custody v3 (4 keys: worker, worker B, verifier A, verifier B; threshold 4; no hirer key), v2 and v1 escrows. Anything else is refused with a named error (bad_escrow, bad_escrow_payload, bad_transfer, bad_party_signature, no_attest, bad_attest, no_agent_key). Holds only key A.', note: 'Escrow signer B is a separate service (qhands-verifier-b) with its own login.' }
    : { ok: true, service: 'hands-verifier', role: 'verifier A and B in one process (local development, or before verifier B is deployed)', escrowSigner: 'A and B' }));
  app.post('/provision', async c => c.json(await core.provision(z.object({ taskId: id }).parse(body(c)).taskId)));
  app.post('/cosign/deploy', async c => c.json(await core.cosignDeploy(z.object({ taskId: id, prep: z.any(), agentSig: hex.length(128).optional(), workerSig: hex.length(128), workerSigB: hex.length(128).optional() }).parse(body(c)) as never)));
  app.post('/cosign/transfer', async c => c.json(await core.cosignTransfer(z.object({ taskId: id, kind: z.enum(['release', 'refund']), params: z.any(), digest: hex, partySignature: hex.length(128), extraSignatures: z.record(z.string().regex(/^[0-9]$/), hex.length(128)).optional(), facts: z.any(), policyAttest: z.object({ policyTaskId: z.string(), attestTx: z.string().length(64) }).optional(), policyInstance: z.string().regex(/^<\d{1,12},\d{1,6}>$/).optional() }).parse(body(c)) as never)));
  app.post('/record/worker', async c => c.json(await core.recordWorker(z.object({ workerAccount: z.string().length(50), mode: z.literal('DEV_DEMO'), residence: z.string().length(2), ttlDays: z.number().int().min(1).max(365).optional() }).parse(body(c)))));
  app.post('/v1/request', async c => c.json(await core.createV1Request(z.object({ workerAccount: z.string().length(50), taskId: policyTaskId.optional() }).parse(body(c)))));
  app.post('/v1/record', async c => c.json(await core.recordFromPresentation(z.object({ workerAccount: z.string().length(50), requestJson: z.unknown(), requestMac: z.string().max(200), presentationJson: z.unknown(), ttlDays: z.number().int().min(1).max(365).optional(), taskId: policyTaskId.optional() }).parse(body(c)) as never)));
  app.post('/v1/business/request', async c => c.json(await core.createBusinessRequest(z.object({ account: z.string().length(50), context: z.string().min(1).max(200) }).parse(body(c)))));
  app.post('/v1/business/audit', async c => c.json(await core.auditBusinessPresentation(z.object({ account: z.string().length(50), requestJson: z.unknown(), requestMac: z.string().max(200), presentationJson: z.unknown() }).parse(body(c)) as never)));
  app.post('/v1/audit', async c => c.json(await core.recordFromPresentation({ ...(z.object({ workerAccount: z.string().length(50), requestJson: z.unknown(), requestMac: z.string().max(200), presentationJson: z.unknown(), ttlDays: z.number().int().min(1).max(365).optional(), taskId: policyTaskId.optional() }).parse(body(c)) as object), auditOnly: true } as never)));
  app.post('/attest', async c => c.json(await core.attest(z.object({ taskId: id, policyTaskId, kind: z.enum(['release', 'refund']), reason: z.string(), approvalSig: hex.length(128).optional(), agentPublicKey: hex.length(64).optional(), disputeProof: z.object({ signature: hex.length(128), reasonSha256: hex.length(64) }).optional(), policyInstance: z.string().regex(/^<\d{1,12},\d{1,6}>$/).optional() }).parse(body(c)) as never)));
  return app;
}
