import { chromium } from 'playwright-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://127.0.0.1:5188/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.querySelector('#btnStart')?.disabled, { timeout: 60000 });
await page.tap('#btnStart');
await page.waitForTimeout(700);
await page.screenshot({ path: 'qa-final2/final-supply.png' });
const canvas = await page.locator('#game-canvas').boundingBox();
const supply = await page.evaluate(() => window.__JELLY_DEBUG__.controller.getSupplyState());
const origin = await page.evaluate((s) => window.__JELLY_DEBUG__.renderer.worldToScreen(s.x, s.y), supply[1]);
await page.mouse.move(canvas.x + origin.x, canvas.y + origin.y);
await page.mouse.down();
await page.waitForTimeout(80);
await page.mouse.move(canvas.x + canvas.width * 0.28, canvas.y + canvas.height * 0.82, { steps: 14 });
await page.waitForTimeout(120);
await page.screenshot({ path: 'qa-final2/final-aim.png' });
await page.mouse.up();
await page.waitForTimeout(1200);
// A few more real launches to show the pile.
for (let i = 0; i < 5; i++) {
  const st = await page.evaluate(() => window.__JELLY_DEBUG__.controller.getSupplyState());
  const slot = st.find((s) => s.level);
  if (!slot) break;
  const o = await page.evaluate((s) => window.__JELLY_DEBUG__.renderer.worldToScreen(s.x, s.y), slot);
  await page.mouse.move(canvas.x + o.x, canvas.y + o.y);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width * (0.26 + i * 0.08), canvas.y + canvas.height * 0.72, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(750);
}
await page.waitForTimeout(700);
await page.screenshot({ path: 'qa-final2/final-pile.png' });
// one bumper visually compressed
await page.evaluate(() => {
  window.__JELLY_DEBUG__.world.bumpers.left.progress = 0.62;
  window.__JELLY_DEBUG__.world.bumpers.right.progress = 0.2;
});
await page.waitForTimeout(250);
await page.screenshot({ path: 'qa-final2/final-bumpers.png' });
await page.evaluate(() => {
  window.__JELLY_DEBUG__.world.bumpers.left.progress = 1;
  window.__JELLY_DEBUG__.world.bumpers.right.progress = 1;
});
await page.waitForTimeout(900);
await page.screenshot({ path: 'qa-final2/final-gameover.png' });
console.log('ERRORS', errors);
console.log('STATE', await page.evaluate(() => window.__JELLY_DEBUG__.state()));
await browser.close();
