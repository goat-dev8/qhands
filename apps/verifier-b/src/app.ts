import { Hono } from 'hono';
import { z } from 'zod';
import { safeErr, VerifierRefusal } from '@qhands/chain';
import { hmacGuard, type VerifierCore } from '@qhands/verifier';

const id = z.string().regex(/^[A-Za-z0-9_-]{3,64}$/);
const hex = z.string().regex(/^[0-9a-f]+$/i);

/**
 * Verifier B: a separate service with its OWN HMAC secret, its OWN replay memory, no database, and escrow key B only.
 * It exposes the escrow co-signing surface and nothing else: no policy attest, no worker records, no Verify & Access.
 * Release and refund are co-signed only after B has read the contract's decision itself from finalized chain state.
 */
export type ProbeFn = () => Promise<Record<string, unknown>>;
export function createVerifierBApp(core: VerifierCore, hmacSecret: string, o: { probe?: ProbeFn } = {}) {
  const app = new Hono();
  hmacGuard(app, hmacSecret, 'VERIFIER_B_HMAC_SECRET');
  app.onError((e, c) => {
    if (e instanceof VerifierRefusal) return c.json({ error: e.code, message: e.message, refused: true }, 403);
    if (e instanceof z.ZodError) return c.json({ error: 'bad_request', message: 'Invalid request.' }, 400);
    return c.json({ error: 'internal', message: safeErr(e) }, 500);
  });
  const body = (c: { get(k: never): unknown }) => JSON.parse(c.get('rawBody' as never) as string);
  app.get('/health', async c => c.json({
    ...(c.req.query('probe') === 'chain' && o.probe ? { chain: await o.probe() } : {}),
    ok: true, service: 'qhands-verifier-b', role: 'verifier B', escrowSigner: 'B only', database: false,
    custody: 'Supports custody v3 (4 keys: worker, worker B, verifier A, verifier B; threshold 4; no hirer key), v2 and v1 escrows. Anything else is refused with a named error (bad_escrow, bad_escrow_payload, bad_transfer, bad_party_signature, no_attest, bad_attest). Holds only key B.',
    note: 'Escrow signer B only. Own login, no database, nothing shared with verifier A. Co-signs a release or refund only after reading the policy contract decision and the attest transaction from finalized chain state itself.',
    reads: 'qhands_policy view_task and view_config at the last finalized block; the attest transaction and the PLT transfer memo',
    refusals: ['no_attest', 'bad_attest', 'bad_memo', 'bad_policy_state', 'bad_transfer', 'bad_escrow', 'bad_party_signature', 'insufficient_escrow', 'unauthorized (bad or replayed HMAC)'],
  }));
  app.post('/provision', async c => c.json(await core.provision(z.object({ taskId: id }).parse(body(c)).taskId)));
  app.post('/cosign/deploy', async c => c.json(await core.cosignDeploy(z.object({ taskId: id, prep: z.any(), agentSig: hex.length(128).optional(), workerSig: hex.length(128), workerSigB: hex.length(128).optional() }).parse(body(c)) as never)));
  app.post('/cosign/transfer', async c => c.json(await core.cosignTransfer(z.object({ taskId: id, kind: z.enum(['release', 'refund']), params: z.any(), digest: hex, partySignature: hex.length(128), extraSignatures: z.record(z.string().regex(/^[0-9]$/), hex.length(128)).optional(), facts: z.any(), policyAttest: z.object({ policyTaskId: z.string(), attestTx: z.string().length(64) }).optional(), policyInstance: z.string().regex(/^<\d{1,12},\d{1,6}>$/).optional() }).parse(body(c)) as never)));
  return app;
}
