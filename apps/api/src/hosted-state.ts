import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { StateSync, pgSql, registerSecret, type Sql } from '@qhands/chain';

/** Files of the API that must survive a sleep or redeploy of the free-tier host. */
export const API_STATE_FILES = ['hands.db', 'history-keys.private.json', 'service-keys.private.json', 'agent-keys.private.json', 'attack-escrow.private.json', 'attack-escrow-v2.private.json', 'attack-escrow-v3.private.json', 'sponsor-ledger.json', 'consent-ledger.json', 'mcp-agent-keys.private.json'];

/** One-time seeds for files that already exist elsewhere (the registered agent's keys, the empty attack-test escrow). Written only when the file is absent. */
const SEEDS: Record<string, string> = { 'agent-keys.private.json': 'QHANDS_AGENT_KEYS_JSON', 'attack-escrow.private.json': 'QHANDS_ATTACK_ESCROW_JSON', 'attack-escrow-v2.private.json': 'QHANDS_ATTACK_ESCROW_V2_JSON' };

export interface HostedState { sync: StateSync; sql: Sql }

/** When DATABASE_URL is set the API keeps its state in Postgres: restore before anything opens a file, flush after changes. */
export async function openHostedState(dir: string, env = process.env): Promise<HostedState | undefined> {
  const url = env.DATABASE_URL;
  if (!url) return undefined;
  const kekHex = env.STATE_KEK;
  if (!kekHex || !/^[0-9a-fA-F]{64}$/.test(kekHex)) throw new Error('STATE_KEK (64 hex characters) is required when DATABASE_URL is set');
  registerSecret(url); registerSecret(kekHex);
  mkdirSync(dir, { recursive: true });
  const sql = await pgSql(url);
  const sync = new StateSync(sql, 'api', Buffer.from(kekHex, 'hex'), dir, API_STATE_FILES);
  await sync.init();
  const restored = await sync.restore();
  console.log('state restored from Postgres:', restored.join(',') || '(nothing yet)');
  sync.onFlush = names => console.log('state saved to Postgres:', names.join(','));
  for (const [file, key] of Object.entries(SEEDS)) {
    const v = env[key];
    if (v) registerSecret(v);
    if (v && !existsSync(resolve(dir, file))) writeFileSync(resolve(dir, file), v);
  }
  return { sync, sql };
}

/** Wraps the app so that every non-GET request schedules a flush of the changed state files. */
export function withStateFlush(app: Hono, sync: StateSync): Hono {
  const outer = new Hono();
  outer.use('*', async (c, next) => { await next(); if (c.req.method !== 'GET' && c.req.method !== 'HEAD') sync.schedule(); });
  outer.route('/', app);
  return outer;
}
