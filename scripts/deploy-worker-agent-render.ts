/**
 * Creates (or updates) the hosted TEAM worker-agent (token 1722) on Render's FREE plan.
 * It receives ONLY its attestation keys (Render secret env WORKER_KEYS_JSON, read in memory from a 600-perm file outside the repo)
 * and public settings. No seed, no account key: payments are settled and sponsored by the QHands facilitator inside qhands-api.
 *   pnpm tsx scripts/deploy-worker-agent-render.ts <keys-file>            create if missing, set env, deploy
 */
import { readFileSync } from 'node:fs';
import { readGoweEnv, registerSecret, roleAddress, safeErr } from '@qhands/chain';

const keyFile = process.argv[2]; if (!keyFile) { console.error('usage: deploy-worker-agent-render.ts <keys-file>'); process.exit(2); }
const key = readGoweEnv('render_api_key'); if (!key) throw new Error('render_api_key missing in the gowe env file');
registerSecret(key);
async function render(method: string, path: string, body?: unknown) {
  const r = await fetch('https://api.render.com/v1' + path, { method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any; try { j = t ? JSON.parse(t) : {}; } catch { j = { raw: t.slice(0, 200) }; }
  return { status: r.status, json: j };
}
try {
  const keysJson = readFileSync(keyFile, 'utf8'); const k = JSON.parse(keysJson); registerSecret(k.ed.sk); registerSecret(k.pq.sk);
  const env: Record<string, string> = {
    QHANDS_HOSTED: '1', NODE_VERSION: '22', WORKER_TOKEN: '1722', WORKER_PAY_TO: await roleAddress('workerAgentPay'), WORKER_PRICE_MICRO: '100000',
    WORKER_FACILITATOR_URL: 'https://qhands-api.onrender.com/x402/facilitator', WORKER_KEYS_JSON: keysJson,
  };
  const owners = await render('GET', '/owners?limit=1'); const ownerId = owners.json[0]?.owner?.id;
  const name = 'qhands-worker-agent';
  let svc = (await render('GET', `/services?name=${name}&limit=5`)).json.map((x: any) => x.service).find((s: any) => s.name === name);
  if (!svc) {
    const r = await render('POST', '/services', { type: 'web_service', name, ownerId, repo: 'https://github.com/goat-dev8/qhands', branch: 'main', autoDeploy: 'no', envVars: Object.entries(env).map(([k, value]) => ({ key: k, value })),
      serviceDetails: { runtime: 'node', plan: 'free', region: 'oregon', healthCheckPath: '/health', envSpecificDetails: { buildCommand: 'npx --yes pnpm@10.34.5 install --frozen-lockfile', startCommand: 'node_modules/.bin/tsx apps/worker-agent/src/hosted.ts' } } });
    if (r.status >= 300) throw new Error(`create failed: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    svc = r.json.service; console.log('created', svc.id, svc.serviceDetails?.url, 'plan', svc.serviceDetails?.plan);
  } else {
    const r = await render('PUT', `/services/${svc.id}/env-vars`, Object.entries(env).map(([k, value]) => ({ key: k, value })));
    if (r.status >= 300) throw new Error('env update failed ' + r.status);
    const d = await render('POST', `/services/${svc.id}/deploys`, { clearCache: 'do_not_clear' });
    console.log('exists', svc.id, svc.serviceDetails?.url, 'deploy', d.status, d.json.id ?? '');
  }
} catch (e) { console.error(safeErr(e)); process.exit(1); }
