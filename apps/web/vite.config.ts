import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const API = process.env.HANDS_API_URL ?? 'http://127.0.0.1:8787';
const proxy = { '/api': { target: API, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/api/, '') } };
// vitest 2 bundles vite 5 types; the `test` block is read by vitest at runtime, so it is added outside the typed object.
const test = { environment: 'jsdom', globals: true, setupFiles: ['./test/setup.ts'], include: ['test/**/*.test.{ts,tsx}'], css: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', port: 5173, proxy },
  preview: { port: 5173, proxy },
  build: { chunkSizeWarningLimit: 6000 },
  ...({ test } as object),
});
