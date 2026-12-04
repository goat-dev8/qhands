import { test, expect } from '@playwright/test';

const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('console', m => { if (m.type() === 'error' && !/tile\.openstreetmap|Failed to load resource/.test(m.text())) errors.push(m.text()); }); page.on('pageerror', e => errors.push(String(e))); });
test.afterEach(() => { expect(errors).toEqual([]); });

test('home: hero, live split (recorded in mock mode), three cards, CTAs', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Give any AI agent hands');
  await expect(page.getByText('Testnet · EUDemo').first()).toBeVisible();
  await expect(page.getByText("You see who's behind the agent. Your wage is locked before you leave.")).toBeVisible();
  await expect(page.getByLabel(/Live split/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Try it in 30 seconds (no wallet)' })).toBeVisible();
  for (const t of ["Who's behind this agent", "The wage waits behind the escrow keys", 'Proof that stays private']) await expect(page.getByRole('heading', { name: t })).toBeVisible();
});

test('/try: one click runs the eleven steps to done (mock API mode, recorded)', async ({ page }) => {
  await page.goto('/try');
  await expect(page.getByTestId('left-today')).toContainText('left today');
  await page.getByRole('button', { name: /Run the full loop/ }).click();
  await expect(page.getByText(/Done: wage paid/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel('Run steps').locator('li[data-status=done]')).toHaveCount(11);
  await expect(page.getByRole('link', { name: /Open the public proof page/ })).toBeVisible();
});

test('/attack: run all live checks, every case behaves as expected', async ({ page }) => {
  await page.goto('/attack');
  await page.getByRole('button', { name: /Run all/ }).click();
  await expect(page.getByTestId('attack-score')).toContainText(/(\d+) of \1 behaved as expected/, { timeout: 30_000 });
});

test('/w: nearby tasks and the who-is-behind sheet', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await context.setGeolocation({ latitude: 55.6761, longitude: 12.5683 });
  await page.goto('/w');
  await expect(page.getByText(/Is the shop open right now/).first()).toBeVisible();
  await page.getByRole('button', { name: "Who's behind this agent" }).first().click();
  const d = page.getByRole('dialog');
  await expect(d).toContainText('Agent #7002'); await expect(d).toContainText('Badge valid'); await expect(d).toContainText('PQ-signed by agent: not yet');
});

test('/quantum redirects to the roadmap, which says PQ is roadmap', async ({ page }) => {
  await page.goto('/quantum');
  await expect(page).toHaveURL(/roadmap$/);
  await expect(page.getByText(/Ed25519 and ML-DSA-65 together/)).toBeVisible(); await expect(page.getByText(/never claim anything is quantum-safe on chain/)).toBeVisible();
});

test('/judges: the real Browser Wallet run comes first, with five explorer links and the honest limits', async ({ page }) => {
  await page.goto('/judges');
  await expect(page.getByRole('heading', { name: /Verify & Access with a real Browser Wallet/ })).toBeVisible();
  await expect(page.locator('a[href^="https://ccdexplorer.io/testnet/transaction/"]').filter({ hasText: '…' }).first()).toBeVisible();
  await expect(page.getByText(/TEAM DEMO account/).first()).toBeVisible();
  await expect(page.getByText(/live-camera proof step was/).first()).toBeVisible();
});
