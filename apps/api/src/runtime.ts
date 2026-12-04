import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { SponsorBudget, defaultConfig, ensureDir, derivedSecretHex, registerSecret } from '@qhands/chain';
import { TaskBook } from './db.js';
import { Hands } from './service.js';
import { createApp } from './app.js';
import { createRealChain, createRealRegistry, createRealPolicy, POLICY_CONTRACT } from './chain-real.js';
import { DevVerifier } from './dev-verifier.js';
import { loadOrCreateServiceKeys, loadOrCreateHistoryKeys } from './service-keys.js';
import { HttpVerifier } from './verifier-client.js';
import { createDemoDeps } from './demo/wire.js';
import type { VerifierPort } from '@qhands/chain';
import { FactoryClient } from './factory-client.js';
import { openHostedState, withStateFlush } from './hosted-state.js';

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
    verifier: o.verifier ?? new HttpVerifier(process.env.VERIFIER_URL ?? 'http://127.0.0.1:8790', (process.env.VERIFIER_HMAC_SECRET ?? (() => { const d = derivedSecretHex('verifier-hmac'); registerSecret(d); return d; })())), serviceKeys: loadOrCreateServiceKeys(resolve(dir, 'service-keys.private.json')),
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
  const { state, ...rt } = await buildServer(o);
  const server = serve({ fetch: rt.app.fetch, port, hostname: process.env.HOST ?? '127.0.0.1' });
  if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
  const actual = (server.address() as { port: number }).port;
  return { ...rt, server, port: actual, url: `http://127.0.0.1:${actual}`, state, close: () => new Promise<void>(r => { void state?.sync.stop(); server.close(() => r()); (server as any).closeAllConnections?.(); }) };
}
