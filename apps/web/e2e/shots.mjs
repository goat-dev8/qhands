// Screenshots in MOCK API mode (recorded data, header shows "Mock API mode"). Run: node e2e/shots.mjs  (vite --port 5199 with VITE_MOCK=1 must be up)
import { chromium } from '@playwright/test';
const base = 'http://127.0.0.1:5199'; const out = 'screenshots/';
const b = await chromium.launch({ channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['geolocation', 'camera'], geolocation: { latitude: 55.6761, longitude: 12.5683 } });
const p = await ctx.newPage();
await p.goto(base + '/'); await p.waitForTimeout(1200); await p.screenshot({ path: out + 'home.png', fullPage: true });
await p.goto(base + '/try'); await p.getByRole('button', { name: /Run the full loop/ }).click(); await p.getByText(/Done: wage paid/).waitFor({ timeout: 20000 }); await p.screenshot({ path: out + 'try-done-MOCK.png', fullPage: true });
await p.goto(base + '/attack'); await p.getByRole('button', { name: /Run all/ }).click(); await p.getByTestId('attack-score').filter({ hasText: /behaved/ }).waitFor({ timeout: 30000 }); await p.screenshot({ path: out + 'attack-MOCK.png', fullPage: true });
await p.goto(base + '/roadmap'); await p.getByText(/PQ-ready/).waitFor(); await p.screenshot({ path: out + 'roadmap.png', fullPage: true });
const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['geolocation', 'camera'], geolocation: { latitude: 55.6761, longitude: 12.5683 } });
await m.addInitScript(() => { localStorage.setItem('hands.worker.account', '4A9hNbbDqDavoZ4KaAtSnDhDxJvDHPjhQRGiWThK1V4gc3dFzn'); localStorage.setItem('hands.task.T-mock-fund-1', JSON.stringify({ workerKey: 'k', nonceWord: 'amber-falcon-4821', nonceIssuedAt: new Date().toISOString(), workerAccount: '4A9hNbbDqDavoZ4KaAtSnDhDxJvDHPjhQRGiWThK1V4gc3dFzn' })); });
const w = await m.newPage();
await w.goto(base + '/w'); await w.getByText(/Is the shop open/).first().waitFor(); await w.waitForTimeout(1500); await w.screenshot({ path: out + 'w-mobile-390-MOCK.png', fullPage: true });
await w.getByRole('button', { name: "Who's behind this agent" }).first().click(); await w.waitForTimeout(500); await w.screenshot({ path: out + 'w-who-sheet-390-MOCK.png' });
await w.goto(base + '/w/task/T-mock-fund-1'); await w.getByRole('button', { name: 'Start the camera' }).click(); await w.waitForTimeout(2500); await w.screenshot({ path: out + 'w-task-390-MOCK.png', fullPage: true });
await b.close();
