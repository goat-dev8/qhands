import { test, expect } from '@playwright/test';

const errors: string[] = [];
test.beforeEach(({ page }) => { errors.length = 0; page.on('console', m => { if (m.type() === 'error' && !/tile\.openstreetmap|Failed to load resource/.test(m.text())) errors.push(m.text()); }); page.on('pageerror', e => errors.push(String(e))); });
test.afterEach(() => { expect(errors).toEqual([]); });

const R14 = 'The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage.';

test('hosted /: tagline, three cards, exact money wording, no PQ in the hero', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Give any AI agent hands');
  await expect(page.getByText('Accountable hands for AI agents.').first()).toBeVisible();
  for (const t of ["Who's behind this agent", "The wage waits behind the escrow keys", 'Proof that stays private']) await expect(page.getByRole('heading', { name: t })).toBeVisible();
  await expect(page.getByText(R14, { exact: false })).toBeVisible();
  await expect(page.getByText('Testnet').first()).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(/Quantum-sealed/i);
  await expect(page.getByRole('link', { name: 'Quantum' })).toHaveCount(0);
});

test('hosted /try: one click runs the eleven steps to done on the live testnet', async ({ page }) => {
  await page.goto('/try');
  await expect(page.getByTestId('left-today')).toContainText('left today', { timeout: 120_000 });
  await page.getByRole('button', { name: /Run the full loop/ }).click();
  await expect(page.getByText(/Done: wage paid/)).toBeVisible({ timeout: 480_000 });
  await expect(page.getByLabel('Run steps').locator('li[data-status=done]')).toHaveCount(11);
  const tx = await page.$$eval('a[href*="ccdexplorer.io/testnet/transaction"]', as => as.length);
  expect(tx).toBeGreaterThanOrEqual(4);
});

test('hosted /attack: every live check behaves as expected', async ({ page }) => {
  await page.goto('/attack');
  await page.getByRole('button', { name: /Run all/ }).click();
  await expect(page.getByTestId('attack-score')).toContainText(/(\d+) of \1 behaved as expected/, { timeout: 300_000 });
});

test('hosted /roadmap and the /quantum redirect', async ({ page }) => {
  await page.goto('/quantum');
  await expect(page).toHaveURL(/roadmap$/);
  await expect(page.getByText(/Ed25519 and ML-DSA-65 together/)).toBeVisible();
  await expect(page.getByText(R14, { exact: false })).toBeVisible();
});

test('hosted /w at 390 px: worker page loads, no sideways scroll', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['geolocation'], geolocation: { latitude: 55.6761, longitude: 12.5683 } });
  const page = await ctx.newPage(); const errs: string[] = [];
  page.on('pageerror', e => errs.push(String(e)));
  await page.goto('/w');
  await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(w.sw).toBeLessThanOrEqual(w.cw + 1);
  expect(errs).toEqual([]);
  await ctx.close();
});
