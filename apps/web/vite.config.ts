import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

import { execSync } from 'node:child_process';

/** Build stamp shown in the footer: the commit this bundle was built from and when. */
const sha = (() => { if (process.env.QH_BUILD_SHA) return process.env.QH_BUILD_SHA; try { return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return 'unknown'; } })();
const BUILD = { sha, at: new Date().toISOString() };
const API = process.env.HANDS_API_URL ?? 'http://127.0.0.1:8787';
const proxy = { '/api': { target: API, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/api/, '') } };
// vitest 2 bundles vite 5 types; the `test` block is read by vitest at runtime, so it is added outside the typed object.
const test = { environment: 'jsdom', globals: true, setupFiles: ['./test/setup.ts'], include: ['test/**/*.test.{ts,tsx}'], css: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __QH_BUILD__: JSON.stringify(BUILD) },
  server: { host: '127.0.0.1', port: 5173, proxy },
  preview: { port: 5173, proxy },
  build: { chunkSizeWarningLimit: 6000 },
  ...({ test } as object),
});
