import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.stack));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('requestfailed', (r) => errors.push('REQFAIL ' + r.url()));
await page.goto('http://127.0.0.1:5188/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const b = document.querySelector('#btnStart');
  return b && !b.disabled;
}, { timeout: 60000 });
await page.waitForTimeout(500);
await page.screenshot({ path: 'qa2d/start.png' });
console.log('START_STATE', await page.evaluate(() => window.__JELLY_DEBUG__?.state()));
await page.tap('#btnStart');
await page.waitForTimeout(1200);
await page.screenshot({ path: 'qa2d/game.png' });
console.log('AFTER_START', await page.evaluate(() => window.__JELLY_DEBUG__?.state()));
const stage = await page.locator('#stage').boundingBox();
const client = await page.context().newCDPSession(page);
const drop = async (xRatio) => {
  const x = stage.x + stage.width * xRatio;
  const y = stage.y + stage.height * 0.52;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(100);
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 20, y }] });
  await page.waitForTimeout(80);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(1100);
};
for (let i = 0; i < 10; i++) await drop(0.2 + (i % 5) * 0.15);
await page.waitForTimeout(1600);
await page.screenshot({ path: 'qa2d/pile.png' });
console.log('PILE', await page.evaluate(() => {
  const d = window.__JELLY_DEBUG__;
  return d ? { state: d.state(), bodies: d.snapshot().bodies, stats: d.world.stats } : null;
}));
// aim screenshot
await page.mouse.move(stage.x + stage.width * 0.62, stage.y + stage.height * 0.5);
await page.mouse.down();
await page.waitForTimeout(300);
await page.screenshot({ path: 'qa2d/aim.png' });
await page.mouse.up();
await page.waitForTimeout(700);
// pause
await page.tap('#btn-pause');
await page.waitForTimeout(450);
await page.screenshot({ path: 'qa2d/pause.png' });
console.log('PAUSE_OPEN', await page.locator('#screenPause.is-open').count());
await page.tap('#btnResume');
await page.waitForTimeout(350);
// game over
await page.evaluate(() => window.__JELLY_DEBUG__.forceGameOver());
await page.waitForTimeout(1100);
await page.screenshot({ path: 'qa2d/gameover.png' });
console.log('GAMEOVER_OPEN', await page.locator('#screenGameOver.is-open').count());
console.log('ERRORS', errors);
await browser.close();
