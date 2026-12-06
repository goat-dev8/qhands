import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/*.chain.test.ts', 'apps/web/**'],
    testTimeout: 30000,
    // the suites below were written for custody v2 and keep running as v2; custody v3 has its own tests (cfg.custodyV3: true)
    env: { QHANDS_CUSTODY_V3: '0' },
  },
});
