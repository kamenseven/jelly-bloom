import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:5188/');
  await page.locator('#btnStart').click();
  await page.waitForFunction(() => window.__JELLY_DEBUG__.controller.supply.every(Boolean));
  const result = await page.evaluate(async () => {
    const { getLevel, LEVELS } = await import('/src/config/levels.ts');
    const controller = window.__JELLY_DEBUG__.controller;
    const makeCap = (value) => {
      controller.supply.forEach((body, index) => {
        const level = getLevel(value);
        body.level = level;
        body.radius = level.radius * 0.85;
        controller.supply[index] = body;
      });
      return controller.spawnCap();
    };
    const capFor = (value) => {
      controller.supply[0].level = getLevel(value);
      controller.supply[1].level = getLevel(2);
      controller.supply[2].level = getLevel(2);
      controller.supply[3].level = getLevel(2);
      return controller.spawnCap();
    };
    const caps = {};
    for (const value of [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048]) caps[value] = capFor(value);
    controller.supply[0].level = getLevel(1024);
    const samples = {};
    for (let i = 0; i < 2000; i++) {
      const value = controller.pickSpawn().value;
      samples[value] = (samples[value] ?? 0) + 1;
    }
    return { caps, samples, maxLevel: Math.max(...LEVELS.map((level) => level.value)) };
  });
  assert.deepEqual(result.caps, { 2: 4, 4: 4, 8: 4, 16: 4, 32: 8, 64: 16, 128: 32, 256: 64, 512: 128, 1024: 256, 2048: 256 });
  assert.ok(Object.keys(result.samples).every((value) => Number(value) >= 2 && Number(value) <= 256));
  assert.ok(result.samples[2] > result.samples[4] && result.samples[4] > result.samples[8]);
  console.log('Spawn cap tiers and distribution passed:', result.samples);
} finally {
  await browser.close();
}
