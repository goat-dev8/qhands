// Screenshots of the HOSTED site (testnet, free tier). Run: node e2e/shots-hosted.mjs [base]. The /try capture runs one real hosted demo loop (counts against the 20 a day limit).
import { chromium } from '@playwright/test';
const base = process.argv[2] ?? 'https://qhands.vercel.app'; const out = 'screenshots/';
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
const p = await ctx.newPage();
await p.goto(base + '/'); await p.waitForTimeout(2500); await p.screenshot({ path: out + 'hosted-home.png', fullPage: true });
await p.goto(base + '/roadmap'); await p.getByText(/PQ-ready/).waitFor({ timeout: 30000 }); await p.screenshot({ path: out + 'hosted-roadmap.png', fullPage: true });
await p.goto(base + '/attack'); await p.getByRole('button', { name: /Run all/ }).click(); await p.getByTestId('attack-score').filter({ hasText: /behaved/ }).waitFor({ timeout: 240000 }); await p.screenshot({ path: out + 'hosted-attack.png', fullPage: true });
await p.goto(base + '/try'); await p.getByRole('button', { name: /Run the full loop/ }).click(); await p.getByText(/Done: wage paid/).waitFor({ timeout: 600000 }); await p.screenshot({ path: out + 'hosted-try-done.png', fullPage: true });
const links = await p.$$eval('a[href*="ccdexplorer.io/testnet/transaction"]', as => [...new Set(as.map(a => a.href.split('/').pop()))]);
console.log(JSON.stringify({ txHashes: links }));
await b.close();
