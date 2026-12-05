/**
 * Builds the Vercel project of verifier B into a directory (default: ../verifier-b-vercel next to the repo): one bundled ES module with all QHands code
 * (api/_b.mjs), four thin function files (api/health, api/provision, api/cosign/deploy, api/cosign/transfer), config/deployment.json, package.json (the
 * third-party dependencies, installed by Vercel) and vercel.json. No secret is read here.
 *   pnpm tsx scripts/build-verifier-b-vercel.ts [outDir]
 */
import { build, type Plugin } from 'esbuild';
import { mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { REPO_ROOT } from '@qhands/chain';

export async function buildVerifierBVercel(out = resolve(REPO_ROOT, '../verifier-b-vercel')) {
  rmSync(out, { recursive: true, force: true }); mkdirSync(resolve(out, 'api/cosign'), { recursive: true }); mkdirSync(resolve(out, 'config'), { recursive: true });
  const used = new Set<string>();
  const externalize: Plugin = { name: 'externalize', setup(b) {
    b.onResolve({ filter: /^[^./]/ }, a => {
      if (a.path.startsWith('@qhands/') || a.path.startsWith('node:') || a.path.startsWith('/') || /^[A-Za-z]:/.test(a.path)) return null;
      const name = a.path.startsWith('@') ? a.path.split('/').slice(0, 2).join('/') : a.path.split('/')[0]!;
      if (!['fs', 'path', 'crypto', 'http', 'https', 'http2', 'net', 'tls', 'stream', 'zlib', 'os', 'url', 'util', 'events', 'buffer', 'assert', 'child_process', 'dns', 'async_hooks', 'module', 'readline', 'perf_hooks', 'worker_threads', 'string_decoder', 'querystring', 'constants', 'tty', 'v8', 'vm', 'dgram', 'cluster'].includes(name)) used.add(name);
      return { path: a.path, external: true };
    });
  } };
  await build({
    entryPoints: [resolve(REPO_ROOT, 'apps/verifier-b/src/vercel.ts')], outfile: resolve(out, 'api/_b.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node20', logLevel: 'warning',
    alias: { '@qhands/verifier': resolve(REPO_ROOT, 'apps/verifier/src/lite.ts') }, plugins: [externalize],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  const declared: Record<string, string> = {};
  for (const p of ['packages/chain', 'packages/receipt', 'apps/verifier', 'apps/verifier-b']) Object.assign(declared, JSON.parse(readFileSync(resolve(REPO_ROOT, p, 'package.json'), 'utf8')).dependencies ?? {});
  const deps: Record<string, string> = {};
  for (const n of [...used].sort()) { const v = declared[n]; if (!v) throw new Error('no declared version for external ' + n); if (!v.startsWith('workspace:')) deps[n] = v; }
  writeFileSync(resolve(out, 'package.json'), JSON.stringify({ name: 'qhands-verifier-b', private: true, type: 'module', engines: { node: '22.x' }, dependencies: deps }, null, 1));
  writeFileSync(resolve(out, 'vercel.json'), JSON.stringify({ functions: { 'api/**/*.mjs': { includeFiles: 'config/**', maxDuration: 60 } } }, null, 1));
  copyFileSync(resolve(REPO_ROOT, 'config/deployment.json'), resolve(out, 'config/deployment.json'));
  for (const [f, up] of [['health', ''], ['provision', ''], ['cosign/deploy', '../'], ['cosign/transfer', '../']] as const) {
    const p = resolve(out, 'api', f + '.mjs'); mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, `import { handler } from '${up || './'}_b.mjs';\nexport default handler;\n`);
  }
  return { out, deps };
}
if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/build-verifier-b-vercel.ts')) { const r = await buildVerifierBVercel(process.argv[2]); console.log(r.out, Object.keys(r.deps).join(', ')); }
