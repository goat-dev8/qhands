/**
 * Local rehearsal of the hosted factory path, with no cloud and no secrets printed: an in-process Postgres (PGlite) behind a socket,
 * the real factory process in hosted mode (identity secrets from a temp secret file derived from the local seed, 21..24 only),
 * and the API's FactoryClient asking it for an escrow. Nothing is deployed on chain.
 *   pnpm tsx scripts/hosted-smoke.ts
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { seedIdentitySecrets, exportIdentitySecrets, newEdKey, REPO_ROOT, safeErr, ROLE_CRED, accountKeyHex, addressForCredNumber, IDENTITY } from '@qhands/chain';
import { FactoryClient } from '../apps/api/src/factory-client.js';

const tmp = mkdtempSync(join(tmpdir(), 'qh-smoke-'));
let child: ReturnType<typeof spawn> | undefined; let sock: PGLiteSocketServer | undefined;
process.on('uncaughtException', e => { if (!/ECONNRESET/.test(String(e))) { console.error(safeErr(e)); process.exitCode = 1; } });
try {
  const db = new PGlite(); await db.waitReady;
  sock = new PGLiteSocketServer({ db, port: 5544, host: '127.0.0.1' }); await sock.start();
  const file = join(tmp, 'identity.json'); writeFileSync(file, JSON.stringify(exportIdentitySecrets(seedIdentitySecrets(), 20, 180)));
  const hmac = randomBytes(32).toString('hex');
  const used: number[] = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/gowe/cred-index.json'), 'utf8')).used;
  const env = { ...process.env, QHANDS_HOSTED: '1', DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5544/postgres', FACTORY_HMAC_SECRET: hmac, QHANDS_IDENTITY_SECRETS_FILE: file, FACTORY_USED_INDEXES: used.join(','), PORT: '8791', HOST: '127.0.0.1', HANDS_ENV_PATH: join(tmp, 'absent.env') };
  child = spawn(process.execPath, ['--import', 'tsx', resolve(REPO_ROOT, 'apps/factory/src/server.ts')], { env, cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout!.on('data', d => { log += d; }); child.stderr!.on('data', d => { log += d; });
  for (let i = 0; i < 60 && !/listening/.test(log); i++) await new Promise(r => setTimeout(r, 500));
  if (!/listening/.test(log)) throw new Error('factory did not start: ' + log.slice(-300));
  const c = new FactoryClient('http://127.0.0.1:8791', hmac);
  const t0 = Date.now();
  const r = await c.reserve('smoke-task-1');
  console.log('reserved index', r.credNumber, 'address', r.address, (Date.now() - t0) + ' ms');
  const again = await c.reserve('smoke-task-1');
  console.log('idempotent:', again.credNumber === r.credNumber);
  const keys = { agent: newEdKey().publicKey, worker: newEdKey().publicKey, verifierA: newEdKey().publicKey, verifierB: newEdKey().publicKey };
  const prep = await c.prepare({ taskId: 'smoke-task-1', credNumber: r.credNumber, publicKeys: keys });
  console.log('prepared: address matches reservation:', prep.address === r.address, 'digest', prep.digestHex.slice(0, 16) + '...');
  const bad = await fetch('http://127.0.0.1:8791/escrow', { method: 'POST', body: JSON.stringify({ op: 'reserve', taskId: 'x-1', nonce: 'a'.repeat(32) }) });
  console.log('unsigned request:', bad.status);
  // the hosted API in the same rehearsal: role keys only (owner, sponsor, agent, anchor, demoWorker1), state in the same Postgres
  const apiEnv: Record<string, string> = { ...env, PORT: '8797', DATABASE_URL: env.DATABASE_URL, STATE_KEK: randomBytes(32).toString('hex'), FACTORY_URL: 'http://127.0.0.1:8791', VERIFIER_URL: 'http://127.0.0.1:8790', VERIFIER_HMAC_SECRET: randomBytes(32).toString('hex'), QHANDS_AGENT_TOKEN: '1716' };
  for (const r of ['owner', 'sponsor', 'agent', 'anchor', 'demoWorker1'] as const) { const n = ROLE_CRED[r]; apiEnv[`QHANDS_CRED_KEY_${n}`] = accountKeyHex(IDENTITY, n); apiEnv[`QHANDS_CRED_ADDR_${n}`] = (await addressForCredNumber(IDENTITY, n)).address; }
  delete apiEnv.QHANDS_IDENTITY_SECRETS_FILE;
  const api = spawn(process.execPath, ['--import', 'tsx', resolve(REPO_ROOT, 'apps/mcp/src/hosted.ts')], { env: apiEnv, cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let alog = ''; api.stdout!.on('data', d => { alog += d; }); api.stderr!.on('data', d => { alog += d; });
  try {
    for (let i = 0; i < 90 && !/listening/.test(alog) && api.exitCode === null; i++) await new Promise(r => setTimeout(r, 500));
    if (!/listening/.test(alog)) throw new Error('hosted API did not start: ' + alog.replace(/[0-9a-f]{64}/g, '<hex>').slice(-400));
    const h = await (await fetch('http://127.0.0.1:8797/health')).json(); console.log('api /health', JSON.stringify(h));
    const ds = await (await fetch('http://127.0.0.1:8797/demo/status')).json() as any; console.log('api /demo/status limit', JSON.stringify(ds.limit), 'enabled', ds.enabled ?? ds.disabledReason ?? '');
    const m = await fetch('http://127.0.0.1:8797/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } } }) });
    console.log('mcp initialize', m.status);
    await new Promise(r => setTimeout(r, 17000));
    const rows = (await db.query("SELECT name FROM qh_state WHERE ns = 'api' ORDER BY name")).rows.map((r: any) => r.name); console.log('state files in Postgres:', rows.join(','));
  } finally { api.kill(); }
  console.log('seed in factory env:', Object.keys(env).filter(k => /^(seed|mnemonic)$|SEED_PHRASE/i.test(k)).length === 0 ? 'none' : 'PRESENT');
} catch (e) { console.error('SMOKE FAILED:', safeErr(e)); process.exitCode = 1; }
finally { child?.kill(); await sock?.stop(); rmSync(tmp, { recursive: true, force: true }); }
