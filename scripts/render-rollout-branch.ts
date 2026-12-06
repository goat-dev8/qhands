/**
 * Points the team's own Render services at a git branch and deploys them, one at a time, waiting until each one is live.
 * Secrets: the Render API key is read in memory from the gowe env file and never printed. Only qhands-* services of this workspace are touched.
 *
 *   pnpm tsx scripts/render-rollout-branch.ts <branch> <service> [<service> ...]     e.g.  feat/custody-v3 qhands-factory qhands-verifier qhands-api
 *   pnpm tsx scripts/render-rollout-branch.ts info                                   prints service, branch, last deploy (no secrets)
 */
import { readGoweEnv, registerSecret, safeErr } from '@qhands/chain';

const key = readGoweEnv('render_api_key'); if (!key) throw new Error('render_api_key missing in the gowe env file'); registerSecret(key);
const ALLOWED = new Set(['qhands-factory', 'qhands-verifier', 'qhands-api']);
async function render<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const r = await fetch('https://api.render.com/v1' + path, { method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any; try { j = t ? JSON.parse(t) : {}; } catch { j = { raw: t.slice(0, 200) }; }
  return { status: r.status, json: j };
}
const find = async (name: string) => (await render('GET', `/services?name=${name}&limit=5`)).json.map((x: any) => x.service).find((s: any) => s.name === name);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

try {
  const [a, ...rest] = process.argv.slice(2);
  if (a === 'info') {
    for (const n of ALLOWED) { const s = await find(n); if (!s) { console.log(n, 'not found'); continue; } const d = (await render('GET', `/services/${s.id}/deploys?limit=1`)).json[0]?.deploy; console.log(JSON.stringify({ service: n, id: s.id, branch: s.branch, url: s.serviceDetails?.url, lastDeploy: d ? { id: d.id, status: d.status, commit: d.commit?.id?.slice(0, 8), at: d.finishedAt ?? d.createdAt } : null })); }
    process.exit(0);
  }
  const branch = a; if (!branch || !rest.length) throw new Error('usage: <branch> <service>...');
  for (const n of rest) {
    if (!ALLOWED.has(n)) throw new Error(`refusing to touch ${n}`);
    const s = await find(n); if (!s) throw new Error(n + ' not found');
    if (s.branch !== branch) { const p = await render('PATCH', `/services/${s.id}`, { branch }); if (p.status >= 300) throw new Error(`${n}: set branch failed ${p.status}`); console.log(n, 'branch', s.branch, '->', branch); }
    const d = await render('POST', `/services/${s.id}/deploys`, { clearCache: 'do_not_clear' }); if (d.status >= 300) throw new Error(`${n}: deploy failed ${d.status} ${JSON.stringify(d.json).slice(0, 160)}`);
    const id = d.json.id; console.log(n, 'deploy', id);
    let st = '';
    for (let i = 0; i < 120; i++) {
      await sleep(10_000);
      st = (await render('GET', `/services/${s.id}/deploys/${id}`)).json.status;
      if (['live', 'build_failed', 'update_failed', 'canceled', 'pre_deploy_failed'].includes(st)) break;
    }
    console.log(n, 'deploy status', st);
    if (st !== 'live') throw new Error(`${n} did not go live (${st})`);
    const url = s.serviceDetails?.url; if (url) { try { const h = await fetch(url.replace(/\/$/, '') + '/health', { signal: AbortSignal.timeout(90_000) }); console.log(n, 'health', h.status); } catch (e) { console.log(n, 'health check failed', safeErr(e).slice(0, 100)); } }
  }
} catch (e) { console.error(safeErr(e)); process.exit(1); }
