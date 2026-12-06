// Build step after `vite build`: writes real HTML for the static routes into dist/ so a plain fetch sees the content (the app replaces it once it loads).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// the bundle lives inside the package so its imports (react, react-router-dom) resolve from this package's node_modules
const out = join(root, 'node_modules/.cache/qh-prerender'); mkdirSync(out, { recursive: true });
await build({ entryPoints: [join(root, 'src/prerender/entry.tsx')], outfile: join(out, 'entry.mjs'), bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', logLevel: 'error',
  external: ['react', 'react-dom', 'react-router-dom'], absWorkingDir: root, define: { 'import.meta.env': '{"DEV":false,"PROD":true}' } });
const { PAGES } = await import(pathToFileURL(join(out, 'entry.mjs')).href);
const shell = readFileSync(join(root, 'dist/index.html'), 'utf8');
const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
for (const [route, p] of Object.entries(PAGES)) {
  const html = renderToStaticMarkup(p.node);
  let page = shell.replace(/<div id="root">[\s\S]*?<\/div>\s*(?=<script|<\/body>)/, `<div id="root" data-prerendered="${route}">${html}</div>\n`);
  page = page.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(p.title)}</title>`).replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${esc(p.description)}"`);
  if (page === shell) throw new Error('prerender: the root element was not found in dist/index.html');
  const file = route === '/' ? join(root, 'dist/index.html') : join(root, 'dist', route.slice(1), 'index.html');
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, page);
  console.log('prerendered', route, `${(page.length / 1024).toFixed(1)} KB`);
}
rmSync(out, { recursive: true, force: true });
