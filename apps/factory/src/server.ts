import { serve } from '@hono/node-server';
import * as sdk from '@concordium/web-sdk';
import { pgSql, loadIdentitySecretsFromEnv, registerSecret, getClient, safeErr, MAX_CRED_NUMBER } from '@qhands/chain';
import { FactoryStore } from './store.js';
import { FactoryService } from './service.js';
import { createFactoryApp } from './app.js';

/** Hard limits of the free-tier factory: 40 escrows a day and credential indexes only up to 180 (of 0..200). */
export const LIMITS = { dailyCap: 40, ceiling: 180, startAt: 20, maxPreparesPerTask: 3 };

async function main() {
  const url = process.env.DATABASE_URL, secret = process.env.FACTORY_HMAC_SECRET;
  if (!url || !secret) throw new Error('DATABASE_URL and FACTORY_HMAC_SECRET are required');
  registerSecret(url); registerSecret(secret);
  const secrets = loadIdentitySecretsFromEnv();
  const sql = await pgSql(url);
  const store = new FactoryStore(sql, { ...LIMITS, ceiling: Math.min(LIMITS.ceiling, MAX_CRED_NUMBER) });
  await store.init();
  // credential indexes already used by earlier runs of this identity (a list of numbers, not a secret): never hand them out again
  const used = (process.env.FACTORY_USED_INDEXES ?? '').split(',').map(x => x.trim()).filter(Boolean).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= MAX_CRED_NUMBER);
  if (used.length) await store.markTaken(used, 'seed');
  // an index counts as taken when the chain already holds an account for it (earlier runs used some)
  const chain = {
    isTaken: async (_n: number, address: string) => {
      try { await getClient().getAccountInfo(sdk.AccountAddress.fromBase58(address)); return true; }
      catch (e) { if (/not found|unknown|NOT_FOUND/i.test(String((e as Error)?.message) + String((e as { code?: unknown })?.code))) return false; throw e; }
    },
  };
  const svc = new FactoryService(store, secrets, chain);
  const app = createFactoryApp(svc, store, secret);
  const port = Number(process.env.PORT ?? 8791);
  serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? '0.0.0.0' });
  console.log(`qhands-factory listening on :${port} (testnet; POST /escrow only; limits ${LIMITS.dailyCap}/day, index ceiling ${LIMITS.ceiling})`);
}

if (process.argv[1]?.split(String.fromCharCode(92)).join('/').endsWith('apps/factory/src/server.ts')) main().catch(e => { console.error(safeErr(e)); process.exit(2); });
