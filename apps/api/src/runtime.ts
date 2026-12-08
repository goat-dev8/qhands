import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { SponsorBudget, defaultConfig, ensureDir, derivedSecretHex, registerSecret, isHosted, ConsentLedger, assertHostedNoOwnerKey } from '@qhands/chain';
import { TaskBook } from './db.js';
import { Hands } from './service.js';
import { createApp } from './app.js';
import { createRealChain, createRealRegistry, createRealPolicy, POLICY_CONTRACT } from './chain-real.js';
import { DevVerifier } from './dev-verifier.js';
import { loadOrCreateServiceKeys, loadOrCreateHistoryKeys } from './service-keys.js';
import { HttpVerifier, SplitVerifier } from './verifier-client.js';
import { createDemoDeps } from './demo/wire.js';
import type { VerifierPort } from '@qhands/chain';
import { FactoryClient } from './factory-client.js';
import { openHostedState, withStateFlush } from './hosted-state.js';

/**
 * Verifier A (VERIFIER_URL, VERIFIER_HMAC_SECRET) plus, when VERIFIER_B_URL is set, the separate verifier B (VERIFIER_B_URL, VERIFIER_B_HMAC_SECRET):
 * the escrow then needs a signature from each service (verifier A is then started with VERIFIER_ROLE=a and no longer holds key B).
 * Without VERIFIER_B_URL one verifier process that holds both keys is used (local development, or hosted until verifier B exists).
 */
export function createVerifierFromEnv(): VerifierPort {
  const a = new HttpVerifier(process.env.VERIFIER_URL ?? 'http://127.0.0.1:8790', (process.env.VERIFIER_HMAC_SECRET ?? (() => { const d = derivedSecretHex('verifier-hmac'); registerSecret(d); return d; })()));
  const bUrl = process.env.VERIFIER_B_URL;
  if (!bUrl) {
    // one verifier process that holds both keys (local development, or a hosted deployment before verifier B exists): said plainly in /health
    if (isHosted()) console.warn('VERIFIER_B_URL is not set: the hosted verifier still holds both escrow keys');
    return a;
  }
  const bSecret = process.env.VERIFIER_B_HMAC_SECRET;
  if (!bSecret) throw new Error('VERIFIER_B_HMAC_SECRET is required with VERIFIER_B_URL (verifier B has its own secret, never the one of verifier A)');
  if (bSecret === process.env.VERIFIER_HMAC_SECRET) throw new Error('VERIFIER_B_HMAC_SECRET must differ from VERIFIER_HMAC_SECRET');
  registerSecret(bSecret);
  return new SplitVerifier(a, new HttpVerifier(bUrl, bSecret, 'verifier B'));
}

/** Wires the real chain adapter, registry reader, DEV worker verifier and a file-backed task book. */
export function createRuntime(o: { dbFile?: string; devWorkers?: DevVerifier; dataDir?: string; verifier?: VerifierPort; cfg?: Partial<import('./service.js').HandsConfig> } = {}) {
  const cfg = defaultConfig();
  const dir = ensureDir(o.dataDir ?? cfg.dataDir);
  const book = new TaskBook(o.dbFile ?? resolve(dir, 'hands.db'));
  const hands = new Hands({
    book, chain: createRealChain({ budget: new SponsorBudget(), factory: process.env.FACTORY_URL ? new FactoryClient(process.env.FACTORY_URL, process.env.FACTORY_HMAC_SECRET ?? '') : undefined }), registry: createRealRegistry(),
    workers: o.devWorkers ?? DevVerifier.fromEnv(), cfg: o.cfg,
    // qhands_policy is the source of truth for task facts whenever it is deployed (QHANDS_POLICY=0 switches to the M1 behaviour)
    policy: process.env.QHANDS_POLICY !== '0' && POLICY_CONTRACT.index !== 0n ? createRealPolicy() : undefined,
    historyKeys: loadOrCreateHistoryKeys(resolve(dir, 'history-keys.private.json')),
    verifier: o.verifier ?? createVerifierFromEnv(), serviceKeys: loadOrCreateServiceKeys(resolve(dir, 'service-keys.private.json')),
    // the single-use ledger of owner consent anchors: the same file as the MCP door, kept in the hosted state files
    consent: { ledger: new ConsentLedger(resolve(dir, 'consent-ledger.json')) },
  });
  return { hands, app: createApp(hands), book };
}

/** Everything except listening on a port (the hosted service mounts the MCP endpoint next to this app on one port). */
export async function buildServer(o: Parameters<typeof createRuntime>[0] = {}) {
  // hosted: restore the state files from Postgres before anything opens them
  const state = await openHostedState(ensureDir(o.dataDir ?? defaultConfig().dataDir));
  const rt = createRuntime(o);
  if (state) { state.sync.providers.set('hands.db', () => rt.book.db.serialize()); state.sync.start(); }
  // the no-wallet demo, attack dry-runs, evidence and node reads (read-only except the labelled TEAM DEMO run)
  const deps = await createDemoDeps(rt.hands, { dataDir: o.dataDir });
  if (deps.demoDisabledReason) console.log('demo disabled:', deps.demoDisabledReason);
  rt.app = createApp(rt.hands, deps);
  if (state) rt.app = withStateFlush(rt.app, state.sync);
  return { ...rt, state, demo: deps.demo };
}

export async function startServer(port = Number(process.env.PORT ?? 8787), o: Parameters<typeof createRuntime>[0] = {}) {
  assertHostedNoOwnerKey(); // with QHANDS_HOSTED_NO_OWNER_KEY=1 the API refuses to boot while the owner key or a seed variable is present
  const { state, ...rt } = await buildServer(o);
  const server = serve({ fetch: rt.app.fetch, port, hostname: process.env.HOST ?? '127.0.0.1' });
  if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
  const actual = (server.address() as { port: number }).port;
  return { ...rt, server, port: actual, url: `http://127.0.0.1:${actual}`, state, close: () => new Promise<void>(r => { void state?.sync.stop(); server.close(() => r()); (server as any).closeAllConnections?.(); }) };
}
