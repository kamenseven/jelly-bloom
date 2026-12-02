import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1.5 });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://127.0.0.1:5188/lab.html', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.__SOFTLAB__ !== 'undefined', { timeout: 30000 });

// Test 3: rapid movement / wall stop, sample liquid lag and outline response.
await page.evaluate(() => window.__SOFTLAB__.setScenario('stop'));
const samples = [];
for (let i = 0; i < 28; i++) {
  await page.waitForTimeout(80);
  samples.push(await page.evaluate(() => {
    const b = window.__SOFTLAB__.bodies[0];
    return {
      t: +(performance.now() / 1000).toFixed(2),
      x: +b.centerX.toFixed(3),
      vx: +b.centerVX.toFixed(2),
      q: +Math.hypot(b.liquidX, b.liquidY).toFixed(4),
      qr: +(Math.hypot(b.liquidX, b.liquidY) / b.radius).toFixed(3),
      area: +b.areaRatio.toFixed(4),
      w: +(b.right - b.left).toFixed(3),
      h: +(b.bottom - b.top).toFixed(3),
    };
  }));
}
const peak = samples.reduce((a, b) => (b.qr > a.qr ? b : a), samples[0]);
console.log('STOP_PEAK', JSON.stringify(peak));
console.log('STOP_END', JSON.stringify(samples[samples.length - 1]));

// Test 2: local press on a resting balloon.
await page.evaluate(() => window.__SOFTLAB__.setScenario('squeeze'));
await page.waitForTimeout(2600);
const before = await page.evaluate(() => {
  const b = window.__SOFTLAB__.bodies[0];
  return { x: b.centerX, y: b.centerY, left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.right - b.left, h: b.bottom - b.top };
});
await page.evaluate(() => {
  const lab = window.__SOFTBODY_LAB__;
  const b = window.__SOFTLAB__.bodies[0];
  const canvas = document.querySelector('#labCanvas');
  const rect = canvas.getBoundingClientRect();
  const x = rect.left + lab.offsetX + (b.centerX - b.radius * 0.4) * lab.scale;
  const y = rect.top + lab.offsetY + (b.centerY + b.radius * 0.55) * lab.scale;
  canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, pointerId: 7, bubbles: true, pointerType: 'mouse', button: 0 }));
  window.__PRESS_POINT__ = { x, y };
});
await page.waitForTimeout(600);
await page.screenshot({ path: 'qa-final2/lab-squeeze-pressed.png' });
const pressed = await page.evaluate(() => {
  const b = window.__SOFTLAB__.bodies[0];
  return { x: b.centerX, y: b.centerY, left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.right - b.left, h: b.bottom - b.top };
});
await page.evaluate(() => {
  const canvas = document.querySelector('#labCanvas');
  canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, bubbles: true, pointerType: 'mouse', button: 0 }));
});
await page.waitForTimeout(600);
const released = await page.evaluate(() => {
  const b = window.__SOFTLAB__.bodies[0];
  return { x: b.centerX, y: b.centerY, left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.right - b.left, h: b.bottom - b.top };
});
console.log('SQUEEZE', JSON.stringify({ before, pressed, released }, null, 2));
await browser.close();
