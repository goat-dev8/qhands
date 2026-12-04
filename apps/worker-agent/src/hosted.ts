/**
 * Hosted entry of the TEAM reference worker-agent (token 1722) on Render.
 * Holds ONLY its attestation keys (WORKER_KEYS_JSON, Render secret env). No account key, no seed: payments are settled
 * and sponsored by the QHands facilitator (WORKER_FACILITATOR_URL), paid straight to the 1722 payment wallet (WORKER_PAY_TO).
 */
import { serve } from '@hono/node-server';
import { createWorkerAgentApp } from './server.js';

const need = (n: string) => { const v = process.env[n]; if (!v) throw new Error(`${n} is required`); return v; };
const k = JSON.parse(need('WORKER_KEYS_JSON'));
const b = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
const app = await createWorkerAgentApp({
  token: need('WORKER_TOKEN'), payTo: need('WORKER_PAY_TO'), priceMicro: process.env.WORKER_PRICE_MICRO ?? '100000',
  facilitator: need('WORKER_FACILITATOR_URL'),
  keys: { ed25519: { secretKey: b(k.ed.sk), publicKey: b(k.ed.pk) }, mldsa65: { secretKey: b(k.pq.sk), publicKey: b(k.pq.pk) } },
});
const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' });
console.log(`qhands-worker-agent listening on ${port} (token ${process.env.WORKER_TOKEN})`);
