import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5188/');
  await page.locator('#btnStart').click();
  const result = await page.evaluate(() => {
    const game = window.__JELLY_DEBUG__;
    game.world.clear();
    game.controller.supply.fill(null);
    game.spawnPair(2048, 0);
    for (let i = 0; i < 120; i++) game.controller.update(1 / 60);
    const levels = game.controller.world.bodies.map(body => body.level.value);
    const merged = game.controller.world.bodies.find(body => body.level.value === 4096);
    return {
      levels,
      has4096: Boolean(merged),
      radius: merged?.radius,
      hud: document.querySelector('#bestLevel').textContent,
      redOverlay: Boolean(document.querySelector('#dangerVignette')),
      stageWidth: document.querySelector('#stage').getBoundingClientRect().width,
      arenaWidth: game.renderer.worldToScreen(game.world.bounds.right, 0).x -
        game.renderer.worldToScreen(game.world.bounds.left, 0).x,
      gauges: [...document.querySelectorAll('.bumper-gauge')].map(el => el.textContent.trim()),
    };
  });
  assert.equal(result.has4096, true, '2048 pair becomes 4096 instead of disappearing');
  assert.ok(result.radius > 1.45 && result.radius < 1.55);
  assert.equal(result.hud, '4,096');
  assert.equal(result.redOverlay, false);
  assert.ok(result.arenaWidth / result.stageWidth > 0.94, 'arena fills almost the whole stage width');
  assert.deepEqual(result.gauges, ['左壁', '右壁']);
  assert.deepEqual(errors, []);
  console.log('Unlimited level, full-width arena and permanent gauges passed.', result.levels);
} finally {
  await browser.close();
}
