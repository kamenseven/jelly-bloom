import { chromium } from 'playwright-core';
import fs from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('requestfailed', (r) => errors.push('REQFAIL ' + r.url()));
const resp = await page.goto('http://127.0.0.1:5189/?quality=high', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const b = document.querySelector('#btnStart');
  return b && !b.disabled;
}, { timeout: 90000 });
await page.waitForTimeout(900);
await page.screenshot({ path: 'qa/prod-start.png' });
console.log('HTTP', resp.status(), 'DEBUG_PRESENT', await page.evaluate(() => typeof window.__JELLY_DEBUG__ !== 'undefined'));
await page.tap('#btnStart');
await page.waitForTimeout(800);
const stage = await page.locator('#stage').boundingBox();
const client = await context.newCDPSession(page);
const cx = stage.x + stage.width * 0.4;
const cy = stage.y + stage.height * 0.52;
await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
await page.waitForTimeout(120);
await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 55, y: cy }] });
await page.waitForTimeout(180);
await page.screenshot({ path: 'qa/prod-aim.png' });
await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await page.waitForTimeout(1600);
await page.screenshot({ path: 'qa/prod-game.png' });
console.log('SCROLL', await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY })));
console.log('PHASE_PAUSE_BTN_ENABLED', await page.evaluate(() => !document.querySelector('#btn-pause').disabled));

// Visibility logic: fake a hidden transition and expect the pause overlay.
await page.evaluate(() => {
  try {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  } catch { /* ignore */ }
  document.dispatchEvent(new Event('visibilitychange'));
});
await page.waitForTimeout(500);
console.log('PAUSE_OVERLAY_ON_HIDDEN', await page.locator('#screenPause.is-open').count());
await page.screenshot({ path: 'qa/prod-visibility-pause.png' });
await page.evaluate(() => {
  try {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  } catch { /* ignore */ }
  document.dispatchEvent(new Event('visibilitychange'));
});
await page.tap('#btnResume');
await page.waitForTimeout(400);
console.log('RESUMED', await page.locator('#screenPause.is-open').count());
await page.tap('#btn-pause');
await page.waitForTimeout(400);
console.log('PAUSE_OVERLAY', await page.locator('#screenPause.is-open').count());
await page.screenshot({ path: 'qa/prod-pause.png' });
console.log('ERRORS', errors);
await browser.close();
