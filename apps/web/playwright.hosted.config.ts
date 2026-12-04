import { defineConfig } from '@playwright/test';

/** Smoke test against the HOSTED site (testnet, free tier, may cold-start). Run: pnpm exec playwright test -c playwright.hosted.config.ts   (HOSTED_URL overrides the base). The /try test runs one real hosted demo loop. */
export default defineConfig({
  testDir: 'e2e', testMatch: /hosted\.spec\.ts/, timeout: 600_000, retries: 1, workers: 1,
  use: { baseURL: process.env.HOSTED_URL ?? 'https://qhands.vercel.app', channel: 'chrome', headless: true },
});
