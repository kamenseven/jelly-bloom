import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
await page.goto('http://127.0.0.1:5188/?quality=high', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const b = document.querySelector('#btnStart');
  return b && !b.disabled;
}, { timeout: 90000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: 'qa/hero-start.png' });
await page.click('#btnStart');
await page.waitForTimeout(700);

// Legit merge for a real score + record.
await page.evaluate(() => window.__JELLY_DEBUG__.spawnPair(32, 0, 2.2));
await page.waitForTimeout(850);
await page.screenshot({ path: 'qa/hero-merge.png' });
await page.waitForTimeout(4300);

// Curate a colorful, naturally-below-line pile. All debug candy is <= the
// legitimately-earned 64 so the HUD tells a consistent story.
await page.evaluate(() => {
  const d = window.__JELLY_DEBUG__;
  d.setNoMerge(true);
  const extras = [
    [2, -1.6], [4, -1.11], [8, -0.58], [16, -0.05], [32, 0.53], [8, 1.06], [4, 1.55],
    [16, -1.35], [2, 0.95], [4, -0.3],
  ];
  extras.forEach(([v, x], i) => d.spawn(v, x, 1.4 + (i % 3) * 0.35));
});
await page.waitForTimeout(1400);
await page.evaluate(() => document.querySelector('#stageHint').classList.remove('is-visible'));
await page.screenshot({ path: 'qa/hero-game.png' });
console.log('HUD', await page.evaluate(() => ({
  score: document.querySelector('#score')?.textContent,
  best: document.querySelector('#best')?.textContent,
  max: document.querySelector('#bestLevel')?.textContent,
  phase: window.__JELLY_DEBUG__.state(),
  balls: window.__JELLY_DEBUG__.snapshot().balls.length,
  maxY: Math.max(...window.__JELLY_DEBUG__.snapshot().balls.map((b) => b.y)),
})));

// Aim shot.
const stage = await page.locator('#stage').boundingBox();
await page.mouse.move(stage.x + stage.width * 0.36, stage.y + stage.height * 0.52);
await page.mouse.down();
await page.mouse.move(stage.x + stage.width * 0.55, stage.y + stage.height * 0.52, { steps: 10 });
await page.waitForTimeout(300);
await page.screenshot({ path: 'qa/hero-aim.png' });
await page.mouse.up();
await page.waitForTimeout(500);

// Pause.
await page.click('#btn-pause');
await page.waitForTimeout(450);
await page.screenshot({ path: 'qa/hero-pause.png' });
await page.click('#btnResume');
await page.waitForTimeout(350);

// Game over.
await page.evaluate(() => window.__JELLY_DEBUG__.forceGameOver());
await page.waitForTimeout(1300);
await page.screenshot({ path: 'qa/hero-gameover.png' });
console.log('ERRORS', errors);
await browser.close();
