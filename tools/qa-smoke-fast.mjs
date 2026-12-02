import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
await page.goto('http://127.0.0.1:5188/?quality=high', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const b = document.querySelector('#btnStart');
  return b && !b.disabled;
}, { timeout: 90000 });
await page.click('#btnStart');
await page.waitForTimeout(1400);
const hudTransform = await page.evaluate(() => ({
  hud: getComputedStyle(document.querySelector('#hud')).transform,
  hudOpacity: getComputedStyle(document.querySelector('#hud')).opacity,
  dock: getComputedStyle(document.querySelector('#dock')).transform,
  stateText: document.querySelector('#score')?.textContent,
}));
console.log('after gsap chrome-in', hudTransform);
console.log('ERRORS', errors);
await browser.close();
