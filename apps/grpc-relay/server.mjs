/**
 * qhands-grpc-relay: a gRPC-web pass-through to the public Concordium TESTNET node, for development machines whose network allows only
 * HTTPS on port 443 (the node listens on 20000). It holds no key and signs nothing: transactions are signed by the caller before they
 * are sent, and the node checks them as usual. Only callers with the relay key (header x-relay-key) are forwarded, and only to the
 * concordium.v2.Queries service. No dependencies.
 */
import { createServer } from 'node:http';
import { timingSafeEqual, createHash } from 'node:crypto';
import { Readable } from 'node:stream';

const UPSTREAM = process.env.RELAY_UPSTREAM ?? 'https://grpc.testnet.concordium.com:20000';
const KEY = process.env.RELAY_KEY ?? '';
if (KEY.length < 32) { console.error('RELAY_KEY must be at least 32 characters'); process.exit(2); }
const h = s => createHash('sha256').update(s).digest();
const okKey = k => typeof k === 'string' && timingSafeEqual(h(k), h(KEY));
const PASS = ['content-type', 'x-grpc-web', 'x-user-agent', 'accept', 'grpc-timeout'];

createServer(async (req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, service: 'qhands-grpc-relay', network: 'concordium-testnet' })); }
  if (req.method !== 'POST' || !/^\/concordium\.v2\.Queries\/[A-Za-z]+$/.test(req.url ?? '')) { res.writeHead(404); return res.end(); }
  if (!okKey(req.headers['x-relay-key'])) { res.writeHead(401); return res.end(); }
  const chunks = []; for await (const c of req) chunks.push(c);
  const headers = {}; for (const k of PASS) if (req.headers[k]) headers[k] = String(req.headers[k]);
  try {
    const up = await fetch(UPSTREAM + req.url, { method: 'POST', headers, body: Buffer.concat(chunks), signal: AbortSignal.timeout(300_000) });
    const out = {}; up.headers.forEach((v, k) => { if (k.startsWith('grpc-') || k === 'content-type') out[k] = v; });
    out['access-control-expose-headers'] = 'grpc-status,grpc-message';
    res.writeHead(up.status, out);
    if (up.body) Readable.fromWeb(up.body).pipe(res); else res.end();
  } catch (e) { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end('upstream error'); }
}).listen(Number(process.env.PORT ?? 8791), process.env.HOST ?? '0.0.0.0', () => console.log('qhands-grpc-relay up'));
