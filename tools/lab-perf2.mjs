import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://127.0.0.1:5188/lab.html', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.__SOFTLAB__ !== 'undefined', { timeout: 30000 });
for (const count of [5, 10, 20]) {
  await page.evaluate((n) => window.__SOFTLAB__.stress(n), count);
  await page.waitForTimeout(count === 20 ? 12000 : 8500);
  const result = await page.evaluate(() => {
    const l = window.__SOFTLAB__;
    return {
      bodies: l.bodies.length,
      benchmark: l.benchmark,
      stats: {
        stepMs: l.stats.stepMs,
        detectMs: l.stats.detectMs,
        solveMs: l.stats.solveMs,
        contacts: l.stats.contacts,
        areaAvg: l.stats.areaErrorAvg,
        areaMax: l.stats.areaErrorMax,
        penetration: l.stats.maxPenetration,
        queryPairs: l.stats.queryPairs,
        maxCellEdges: l.stats.maxCellEdges,
      },
      fps: l.fps,
      renderMs: l.renderMs,
    };
  });
  console.log(count, JSON.stringify(result));
}
await page.screenshot({ path: 'qa-lab/perf-20-mobile.png' });
await browser.close();
