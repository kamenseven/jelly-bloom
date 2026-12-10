import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5188/');
  await page.locator('#btnStart').tap();
  const read = () => page.evaluate(() => window.__JELLY_DEBUG__.controller.getSupplyState());
  await page.waitForFunction(() => window.__JELLY_DEBUG__.controller.getSupplyState().filter(s => s.id).length === 4);
  const initial = await read();
  await page.waitForTimeout(550);
  const moved = await read();
  assert.ok(moved.some((s, i) => s.id === initial[i].id && Math.abs(s.x - initial[i].x) > 0.02));
  await page.waitForFunction(() => window.__JELLY_DEBUG__.controller.getSupplyState().some(s => s.id && Math.abs(s.x) + s.radius < 2.4 && s.y > 0));
  const points = await page.evaluate(() => {
    const game = window.__JELLY_DEBUG__;
    const slot = game.controller.getSupplyState().find(s => s.id && Math.abs(s.x) + s.radius < 2.4 && s.y > 0);
    const start = game.renderer.worldToScreen(slot.x, slot.y);
    const end = game.renderer.worldToScreen(slot.x + 0.6, 5);
    const rect = document.querySelector('canvas').getBoundingClientRect();
    return { slot, start: { x: start.x + rect.left, y: start.y + rect.top }, end: { x: end.x + rect.left, y: end.y + rect.top } };
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points.start] });
  const up = { x: points.start.x, y: points.start.y - 44 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [up] });
  await page.waitForFunction(() => window.__JELLY_DEBUG__.controller.getAimState().vy < 0);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [points.end] });
  await page.waitForFunction(() => window.__JELLY_DEBUG__.controller.getAimState().vy > 0);
  assert.ok((await read()).every(slot => slot.y >= 0.94 - 1e-5 && slot.y <= 1.54 + 1e-5));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.equal(await page.evaluate(id => window.__JELLY_DEBUG__.world.bodies.some(b => b.id === id), points.slot.id), true);
  assert.equal((await read())[points.slot.index].id, undefined);
  await page.waitForFunction(index => window.__JELLY_DEBUG__.controller.getSupplyState()[index].id !== undefined, points.slot.index);
  const refill = (await read())[points.slot.index];
  assert.ok(Number.isFinite(refill.x) && refill.id >= 0, 'refill appears in the row');
  await page.waitForFunction(() => window.__JELLY_DEBUG__.controller.getSupplyState().every(slot => slot.id));
  assert.deepEqual(errors, []);
  console.log('Passed floating supply motion, touch launch, side refill and four-choice row.');
} finally {
  await browser.close();
}
