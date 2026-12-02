import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'https://kamenseven.github.io/jelly-bloom/';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
const failed = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
page.on('requestfailed', (r) => failed.push(r.url() + ' ' + r.failure()?.errorText));
const resp = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
console.log('HTTP', resp.status(), 'TITLE', await page.title());
await page.waitForFunction(() => {
  const b = document.querySelector('#btnStart');
  return b && !b.disabled;
}, { timeout: 120000 });
await page.waitForTimeout(900);
console.log('BOOT_HIDDEN', await page.evaluate(() => document.querySelector('#bootCover')?.hidden), 'DEBUG_PRESENT', await page.evaluate(() => typeof window.__JELLY_DEBUG__ !== 'undefined'));
await page.screenshot({ path: 'qa/public-start.png' });
await page.tap('#btnStart');
await page.waitForTimeout(1200);
const stage = await page.locator('#stage').boundingBox();
const client = await page.context().newCDPSession(page);
const x = stage.x + stage.width * 0.42;
const y = stage.y + stage.height * 0.52;
await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
await page.waitForTimeout(120);
await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 50, y }] });
await page.waitForTimeout(150);
await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await page.waitForTimeout(1800);
const values = await page.evaluate(() => ({
  now: document.querySelector('#currentValue')?.textContent,
  next: document.querySelector('#nextValue')?.textContent,
  score: document.querySelector('#score')?.textContent,
  pauseDisabled: document.querySelector('#btn-pause')?.disabled,
  scroll: window.scrollY,
}));
console.log('AFTER_TOUCH_DROP', values);
await page.screenshot({ path: 'qa/public-game.png' });
await page.tap('#btn-pause');
await page.waitForTimeout(500);
console.log('PAUSE_OPEN', await page.locator('#screenPause.is-open').count());
await page.screenshot({ path: 'qa/public-pause.png' });
console.log('ERRORS', errors);
console.log('FAILED_REQUESTS', failed);
await browser.close();
