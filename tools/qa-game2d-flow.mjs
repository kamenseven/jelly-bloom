import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ' ' + m.text()); });
await page.goto('http://127.0.0.1:5188/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.querySelector('#btnStart')?.disabled, { timeout: 60000 });
await page.tap('#btnStart');
await page.waitForTimeout(700);
const state = async () => page.evaluate(() => window.__JELLY_DEBUG__?.state());
console.log('START', await state());
const stage = await page.locator('#stage').boundingBox();
for (let i = 0; i < 6; i++) {
  await page.evaluate((x) => window.__JELLY_DEBUG__.drop(x), -1.6 + i * 0.62);
  await page.waitForTimeout(900);
}
console.log('AFTER_DROPS', await state());
// tools
await page.tap('#toolShake');
await page.waitForTimeout(300);
await page.tap('#toolSwap');
await page.waitForTimeout(300);
console.log('AFTER_TOOLS', await state(), 'hud tools', await page.evaluate(() => ({ shake: document.querySelector('#shakeCount')?.textContent, swap: document.querySelector('#swapCount')?.textContent })));
await page.screenshot({ path: 'qa2d/tools.png' });
// pause/restart
await page.tap('#btn-pause');
await page.waitForTimeout(400);
console.log('PAUSED', await state(), 'overlay', await page.locator('#screenPause.is-open').count());
await page.tap('#btnRestartPause');
await page.waitForTimeout(800);
console.log('RESTARTED', await state(), 'pauseOpen', await page.locator('#screenPause.is-open').count());
// sound toggle from HUD
await page.tap('#btn-sound');
await page.waitForTimeout(200);
console.log('SOUND_ON', await page.evaluate(() => document.querySelector('#btn-sound')?.getAttribute('aria-pressed')));
// force game over, then home and start
await page.evaluate(() => window.__JELLY_DEBUG__.forceGameOver());
await page.waitForTimeout(900);
console.log('GAMEOVER', await state(), 'overlay', await page.locator('#screenGameOver.is-open').count(), 'stats', await page.evaluate(() => ({
  score: document.querySelector('#finalScore')?.textContent,
  best: document.querySelector('#finalBest')?.textContent,
  level: document.querySelector('#finalBestLevel')?.textContent,
})));
await page.tap('#btnHomeGameOver');
await page.waitForTimeout(500);
console.log('HOME', await state(), 'startOpen', await page.locator('#screenStart.is-open').count());
await page.screenshot({ path: 'qa2d/home.png' });
await page.tap('#btnStart');
await page.waitForTimeout(700);
console.log('SECOND_RUN', await state());
// real danger game over: add high bodies via debug positions then wait
await page.evaluate(() => {
  const d = window.__JELLY_DEBUG__;
  const w = d.world;
  for (const b of w.bodies) { for (let i = 0; i < b.n; i++) { b.px[i] += 0; b.py[i] = 3.4; } b.updateCenter(); b.updateBounds(); }
  // create 5 new high bodies using the game controller's internal path
  for (let i = 0; i < 5; i++) d.spawnPair(16, -2 + i * 1);
});
await page.waitForTimeout(1800);
console.log('DANGER_STATE', await state());
await page.screenshot({ path: 'qa2d/danger.png' });
console.log('ERRORS', errors);
await browser.close();
