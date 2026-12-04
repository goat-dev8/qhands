/**
 * qhands-wallet-gateway: a browser-friendly gRPC-web pass-through to the public Concordium TESTNET node, for a Concordium Wallet
 * extension running on a machine whose network allows only HTTPS on 443 (the node listens on 20000). The wallet's custom-network form
 * builds `${nodeAddress}:${nodePort}/<service>/<method>`, so the secret path segment goes into the node address and the port is 443:
 *   Node Address  https://<host>/g/<WALLET_PATH_TOKEN>      Node Port  443
 * It holds no key and signs nothing: the wallet signs before sending and the node checks as usual. Only the concordium.v2.Queries
 * service is forwarded, only under the secret prefix, with CORS limited to Concordium Wallet extension origins. No dependencies.
 */
import { createServer } from 'node:http';
import { Readable } from 'node:stream';

const UPSTREAM = process.env.RELAY_UPSTREAM ?? 'https://grpc.testnet.concordium.com:20000';
const TOKEN = process.env.WALLET_PATH_TOKEN ?? '';
if (!/^[A-Za-z0-9_-]{24,}$/.test(TOKEN)) { console.error('WALLET_PATH_TOKEN must be 24+ url-safe characters'); process.exit(2); }
const ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;
const PASS = ['content-type', 'x-grpc-web', 'x-user-agent', 'accept', 'grpc-timeout'];
const ROUTE = new RegExp('^/g/' + TOKEN + '(?::\\d+)?(/concordium\\.v2\\.Queries/[A-Za-z]+)$');
let win = Math.floor(Date.now() / 1000), count = 0; // global limit: 60 requests per second
const limited = () => { const s = Math.floor(Date.now() / 1000); if (s !== win) { win = s; count = 0; } return ++count > 60; };

const cors = (req) => {
  const o = req.headers.origin;
  const h = { 'access-control-expose-headers': 'grpc-status,grpc-message,grpc-encoding,grpc-accept-encoding', vary: 'origin' };
  if (!o || ORIGIN_RE.test(o)) h['access-control-allow-origin'] = o ?? '*';
  return h;
};

createServer(async (req, res) => {
  const url = (req.url ?? '').split('?')[0];
  if (url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, service: 'qhands-wallet-gateway', network: 'concordium-testnet' })); }
  const m = ROUTE.exec(url);
  if (!m) { res.writeHead(404); return res.end(); }
  const c = cors(req);
  if (req.headers.origin && !ORIGIN_RE.test(req.headers.origin)) { res.writeHead(403, c); return res.end(); }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...c, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*', 'access-control-max-age': '86400' });
    return res.end();
  }
  if (req.method !== 'POST') { res.writeHead(405, c); return res.end(); }
  if (limited()) { res.writeHead(429, c); return res.end(); }
  const chunks = []; let n = 0;
  for await (const ch of req) { n += ch.length; if (n > 1_000_000) { res.writeHead(413, c); return res.end(); } chunks.push(ch); }
  const headers = {}; for (const k of PASS) if (req.headers[k]) headers[k] = String(req.headers[k]);
  try {
    const up = await fetch(UPSTREAM + m[1], { method: 'POST', headers, body: Buffer.concat(chunks), signal: AbortSignal.timeout(120_000) });
    const out = { ...c }; up.headers.forEach((v, k) => { if (k.startsWith('grpc-') || k === 'content-type') out[k] = v; });
    res.writeHead(up.status, out);
    if (up.body) Readable.fromWeb(up.body).pipe(res); else res.end();
  } catch { if (!res.headersSent) res.writeHead(502, { ...c, 'content-type': 'text/plain' }); res.end('upstream error'); }
}).listen(Number(process.env.PORT ?? 8792), process.env.HOST ?? '0.0.0.0', () => console.log('qhands-wallet-gateway up'));
