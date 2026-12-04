import { defineConfig } from '@playwright/test';

/** Smoke test runs the app in MOCK API mode (VITE_MOCK=1): every number it shows is tagged RECORDED. Uses the installed Chrome, no browser download. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { baseURL: 'http://127.0.0.1:5199', channel: 'chrome', headless: true },
  webServer: { command: 'pnpm exec vite --port 5199 --strictPort', url: 'http://127.0.0.1:5199', reuseExistingServer: true, env: { VITE_MOCK: '1' }, timeout: 60_000 },
});
