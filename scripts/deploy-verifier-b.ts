/**
 * Verifier B on Render's FREE plan: a separate service that holds escrow key B (credential 9) only, with its OWN HMAC secret and no database.
 * Secrets are read in memory and sent straight to Render's API. Nothing is printed, written or committed. The seed is NEVER uploaded:
 * the one key B receives is the derived signing key of credential 9 (Render secret env QHANDS_CRED_KEY_9).
 *
 *   pnpm tsx scripts/deploy-verifier-b.ts create [--branch main]   # create qhands-verifier-b (free) if missing; prints id and url
 *   pnpm tsx scripts/deploy-verifier-b.ts wire-api                 # give qhands-api VERIFIER_B_URL and VERIFIER_B_HMAC_SECRET (B's secret, read back from B)
 *   pnpm tsx scripts/deploy-verifier-b.ts strip-a                  # verifier A: VERIFIER_ROLE=a and remove QHANDS_CRED_KEY_9 (A no longer holds key B)
 *   pnpm tsx scripts/deploy-verifier-b.ts branch <name>            # point qhands-verifier-b, qhands-verifier and qhands-api at a branch
 *   pnpm tsx scripts/deploy-verifier-b.ts deploy                   # trigger a deploy of B, A and the API (in that order, waits for each)
 */
import { randomBytes } from 'node:crypto';
import { readGoweEnv, accountKeyHex, registerSecret, safeErr, IDENTITY } from '@qhands/chain';

const REPO = 'https://github.com/goat-dev8/qhands', REGION = 'oregon', PNPM = 'npx --yes pnpm@10.34.5';
const key = readGoweEnv('render_api_key'); if (!key) throw new Error('render_api_key missing in the gowe env file');
registerSecret(key);
async function render<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const r = await fetch('https://api.render.com/v1' + path, { method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any; try { j = t ? JSON.parse(t) : {}; } catch { j = { raw: t.slice(0, 200) }; }
  return { status: r.status, json: j };
}
const find = async (name: string) => (await render('GET', `/services?name=${name}&limit=5`)).json.map((x: any) => x.service).find((s: any) => s.name === name);
const getEnv = async (id: string, k: string): Promise<string | undefined> => { const r = await render('GET', `/services/${id}/env-vars?limit=100`); const v = r.json.map((e: any) => e.envVar).find((e: any) => e.key === k)?.value; if (v) registerSecret(v); return v; };
const setEnv = async (id: string, k: string, value: string) => { const r = await render('PUT', `/services/${id}/env-vars/${k}`, { value }); if (r.status >= 300) throw new Error(`set ${k} failed: ${r.status}`); };
const need = async (n: string) => { const s = await find(n); if (!s) throw new Error(n + ' not found'); return s; };
async function deploy(name: string) {
  const s = await need(name); const d = await render('POST', `/services/${s.id}/deploys`, { clearCache: 'do_not_clear' }); if (d.status >= 300) throw new Error(`deploy ${name}: ${d.status}`);
  for (let i = 0; i < 90; i++) { await new Promise(r => setTimeout(r, 10_000)); const st = (await render('GET', `/services/${s.id}/deploys/${d.json.id}`)).json.status; if (st === 'live') { console.log(name, 'deploy live', d.json.id, (await render('GET', `/services/${s.id}/deploys/${d.json.id}`)).json.commit?.id?.slice(0, 7)); return; } if (/failed|canceled/.test(st)) throw new Error(`${name} deploy ${st}`); }
  throw new Error(name + ' deploy timed out');
}

try {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'create') {
    const branch = process.argv.includes('--branch') ? process.argv[process.argv.indexOf('--branch') + 1] : 'main';
    const have = await find('qhands-verifier-b'); if (have) { console.log('exists', have.id, have.serviceDetails?.url); process.exit(0); }
    const owners = await render('GET', '/owners?limit=1'); const ownerId = owners.json[0]?.owner?.id; if (!ownerId) throw new Error('no Render workspace');
    const a = await need('qhands-verifier');
    const pol = (await getEnv(a.id, 'QHANDS_POLICY_INSTANCE')) ?? '';
    const hmac = randomBytes(32).toString('hex'); registerSecret(hmac);
    const keyB = accountKeyHex(IDENTITY, 9); registerSecret(keyB); // derived locally from the seed; the seed itself is not sent
    const envVars = { QHANDS_HOSTED: '1', NODE_VERSION: '22', HOST: '0.0.0.0', VERIFIER_B_HMAC_SECRET: hmac, QHANDS_CRED_KEY_9: keyB, ...(pol ? { QHANDS_POLICY_INSTANCE: pol } : {}) };
    const body = { type: 'web_service', name: 'qhands-verifier-b', ownerId, repo: REPO, branch, autoDeploy: 'no', envVars: Object.entries(envVars).map(([k, value]) => ({ key: k, value })),
      serviceDetails: { runtime: 'node', plan: 'free', region: REGION, healthCheckPath: '/health', envSpecificDetails: { buildCommand: `${PNPM} install --frozen-lockfile`, startCommand: 'node_modules/.bin/tsx apps/verifier-b/src/server.ts' } } };
    const r = await render('POST', '/services', body);
    if (r.status >= 300) throw new Error(`create failed: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    console.log('created', r.json.service?.id, r.json.service?.serviceDetails?.url, 'plan', r.json.service?.serviceDetails?.plan);
  } else if (cmd === 'wire-api') {
    const b = await need('qhands-verifier-b'), api = await need('qhands-api');
    const hmac = await getEnv(b.id, 'VERIFIER_B_HMAC_SECRET'); if (!hmac) throw new Error('verifier B has no HMAC secret');
    await setEnv(api.id, 'VERIFIER_B_URL', b.serviceDetails.url); await setEnv(api.id, 'VERIFIER_B_HMAC_SECRET', hmac);
    console.log('qhands-api now has VERIFIER_B_URL and VERIFIER_B_HMAC_SECRET (value not shown)');
  } else if (cmd === 'strip-a') {
    const a = await need('qhands-verifier');
    await setEnv(a.id, 'VERIFIER_ROLE', 'a');
    const d = await render('DELETE', `/services/${a.id}/env-vars/QHANDS_CRED_KEY_9`); console.log('verifier A: VERIFIER_ROLE=a set; QHANDS_CRED_KEY_9 removed:', d.status);
  } else if (cmd === 'branch') {
    for (const n of ['qhands-verifier-b', 'qhands-verifier', 'qhands-api']) { const s = await need(n); const r = await render('PATCH', `/services/${s.id}`, { branch: arg }); console.log(n, 'branch ->', arg, r.status); }
  } else if (cmd === 'deploy') {
    for (const n of ['qhands-verifier-b', 'qhands-verifier', 'qhands-api']) await deploy(n);
  } else { console.error('usage: create | wire-api | strip-a | branch <name> | deploy'); process.exit(2); }
} catch (e) { console.error(safeErr(e)); process.exit(1); }
