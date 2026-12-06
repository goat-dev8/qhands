// Bundles the verification CLI into packages/verify/dist/cli.js. Workspace packages (@qhands/*) are inlined; every other package stays an
// ordinary npm dependency (the Concordium SDK needs its own wasm and gRPC modules, they cannot be bundled).
import { build } from 'esbuild';
import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
mkdirSync('packages/verify/dist', { recursive: true });
const externals = new Set();
const keepExternal = { name: 'keep-npm-external', setup(b) {
  b.onResolve({ filter: /^[^./]/ }, a => {
    if (a.path.startsWith('@qhands/') || a.path.startsWith('node:')) return;
    const name = a.path.startsWith('@') ? a.path.split('/').slice(0, 2).join('/') : a.path.split('/')[0];
    if (/^(fs|path|os|crypto|http|https|net|tls|url|stream|zlib|util|events|buffer|child_process|worker_threads|assert|dns|readline|module|perf_hooks|http2|timers|string_decoder|querystring|tty|v8|vm|async_hooks|process|constants|diagnostics_channel|fs\/promises|stream\/promises|timers\/promises|util\/types|stream\/web)$/.test(a.path)) return { path: a.path, external: true };
    externals.add(name); return { path: a.path, external: true };
  });
} };
await build({
  entryPoints: ['packages/verify/src/cli.ts'], outfile: 'packages/verify/dist/cli.js', bundle: true, platform: 'node', format: 'esm', target: 'node20', legalComments: 'none', logLevel: 'info', plugins: [keepExternal],
  banner: { js: '#!/usr/bin/env node\nimport { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url); import { fileURLToPath as __fu } from "node:url"; import { dirname as __dn } from "node:path"; const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);' },
});
chmodSync('packages/verify/dist/cli.js', 0o755);
const declared = JSON.parse(readFileSync('packages/verify/package.json', 'utf8')).dependencies ?? {};
const missing = [...externals].filter(n => !(n in declared));
console.log('npm packages the bundle imports:', [...externals].sort().join(', '));
if (missing.length) { console.error('NOT declared in packages/verify/package.json dependencies:', missing.join(', ')); process.exit(1); }
