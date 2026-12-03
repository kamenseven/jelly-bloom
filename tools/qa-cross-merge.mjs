import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5188/');
  await page.locator('#btnStart').click();
  await page.waitForFunction(() => {
    const game = window.__JELLY_DEBUG__;
    return game.controller.getSupplyState().filter(slot => slot.id).length === 4 &&
      game.controller.supply.every(body => body && Number.isFinite(body.readyAt));
  });
  const result = await page.evaluate(() => {
    const game = window.__JELLY_DEBUG__;
    const controller = game.controller;
    const before = controller.getSupplyState();
    const supplyBody = controller.supply[0];
    const supplyX = controller.getSupplyState()[0].x;
    controller.selectSlot(1);
    controller.setAim(1, 3.2, true);
    if (!controller.releaseLaunch()) return { error: 'launch failed' };
    const field = game.world.bodies.find(body => body.id === before[1].id);
    if (!field) return { error: 'launched field body missing' };
    supplyBody.level = { ...supplyBody.level, value: 8 };
    supplyBody.levelValue = 8;
    field.level = supplyBody.level;
    field.levelValue = 8;
    const r = supplyBody.radius;
    supplyBody.reset(supplyX, 1.24, r, supplyBody.level, 0, 0);
    field.reset(supplyX + r * 0.6, 1.24, r, field.level, 0, 0);
    for (let i = 0; i < 50; i++) controller.update(1 / 60);
    const slots = controller.getSupplyState();
    return {
      mergedSupply: slots.some(slot => slot.level?.value === 16),
      originalSupplyGone: !slots.some(slot => slot.id === supplyBody.id),
      originalFieldGone: !game.world.bodies.some(body => body.id === field.id),
      slotCount: slots.length,
      errors: [],
    };
  });
  assert.equal(result.mergedSupply, true, 'waiting and launched same-tier balls merged');
  assert.equal(result.originalSupplyGone, true);
  assert.equal(result.originalFieldGone, true);
  assert.equal(result.slotCount, 4);
  assert.deepEqual(errors, []);
  console.log('Waiting/field cross-merge passed and preserved four supply slots.');
} finally {
  await browser.close();
}
