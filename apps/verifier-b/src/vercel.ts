import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildVerifierBFromEnv } from './env.js';
import { chainProbe } from './probe.js';

/**
 * Vercel serverless adapter (Node runtime). The four functions /api/health, /api/provision, /api/cosign/deploy and /api/cosign/transfer all call this
 * handler. It rebuilds a standard Request with the "/api" prefix removed (so the HMAC is over the same method and path the API signed: /provision, ...),
 * hands it to verifier B's Hono app and writes the answer back. The request body is read raw (the HMAC covers its exact bytes).
 * Replay memory lives in the function instance; see docs/E4b.md for why a replay is harmless.
 */
let built: ReturnType<typeof buildVerifierBFromEnv> | undefined;
const readRaw = (req: IncomingMessage) => new Promise<Buffer>((resolve, reject) => { const c: Buffer[] = []; req.on('data', d => c.push(Buffer.from(d))); req.on('end', () => resolve(Buffer.concat(c))); req.on('error', reject); });

export async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    built ??= buildVerifierBFromEnv({ probe: chainProbe });
    const u = new URL(req.url ?? '/', 'https://verifier-b.invalid');
    const path = u.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
    const method = (req.method ?? 'GET').toUpperCase();
    const raw = method === 'GET' || method === 'HEAD' ? undefined : await readRaw(req);
    const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v); else if (Array.isArray(v)) headers.set(k, v.join(', '));
    headers.delete('content-length');
    const r = await built.app.fetch(new Request('https://verifier-b.invalid' + path + u.search, { method, headers, ...(raw ? { body: new Uint8Array(raw) } : {}) }));
    res.statusCode = r.status; r.headers.forEach((v, k) => res.setHeader(k, v)); res.setHeader('cache-control', 'no-store');
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.statusCode = 500; res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'internal', message: String((e as Error).message ?? e).replace(/[0-9a-f]{64,}/gi, '[redacted]').slice(0, 200) }));
  }
}
