/**
 * Uploads the built web app (apps/web/dist, run `pnpm -r build` first) to the Vercel project `qhands` as a production deployment.
 * Files go through /v2/files by sha1, then /v13/deployments. vercel.json (the /api rewrite to the API service and the SPA fallback) is added here.
 * The token is read in memory from the gowe env file (VERCEL_TOKEN) and never printed.
 *   pnpm tsx scripts/deploy-vercel.ts
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { readGoweEnv, registerSecret, REPO_ROOT } from '@qhands/chain';

const TEAM = process.env.VERCEL_TEAM_ID ?? 'team_B9vYR6Em4sxuzRp2jkFCzwVF', PROJECT = 'qhands';
const API = process.env.QHANDS_API_ORIGIN ?? 'https://qhands-api.onrender.com';
const token = readGoweEnv('VERCEL_TOKEN'); if (!token) throw new Error('VERCEL_TOKEN missing'); registerSecret(token);
const dist = resolve(REPO_ROOT, 'apps/web/dist');
const files: { file: string; data: Buffer }[] = [];
(function walk(d: string) { for (const e of readdirSync(d)) { const p = resolve(d, e); statSync(p).isDirectory() ? walk(p) : files.push({ file: relative(dist, p).replace(/\\/g, '/'), data: readFileSync(p) }); } })(dist);
files.push({ file: 'vercel.json', data: Buffer.from(JSON.stringify({ rewrites: [{ source: '/api/:path*', destination: `${API}/:path*` }, { source: '/((?!assets/|icon.svg|manifest.webmanifest|sw.js).*)', destination: '/index.html' }] })) });
const h = { authorization: 'Bearer ' + token };
for (const f of files) {
  const sha = createHash('sha1').update(f.data).digest('hex');
  const r = await fetch(`https://api.vercel.com/v2/files?teamId=${TEAM}`, { method: 'POST', headers: { ...h, 'content-type': 'application/octet-stream', 'x-vercel-digest': sha, 'content-length': String(f.data.length) }, body: f.data });
  if (!r.ok) throw new Error(`upload ${f.file}: ${r.status}`);
  (f as any).sha = sha;
}
const r = await fetch(`https://api.vercel.com/v13/deployments?teamId=${TEAM}&skipAutoDetectionConfirmation=1`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ name: PROJECT, project: PROJECT, target: 'production', files: files.map(f => ({ file: f.file, sha: (f as any).sha, size: f.data.length })), projectSettings: { framework: null, buildCommand: null, outputDirectory: null, installCommand: null } }) });
const j: any = await r.json(); if (!r.ok) throw new Error(`deployment: ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
console.log('deployment', j.id, j.readyState, files.length, 'files');
for (let i = 0; i < 60; i++) { const s: any = await (await fetch(`https://api.vercel.com/v13/deployments/${j.id}?teamId=${TEAM}`, { headers: h })).json(); if (s.readyState === 'READY' || s.readyState === 'ERROR') { console.log('state', s.readyState, (s.alias ?? []).join(' ')); break; } await new Promise(r => setTimeout(r, 3000)); }
