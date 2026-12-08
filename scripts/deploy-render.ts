/**
 * Creates the three QHands services on Render's FREE plan (factory, verifier, api) from the private repo, wires them to the free Postgres,
 * and hands each one ONLY what it needs. Secrets are read in memory from the gowe env file / the seed and sent straight to Render's API:
 * nothing is printed, written to disk or committed. The seed itself is never uploaded.
 *
 *   qhands-factory  : identity-level secrets (secret file identity.json, credential numbers 20..180), HMAC secret shared with the API, Postgres
 *   qhands-verifier : role keys policyVerifier (3), verifierKeyA (8), verifierKeyB (9), HMAC secret shared with the API, its own KEK, Postgres
 *   qhands-api      : role keys sponsor (1), agent (4), anchor (5), DEMO worker (6), registry agentWallet (10); the owner (0) as an ADDRESS only, never its key
 *                     (QHANDS_HOSTED_NO_OWNER_KEY=1 makes the service refuse to boot if the owner key or a seed variable is present); shared HMAC secrets, state KEK, Postgres
 *
 *   pnpm tsx scripts/deploy-render.ts            # create what is missing, print service ids and URLs
 *   pnpm tsx scripts/deploy-render.ts --deploy   # trigger a deploy of all three (autoDeploy is off)
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readGoweEnv, accountKeyHex, addressForCredNumber, seedIdentitySecrets, exportIdentitySecrets, registerSecret, safeErr, REPO_ROOT, IDENTITY } from '@qhands/chain';

const REPO = 'https://github.com/goat-dev8/qhands', BRANCH = 'main', REGION = 'oregon';
const PNPM = 'npx --yes pnpm@10.34.5';
const key = readGoweEnv('render_api_key'); if (!key) throw new Error('render_api_key missing in the gowe env file');
registerSecret(key);
async function render<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const r = await fetch('https://api.render.com/v1' + path, { method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any; try { j = t ? JSON.parse(t) : {}; } catch { j = { raw: t.slice(0, 200) }; }
  return { status: r.status, json: j };
}
const hex = (n = 32) => randomBytes(n).toString('hex');
const roleVars = async (creds: number[], withAddr: boolean) => {
  const o: Record<string, string> = {};
  for (const c of creds) { o[`QHANDS_CRED_KEY_${c}`] = accountKeyHex(IDENTITY, c); if (withAddr) o[`QHANDS_CRED_ADDR_${c}`] = (await addressForCredNumber(IDENTITY, c)).address; }
  return o;
};
const toVars = (o: Record<string, string>) => Object.entries(o).map(([k, value]) => ({ key: k, value }));

try {
  const owners = await render('GET', '/owners?limit=1'); const ownerId = owners.json[0]?.owner?.id; if (!ownerId) throw new Error('no Render workspace');
  const find = async (name: string) => (await render('GET', `/services?name=${name}&limit=5`)).json.map((x: any) => x.service).find((s: any) => s.name === name);
  const doDeploy = process.argv.includes('--deploy');

  if (doDeploy) {
    for (const n of ['qhands-factory', 'qhands-verifier', 'qhands-api']) { const s = await find(n); if (!s) continue; const d = await render('POST', `/services/${s.id}/deploys`, { clearCache: 'do_not_clear' }); console.log(n, 'deploy', d.status, d.json.id ?? ''); }
    process.exit(0);
  }

  // Postgres (free, one per workspace). Created beforehand; internal connection string only.
  const pgs = (await render('GET', '/postgres?name=qhands-db&limit=5')).json.map((x: any) => x.postgres).find((p: any) => p.name === 'qhands-db');
  if (!pgs) throw new Error('qhands-db does not exist yet');
  const ci = (await render('GET', `/postgres/${pgs.id}/connection-info`)).json; registerSecret(ci.internalConnectionString);
  console.log('postgres', pgs.id, pgs.status, 'plan', pgs.plan, 'expiresAt', pgs.expiresAt);

  const used: number[] = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/gowe/cred-index.json'), 'utf8')).used;
  const factoryHmac = hex(), verifierHmac = hex();
  const common = { QHANDS_HOSTED: '1', NODE_VERSION: '22', DATABASE_URL: ci.internalConnectionString };
  const spec = (name: string, start: string, envVars: Record<string, string>) => ({
    type: 'web_service', name, ownerId, repo: REPO, branch: BRANCH, autoDeploy: 'no', envVars: toVars(envVars),
    serviceDetails: { runtime: 'node', plan: 'free', region: REGION, healthCheckPath: '/health', envSpecificDetails: { buildCommand: `${PNPM} install --frozen-lockfile`, startCommand: start } },
  });
  const ensure = async (name: string, start: string, envVars: Record<string, string>) => {
    const have = await find(name); if (have) { console.log(name, 'exists', have.id); return have; }
    const r = await render('POST', '/services', spec(name, start, envVars));
    if (r.status >= 300) throw new Error(`create ${name} failed: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    console.log(name, 'created', r.json.service?.id, r.json.service?.serviceDetails?.url); return r.json.service;
  };

  const factory = await ensure('qhands-factory', 'node_modules/.bin/tsx apps/factory/src/server.ts', { ...common, FACTORY_HMAC_SECRET: factoryHmac, QHANDS_IDENTITY_SECRETS_FILE: '/etc/secrets/identity.json', FACTORY_USED_INDEXES: used.join(',') });
  const sf = await render('PUT', `/services/${factory.id}/secret-files/identity.json`, { content: JSON.stringify(exportIdentitySecrets(seedIdentitySecrets(), 20, 180)) });
  console.log('factory secret file', sf.status);

  const verifier = await ensure('qhands-verifier', 'node_modules/.bin/tsx apps/verifier/src/server.ts', {
    ...common, HOST: '0.0.0.0', VERIFIER_HMAC_SECRET: verifierHmac, VERIFIER_KEK: hex(), ...(await roleVars([3, 8, 9], false)), ...(await roleVars([3], true)),
  });
  const urlOf = (s: any) => s.serviceDetails?.url as string;
  const agentKeys = readFileSync(resolve(REPO_ROOT, 'data/gowe/agent-keys.private.json'), 'utf8'), attack = readFileSync(resolve(REPO_ROOT, 'data/gowe/attack-escrow.private.json'), 'utf8');
  const api = await ensure('qhands-api', 'node_modules/.bin/tsx apps/mcp/src/hosted.ts', {
    ...common, STATE_KEK: hex(), FACTORY_URL: urlOf(factory), FACTORY_HMAC_SECRET: factoryHmac, VERIFIER_URL: urlOf(verifier), VERIFIER_HMAC_SECRET: verifierHmac, QHANDS_AGENT_TOKEN: '1716',
    QHANDS_AGENT_KEYS_JSON: agentKeys, QHANDS_ATTACK_ESCROW_JSON: attack, ...(await roleVars([1, 4, 5, 6, 10], true)), QHANDS_CRED_ADDR_0: (await addressForCredNumber(IDENTITY, 0)).address, QHANDS_HOSTED_NO_OWNER_KEY: '1',
  });
  console.log(JSON.stringify({ factory: { id: factory.id, url: urlOf(factory) }, verifier: { id: verifier.id, url: urlOf(verifier) }, api: { id: api.id, url: urlOf(api) } }));
} catch (e) { console.error(safeErr(e)); process.exit(1); }
