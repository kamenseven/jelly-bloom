import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:5188/');
  await page.locator('#btnStart').click();
  const result = await page.evaluate(() => {
    const { controller, world, state } = window.__JELLY_DEBUG__;
    controller.supply.fill(null);
    controller.refillAt.fill(Infinity);
    world.clear();
    const level = controller.current;
    const left = controller.makeBall(level, 0, 3, 0, 0);
    const right = controller.makeBall(level, 0, 3, 0, 0);
    const place = (body, side, loaded) => {
      const wall = side < 0 ? world.bounds.left : world.bounds.right;
      body.reset(loaded ? wall - side * (body.radius + 0.001) : side * 0.7,
        loaded ? world.bumpers.left.y : 5.6, body.radius, level, loaded ? side : 0, 0);
    };
    world.addBody(left);
    world.addBody(right);
    const step = (frames, loadRight = true) => {
      for (let i = 0; i < frames; i++) {
        place(left, -1, true);
        place(right, 1, loadRight);
        controller.update(1 / 60);
      }
    };
    for (let i = 0; i < 600 && controller.bumperState.left < 1; i++) step(1, false);
    const oneSide = { ...controller.bumperState };
    for (let i = 0; i < 600 && controller.bumperHold === 0; i++) step(1);
    const bothSides = { ...controller.bumperState };
    step(220);
    const beforeDeadline = state().phase;
    step(12, false);
    const released = { ...controller.bumperState, hold: controller.bumperHold };
    step(295);
    const beforeNewDeadline = state().phase;
    step(32);
    return { oneSide, bothSides, beforeDeadline, released, beforeNewDeadline, finalPhase: state().phase };
  });
  assert.deepEqual(result.oneSide, { left: 1, right: 0 });
  assert.deepEqual(result.bothSides, { left: 1, right: 1 });
  assert.equal(result.beforeDeadline, 'playing');
  assert.ok(result.released.right < 1 && result.released.hold === 0);
  assert.equal(result.beforeNewDeadline, 'playing');
  assert.equal(result.finalPhase, 'gameover');
  console.log('Verified actual bumper contact, recovery, countdown reset and delayed game over.');
} finally {
  await browser.close();
}
