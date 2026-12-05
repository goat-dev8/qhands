/**
 * Render side of the verifier split. Verifier B itself lives on Vercel (scripts/deploy-verifier-b-vercel.ts, which also gives qhands-api its
 * VERIFIER_B_URL and VERIFIER_B_HMAC_SECRET). This script moves the two Render services that need the new code:
 *
 *   pnpm tsx scripts/rollout-verifier-split.ts branch <name>   # point qhands-verifier and qhands-api at a branch
 *   pnpm tsx scripts/rollout-verifier-split.ts deploy          # deploy qhands-verifier, then qhands-api, waiting for each
 *   pnpm tsx scripts/rollout-verifier-split.ts strip-a         # verifier A: VERIFIER_ROLE=a and remove QHANDS_CRED_KEY_9 (A no longer holds key B); redeploys A
 * Secrets are never printed. Do not run deploy or strip-a between 20:30Z and 21:40Z on 5 Dec 2026 (a no-show refund is due).
 */
import { readGoweEnv, registerSecret, safeErr } from '@qhands/chain';

const key = readGoweEnv('render_api_key'); if (!key) throw new Error('render_api_key missing in the gowe env file');
registerSecret(key);
async function render<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const r = await fetch('https://api.render.com/v1' + path, { method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any; try { j = t ? JSON.parse(t) : {}; } catch { j = { raw: t.slice(0, 200) }; }
  return { status: r.status, json: j };
}
const need = async (name: string) => { const s = (await render('GET', `/services?name=${name}&limit=5`)).json.map((x: any) => x.service).find((x: any) => x.name === name); if (!s) throw new Error(name + ' not found'); return s; };
async function deploy(name: string) {
  const s = await need(name); const d = await render('POST', `/services/${s.id}/deploys`, { clearCache: 'do_not_clear' }); if (d.status >= 300) throw new Error(`deploy ${name}: ${d.status}`);
  for (let i = 0; i < 90; i++) {
    await new Promise(r => setTimeout(r, 10_000)); const g = (await render('GET', `/services/${s.id}/deploys/${d.json.id}`)).json;
    if (g.status === 'live') { console.log(name, 'deploy live', d.json.id, g.commit?.id?.slice(0, 7)); return; }
    if (/failed|canceled/.test(g.status)) throw new Error(`${name} deploy ${g.status}`);
  }
  throw new Error(name + ' deploy timed out');
}
try {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'branch') { for (const n of ['qhands-verifier', 'qhands-api']) { const s = await need(n); const r = await render('PATCH', `/services/${s.id}`, { branch: arg }); console.log(n, 'branch ->', arg, r.status); } }
  else if (cmd === 'deploy') { for (const n of ['qhands-verifier', 'qhands-api']) await deploy(n); }
  else if (cmd === 'strip-a') {
    const a = await need('qhands-verifier');
    const r = await render('PUT', `/services/${a.id}/env-vars/VERIFIER_ROLE`, { value: 'a' }); if (r.status >= 300) throw new Error('set VERIFIER_ROLE failed ' + r.status);
    const d = await render('DELETE', `/services/${a.id}/env-vars/QHANDS_CRED_KEY_9`); console.log('verifier A: VERIFIER_ROLE=a set; QHANDS_CRED_KEY_9 removed:', d.status);
    await deploy('qhands-verifier');
  } else { console.error('usage: branch <name> | deploy | strip-a'); process.exit(2); }
} catch (e) { console.error(safeErr(e)); process.exit(1); }
