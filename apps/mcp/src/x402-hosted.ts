import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { Hono } from 'hono';
import { defaultConfig, safeErr } from '@qhands/chain';
import { createFacilitator, createFacilitatorApp, localFacilitatorClient, createWorkerAgentApp, loadHybridKeys, publicUrl } from '@qhands/worker-agent';

/** 1716's payment wallet (CIS-8004 agentWallet, set by setAgentWallet e6223e38…): the x402 payTo of QHands' own paid service. */
export const AGENT_PAY_WALLET = '4oxgZoYZcjBmqJ5HBcUeZXE8A53zrNqRropQvbux5485RQWRRo';

/**
 * x402 inside the hosted API (no new key copies):
 *   /x402/facilitator/*  the QHands facilitator (GET /supported, POST /verify, POST /settle); sponsors fees with the API's existing sponsor key (cred 1)
 *   /x402/worker/*       the TEAM reference worker-agent 1722 (own keys WORKER_KEYS_JSON, own payment wallet WORKER_PAY_TO)
 *   /x402/agent/*        QHands' OWN paid service: agent token 1716 sells "verify a document hash" for EUDemo, paid to its payment wallet,
 *                        attested with 1716's own keys; it checks the paying agent's badge and controller proof before taking money.
 * Both TEAM-operated; a payer must be another registered agent.
 */
export async function mountX402(o: { token: string; priceMicro?: string; keyFile?: string; demo?: (app: Hono, workerOn: boolean) => void }) {
  const app = new Hono();
  const status: { facilitator: string; agentService: string; workerAgent: string; sponsor?: string } = { facilitator: 'off', agentService: 'off', workerAgent: 'off' };
  let f: Awaited<ReturnType<typeof createFacilitator>> | undefined;
  try {
    f = await createFacilitator();
    app.route('/x402/facilitator', createFacilitatorApp(f));
    status.facilitator = 'on'; status.sponsor = f.sponsorAddress;
  } catch (e) { status.facilitator = `off: ${safeErr(e)}`; }
  try {
    if (!f) throw new Error('no facilitator');
    const keyFile = o.keyFile ?? resolve(defaultConfig().dataDir, 'agent-keys.private.json');
    if (!existsSync(keyFile)) throw new Error('agent keys are not present on this instance');
    const svc = await createWorkerAgentApp({ token: o.token, payTo: AGENT_PAY_WALLET, priceMicro: o.priceMicro ?? process.env.QHANDS_X402_PRICE_MICRO ?? '50000', facilitator: localFacilitatorClient(f) as never, keys: loadHybridKeys(keyFile), label: 'QHands agent 1716 (the hirer; it also sells one paid service). TEAM-operated, not a third party' });
    app.route('/x402/agent', svc);
    status.agentService = 'on';
  } catch (e) { status.agentService = `off: ${safeErr(e)}`; }
  // the TEAM worker-agent 1722 as its own app: its own attestation keys (WORKER_KEYS_JSON) and payment wallet, nothing shared with 1716 but the facilitator
  try {
    const kj = process.env.WORKER_KEYS_JSON, tok = process.env.WORKER_TOKEN, payTo = process.env.WORKER_PAY_TO;
    if (!f || !kj || !tok || !payTo) throw new Error('worker-agent env not set');
    const k = JSON.parse(kj); const b = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
    const w = await createWorkerAgentApp({ token: tok, payTo, priceMicro: process.env.WORKER_PRICE_MICRO ?? '100000', facilitator: localFacilitatorClient(f) as never,
      keys: { ed25519: { secretKey: b(k.ed.sk), publicKey: b(k.ed.pk) }, mldsa65: { secretKey: b(k.pq.sk), publicKey: b(k.pq.pk) } } });
    app.route('/x402/worker', w);
    status.workerAgent = 'on';
  } catch (e) { status.workerAgent = `off: ${safeErr(e)}`; }
  try { o.demo?.(app, status.workerAgent === 'on'); } catch (e) { console.error('a2a demo not mounted', safeErr(e)); }
  app.get('/x402/status', c => c.json(status));
  // the facilitator URL named in the agent card answers with what it is and how to call it (it was a 404)
  app.get('/x402/facilitator', c => { const origin = new URL(publicUrl(c.req.url, c.req.header('x-forwarded-proto'))).origin; return c.json({ service: 'QHands x402 facilitator for the Concordium exact scheme (testnet, EUDemo)', operator: 'QHands team', on: status.facilitator === 'on', sponsor: status.sponsor ?? null, endpoints: { supported: `${origin}/x402/facilitator/supported`, verify: `POST ${origin}/x402/facilitator/verify`, settle: `POST ${origin}/x402/facilitator/settle` }, doc: 'https://github.com/goat-dev8/qhands/blob/main/docs/X402_FACILITATOR.md' }); });
  // the bare service URLs answer with a descriptor instead of an error, so anyone opening the endpoint named in a card sees what to call
  for (const [path, key] of [['/x402/agent', 'agentService'], ['/x402/worker', 'workerAgent']] as const) {
    app.get(path, c => { const origin = new URL(publicUrl(c.req.url, c.req.header('x-forwarded-proto'))).origin; return c.json({ service: 'verify-document-hash (x402, paid in EUDemo test tokens)', operator: 'QHands team, testnet only', on: (status as Record<string, string>)[key] === 'on', call: `POST ${origin}${path}/verify-document-hash with { url, expectedSha256 }: HTTP 402 challenge first`, descriptor: `${origin}${path}/.well-known/qhands-agent.json`, health: `${origin}${path}/health` }); });
  }
  app.all('/x402/*', c => (Object.values(status).some(v => v === 'on') ? c.json({ error: 'not_found', message: 'Unknown x402 path. See /x402/status.', ...status }, 404) : c.json({ error: 'x402_unavailable', ...status }, 503)));
  return { app, status };
}
