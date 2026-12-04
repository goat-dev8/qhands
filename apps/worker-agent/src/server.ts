/**
 * Reference worker-agent: sells ONE instant digital task, "verify a document hash", behind an HTTP 402 endpoint (x402, Concordium `exact`, EUDemo test token).
 *   POST /verify-document-hash  { url: <public https URL>, expectedSha256: <64 hex> }
 * The service fetches the bytes (SSRF-guarded), hashes them, and returns a signed attestation: does sha256(bytes) equal the expected hash.
 * Mutual verification: before it accepts a payment it verifies the PAYER agent (badge, card hash, finalized registry read, controller signature
 * bound to this exact payment). The caller (hire_agent) does the reverse for this agent before paying.
 * Labelled TEAM: operated by the QHands team, not a third party.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { x402HTTPResourceServer, HTTPFacilitatorClient } from '@x402/core/server';
import { x402ResourceServer } from '@x402/core/server';
import { decodePaymentSignatureHeader } from '@x402/core/http';
import { ExactConcordiumScheme } from '@x402/concordium/exact/server';
import { CONCORDIUM_TESTNET_CAIP2 } from '@x402/concordium';
import { assertPublicHttps, safeErr } from '@qhands/chain';
import { hybridSign, type HybridKeys } from '@qhands/receipt';
import { createHash } from 'node:crypto';
import { PROOF_HEADER, decodeProof, verifyAgentProof, NonceStore, sha256Hex, X402_MEMO_RE, type IdentityDeps, type PaymentBinding } from './identity.js';

/** The paying account of an x402 Concordium payload: the sender signed header of the sponsored transaction. */
export const senderOf = (p: any): string | undefined => p?.payload?.sender ?? p?.payload?.signedTransaction?.header?.sender;
export const SERVICE_PATH = '/verify-document-hash';
export const ATTEST_DOMAIN = 'QHANDS-A2A-ATTEST-V1\n';
export const MAX_DOC_BYTES = 2 * 1024 * 1024;

export interface WorkerAgentConfig {
  /** shown on /health; default marks the TEAM reference worker-agent */
  label?: string;
  /** this agent's CIS-8004 token */
  token: string;
  /** payment wallet (x402 payTo) */
  payTo: string;
  /** price in micro EUDemo */
  priceMicro: string;
  asset?: string;
  /** facilitator base URL, or an object with the FacilitatorClient methods (tests) */
  facilitator: string | ConstructorParameters<typeof x402ResourceServer>[0];
  /** the worker's own keys: signs the attestation (hybrid; the post-quantum half is an optional extra) */
  keys: HybridKeys;
  allowSameAgent?: boolean;
  identityDeps?: IdentityDeps;
  fetchBytes?: (url: string) => Promise<Buffer>;
  network?: string;
}

export const Body = z.object({ url: z.string().url().max(500), expectedSha256: z.string().regex(/^[0-9a-fA-F]{64}$/) });

async function defaultFetchBytes(url: string): Promise<Buffer> {
  let cur = url;
  for (let hop = 0; hop < 3; hop++) {
    await assertPublicHttps(cur);
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10_000);
    try {
      const r = await fetch(cur, { redirect: 'manual', signal: ac.signal, headers: { 'user-agent': 'qhands-worker-agent/1' } });
      if ([301, 302, 307, 308].includes(r.status) && r.headers.get('location')) { cur = new URL(r.headers.get('location')!, cur).toString(); continue; }
      if (r.status !== 200) throw Object.assign(new Error(`document URL answered ${r.status}`), { code: 'DOC_STATUS' });
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_DOC_BYTES) throw Object.assign(new Error('document too large'), { code: 'DOC_TOO_LARGE' });
      return buf;
    } finally { clearTimeout(t); }
  }
  throw Object.assign(new Error('too many redirects'), { code: 'DOC_REDIRECTS' });
}

/** Behind a TLS-terminating proxy the request URL says http; the 402 challenge must name the https address clients really use. */
export function publicUrl(url: string, forwardedProto?: string): string {
  const u = new URL(url); const proto = forwardedProto?.split(',')[0]?.trim();
  if (proto === 'https' || proto === 'http') u.protocol = proto + ':'; else if (!/^(localhost|127\.|\[::1\])/.test(u.hostname)) u.protocol = 'https:';
  return u.toString();
}

export async function createWorkerAgentApp(cfg: WorkerAgentConfig) {
  const network = cfg.network ?? CONCORDIUM_TESTNET_CAIP2;
  const asset = cfg.asset ?? 'EUDemo';
  const client = typeof cfg.facilitator === 'string' ? new HTTPFacilitatorClient({ url: cfg.facilitator }) : cfg.facilitator;
  const rs = new x402ResourceServer(client as never).register(network as never, new ExactConcordiumScheme());
  const routes = { [`POST ${SERVICE_PATH}`]: { accepts: { scheme: 'exact', network, payTo: cfg.payTo, price: { amount: cfg.priceMicro, asset }, maxTimeoutSeconds: 300 }, description: 'Verify a document hash: fetch a public URL, hash the bytes, return a signed attestation', mimeType: 'application/json' } };
  const http = new x402HTTPResourceServer(rs, routes as never);
  await http.initialize();
  const nonces = new NonceStore();
  const fetchBytes = cfg.fetchBytes ?? defaultFetchBytes;
  const app = new Hono();
  app.get('/health', c => c.json({ ok: true, service: 'qhands-worker-agent', label: cfg.label ?? 'TEAM reference worker-agent (not a third party)', token: cfg.token, network }));
  app.get('/.well-known/qhands-agent.json', c => c.json({ token: cfg.token, payTo: cfg.payTo, network, asset, priceMicro: cfg.priceMicro, service: SERVICE_PATH, attestationEd25519Pk: Buffer.from(cfg.keys.ed25519.publicKey).toString('hex') }));

  app.post(SERVICE_PATH, async c => {
    const raw = await c.req.text();
    const adapter = { getHeader: (n: string) => c.req.header(n), getMethod: () => 'POST', getPath: () => SERVICE_PATH, getUrl: () => publicUrl(c.req.url, c.req.header('x-forwarded-proto')), getAcceptHeader: () => c.req.header('accept') ?? '', getUserAgent: () => c.req.header('user-agent') ?? '', getBody: () => { try { return JSON.parse(raw); } catch { return undefined; } } };
    const paymentHeader = c.req.header('payment-signature') ?? c.req.header('x-payment');
    // 1. who is paying? Checked before the facilitator is asked to verify or sponsor anything.
    let payer: Awaited<ReturnType<typeof verifyAgentProof>> | undefined;
    let decodedMemo: string | undefined;
    if (paymentHeader) {
      let payerAccount: string | undefined;
      try { const dp: any = decodePaymentSignatureHeader(paymentHeader); payerAccount = senderOf(dp); } catch (e) { console.error('decode failed', (e as Error).message); }
      if (!payerAccount) return c.json({ error: 'bad_payment_header' }, 400);
      const expected: PaymentBinding = { sender: payerAccount, payTo: cfg.payTo, amount: cfg.priceMicro, asset, resource: SERVICE_PATH };
      payer = await verifyAgentProof(decodeProof(Buffer.from(c.req.header(PROOF_HEADER) ?? '', 'utf8').toString()), { expected, ownToken: cfg.token, allowSameAgent: cfg.allowSameAgent, nonces, deps: cfg.identityDeps });
      if (payer.ok) { const m = decodeProof(Buffer.from(c.req.header(PROOF_HEADER) ?? '', 'utf8').toString())?.binding?.memo; if (m !== undefined && !X402_MEMO_RE.test(m)) return c.json({ error: 'bad_memo', message: 'The payment memo must be QHX1:<64 hex>. Nothing was charged.' }, 400); decodedMemo = m; }
      if (!payer.ok) return c.json({ error: payer.status === 'unknown' ? 'registry_unknown' : 'payer_not_accepted', code: payer.code, message: payer.reason, retry: payer.status === 'unknown' }, payer.status === 'unknown' ? 503 : 403);
    }
    // 2. x402: 402 challenge, or verify the payment with the facilitator
    const r = await http.processHTTPRequest({ adapter: adapter as never, path: SERVICE_PATH, method: 'POST', paymentHeader });
    if (r.type === 'payment-error') { for (const [k, v] of Object.entries(r.response.headers)) c.header(k, v); return c.json((r.response.body ?? {}) as never, r.response.status as 402); }
    if (r.type === 'no-payment-required') return c.json({ error: 'misconfigured' }, 500);
    // 3. do the work; settle (charge) only if it succeeded
    let body: z.infer<typeof Body>;
    try { body = Body.parse(JSON.parse(raw)); } catch { return c.json({ error: 'bad_request', message: 'Body must be { url, expectedSha256 }. Nothing was charged.' }, 400); }
    let bytes: Buffer;
    try { bytes = await fetchBytes(body.url); } catch (e) { return c.json({ error: 'document_unavailable', message: safeErr(e) + ' Nothing was charged.' }, 502); }
    const actual = createHash('sha256').update(bytes).digest('hex');
    const result = { task: 'verify-document-hash', url: body.url, expectedSha256: body.expectedSha256.toLowerCase(), actualSha256: actual, match: actual === body.expectedSha256.toLowerCase(), bytes: bytes.length, payerToken: payer && payer.ok ? payer.token : null, workerToken: cfg.token, paymentMemo: decodedMemo ?? null, at: new Date().toISOString() };
    const attestation = hybridSign(result, cfg.keys, ATTEST_DOMAIN);
    const s = await http.processSettlement(r.paymentPayload, r.paymentRequirements, r.declaredExtensions);
    if (!s.success) { for (const [k, v] of Object.entries(s.headers ?? {})) c.header(k, v); return c.json((s.response?.body ?? { error: 'settle_failed', message: s.errorMessage }) as never, (s.response?.status ?? 402) as 402); }
    for (const [k, v] of Object.entries(s.headers)) c.header(k, v);
    return c.json({ result, attestation, settlement: { transaction: s.transaction, network: s.network, payer: s.payer }, attestationSha256: sha256Hex(JSON.stringify(attestation)) });
  });
  return app;
}
