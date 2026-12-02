import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') logs.push('CONSOLE ' + m.text()); });

await page.goto('http://127.0.0.1:5188/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const b = document.querySelector('#btnStart');
  return b && !b.disabled;
}, { timeout: 90000 });
await page.click('#btnStart');
await page.waitForTimeout(700);
await page.evaluate(() => {
  const d = window.__JELLY_DEBUG__;
  d.setNoDanger(true);
  d.setNoMerge(true);
  const levels = [2, 4, 8, 16, 32, 64, 128];
  for (let i = 0; i < 28; i++) d.spawn(levels[(i * 3) % levels.length], -2.05 + (i % 7) * 0.68, 3.0 + (i % 4) * 0.8);
});
await page.waitForTimeout(2200);

async function measureFps(ms = 3000) {
  return page.evaluate((duration) => new Promise((resolve) => {
    let frames = 0;
    const start = performance.now();
    const step = (now) => {
      frames++;
      if (now - start >= duration) resolve(frames / ((now - start) / 1000));
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), ms);
}

async function meta() {
  return page.evaluate(() => {
    const d = window.__JELLY_DEBUG__;
    const info = d.info();
    const renderer = d.sceneManager.renderer;
    return {
      ...info,
      memory: renderer.info.memory,
      quality: d.sceneManager.currentQuality,
      pixelRatio: renderer.getPixelRatio(),
      ctxState: (() => { try { return d.audio.ctx?.state ?? null; } catch { return 'n/a'; } })(),
    };
  });
}

let info = await page.evaluate(() => window.__JELLY_DEBUG__.info());
console.log('board', info, await page.evaluate(() => window.__JELLY_DEBUG__.snapshot().balls.length));
console.log('auto high fps', (await measureFps()).toFixed(1), await meta());
await page.evaluate(() => { window.__JELLY_DEBUG__.setQuality(2); window.__JELLY_DEBUG__.setAutoQuality(false); });
await page.waitForTimeout(500);
console.log('forced high fps', (await measureFps()).toFixed(1), await meta());
await page.evaluate(() => window.__JELLY_DEBUG__.setQuality(1));
await page.waitForTimeout(500);
console.log('forced med fps', (await measureFps()).toFixed(1), await meta());
await page.evaluate(() => window.__JELLY_DEBUG__.setQuality(0));
await page.waitForTimeout(500);
console.log('forced low fps', (await measureFps()).toFixed(1), await meta());

// Restart loop memory sanity.
for (let i = 0; i < 4; i++) {
  await page.evaluate(() => window.__JELLY_DEBUG__.pause());
  await page.waitForTimeout(300);
  await page.click('#btnRestartPause').catch(() => {});
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const d = window.__JELLY_DEBUG__;
    d.setNoDanger(true);
    d.setNoMerge(true);
    for (let k = 0; k < 12; k++) d.spawn(16, -1.8 + k * 0.3, 2.8);
  });
  await page.waitForTimeout(250);
}
console.log('after restarts', await meta());
const audioState = await page.evaluate(async () => {
  const a = window.__JELLY_DEBUG__.audio;
  await a.unlock();
  return { state: a.ctx?.state, enabled: a.isEnabled, sampleRate: a.ctx?.sampleRate };
});
console.log('audio', audioState);
console.log('LOGS', logs);
await browser.close();
