/**
 * Verifier B on Vercel (free Hobby plan), its own project `qhands-verifier-b` under gowe's account: a different provider from verifier A (Render).
 * Secrets are read in memory and sent straight to the providers' APIs: nothing is printed, written or committed. The seed is NEVER uploaded; verifier B
 * receives only the derived signing key of credential 9. Both go in as encrypted environment variables of the PRODUCTION environment only.
 *
 *   pnpm tsx scripts/deploy-verifier-b-vercel.ts up     # project + env + deploy; also gives qhands-api (Render) VERIFIER_B_URL and VERIFIER_B_HMAC_SECRET
 *   pnpm tsx scripts/deploy-verifier-b-vercel.ts info   # prints the project id, deployment and URL (no secrets)
 * The HMAC secret is generated fresh on every `up` (so the two sides always match) and is never shown.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { readGoweEnv, accountKeyHex, registerSecret, safeErr, IDENTITY } from '@qhands/chain';
import { buildVerifierBVercel } from './build-verifier-b-vercel.js';

const TEAM = process.env.VERCEL_TEAM_ID ?? 'team_B9vYR6Em4sxuzRp2jkFCzwVF', NAME = 'qhands-verifier-b';
const vt = readGoweEnv('VERCEL_TOKEN'); if (!vt) throw new Error('VERCEL_TOKEN missing'); registerSecret(vt);
const rt = readGoweEnv('render_api_key'); if (rt) registerSecret(rt);
async function vercel(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`https://api.vercel.com${path}${sep}teamId=${TEAM}`, { method, headers: { authorization: 'Bearer ' + vt, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any; try { j = t ? JSON.parse(t) : {}; } catch { j = { raw: t.slice(0, 200) }; }
  return { status: r.status, json: j };
}
async function render(method: string, path: string, body?: unknown) {
  const r = await fetch('https://api.render.com/v1' + path, { method, headers: { authorization: 'Bearer ' + rt, 'content-type': 'application/json', accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); return { status: r.status, json: t ? JSON.parse(t) : {} };
}

try {
  const cmd = process.argv[2];
  let proj = (await vercel('GET', `/v9/projects/${NAME}`)).json;
  if (cmd === 'info') { console.log(JSON.stringify({ id: proj.id, name: proj.name, alias: (proj.targets?.production?.alias ?? []), latest: proj.latestDeployments?.[0]?.url })); process.exit(0); }
  if (cmd !== 'up') { console.error('usage: up | info'); process.exit(2); }

  if (!proj.id) {
    const c = await vercel('POST', '/v11/projects', { name: NAME, framework: null }); if (c.status >= 300) throw new Error(`create project: ${c.status} ${JSON.stringify(c.json).slice(0, 300)}`); proj = c.json;
  }
  // a public API that authenticates every request itself (HMAC): Vercel's login wall in front of it would only block the API server
  const p = await vercel('PATCH', `/v9/projects/${proj.id}`, { ssoProtection: null, nodeVersion: '22.x', framework: null, buildCommand: null, outputDirectory: null }); if (p.status >= 300) throw new Error(`project settings: ${p.status} ${JSON.stringify(p.json).slice(0, 200)}`);

  // environment (production only, encrypted)
  const policyInstance = (await (async () => { if (!rt) return ''; const s = (await render('GET', '/services?name=qhands-verifier&limit=5')).json.map((x: any) => x.service).find((x: any) => x.name === 'qhands-verifier'); const ev = (await render('GET', `/services/${s.id}/env-vars?limit=100`)).json.map((e: any) => e.envVar); return ev.find((e: any) => e.key === 'QHANDS_POLICY_INSTANCE')?.value ?? ''; })());
  const hmac = randomBytes(32).toString('hex'); registerSecret(hmac);
  const keyB = accountKeyHex(IDENTITY, 9); registerSecret(keyB);
  const env: Record<string, string> = { QHANDS_HOSTED: '1', QHANDS_DEPLOYMENT: '/var/task/config/deployment.json', VERIFIER_B_HMAC_SECRET: hmac, QHANDS_CRED_KEY_9: keyB, ...(policyInstance ? { QHANDS_POLICY_INSTANCE: policyInstance } : {}) };
  const have = (await vercel('GET', `/v9/projects/${proj.id}/env`)).json.envs ?? [];
  for (const [key, value] of Object.entries(env)) {
    const old = have.find((e: any) => e.key === key); if (old) await vercel('DELETE', `/v9/projects/${proj.id}/env/${old.id}`);
    const r = await vercel('POST', `/v10/projects/${proj.id}/env`, { key, value, type: 'encrypted', target: ['production'] }); if (r.status >= 300) throw new Error(`env ${key}: ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  }
  console.log('env set (production, encrypted):', Object.keys(env).join(', '), '(values not shown)');

  // build + upload + deploy
  const { out } = await buildVerifierBVercel();
  const files: { file: string; sha: string; size: number; data: Buffer }[] = [];
  (function walk(d: string) { for (const e of readdirSync(d)) { const f = resolve(d, e); if (statSync(f).isDirectory()) walk(f); else { const data = readFileSync(f); files.push({ file: relative(out, f).replace(/\\/g, '/'), sha: createHash('sha1').update(data).digest('hex'), size: data.length, data }); } } })(out);
  for (const f of files) { const r = await fetch(`https://api.vercel.com/v2/files?teamId=${TEAM}`, { method: 'POST', headers: { authorization: 'Bearer ' + vt, 'content-type': 'application/octet-stream', 'x-vercel-digest': f.sha, 'content-length': String(f.size) }, body: new Uint8Array(f.data) }); if (!r.ok) throw new Error(`upload ${f.file}: ${r.status}`); }
  const d = await vercel('POST', '/v13/deployments?skipAutoDetectionConfirmation=1', { name: NAME, project: NAME, target: 'production', files: files.map(f => ({ file: f.file, sha: f.sha, size: f.size })), projectSettings: { framework: null, installCommand: 'npm install --no-audit --no-fund', buildCommand: null, outputDirectory: null, nodeVersion: '22.x' } });
  if (d.status >= 300) throw new Error(`deployment: ${d.status} ${JSON.stringify(d.json).slice(0, 300)}`);
  let s: any = d.json;
  for (let i = 0; i < 90 && s.readyState !== 'READY' && s.readyState !== 'ERROR' && s.readyState !== 'CANCELED'; i++) { await new Promise(r => setTimeout(r, 5000)); s = (await vercel('GET', `/v13/deployments/${d.json.id}`)).json; }
  console.log('deployment', d.json.id, s.readyState, s.url);
  if (s.readyState !== 'READY') throw new Error('deployment did not become READY: ' + (s.errorMessage ?? s.readyState));
  const prod = `https://${NAME}.vercel.app`;
  console.log('production url', prod, 'aliases', (s.alias ?? []).join(', '));

  // B must be up and must reach the node before anything points at it
  let hj: any = null;
  for (let i = 0; i < 6 && !hj?.chain; i++) { try { hj = await (await fetch(prod + '/api/health?probe=chain', { signal: AbortSignal.timeout(60_000) })).json(); } catch { /* retry */ } if (!hj?.chain) await new Promise(r => setTimeout(r, 5000)); }
  console.log('health', JSON.stringify({ service: hj?.service, escrowSigner: hj?.escrowSigner, database: hj?.database, chain: hj?.chain }));
  if (!hj?.chain?.reachable) throw new Error('verifier B does not reach the Concordium node from Vercel; not wiring the API');

  // the API (Render) learns where B is and the shared secret of B (not A's)
  if (rt) {
    const api = (await render('GET', '/services?name=qhands-api&limit=5')).json.map((x: any) => x.service).find((x: any) => x.name === 'qhands-api');
    for (const [k, v] of [['VERIFIER_B_URL', prod + '/api'], ['VERIFIER_B_HMAC_SECRET', hmac]]) { const r = await render('PUT', `/services/${api.id}/env-vars/${k}`, { value: v }); if (r.status >= 300) throw new Error(`render env ${k}: ${r.status}`); }
    console.log('qhands-api env VERIFIER_B_URL and VERIFIER_B_HMAC_SECRET set (Render may restart the API)');
  }
} catch (e) { console.error(safeErr(e)); process.exit(1); }
