import { chromium } from 'playwright-core';
import fs from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
fs.mkdirSync('qa-final2', { recursive: true });
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });

// Game hero shots.
const game = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const gameErrors = [];
game.on('pageerror', (e) => gameErrors.push(e.message));
game.on('console', (m) => { if (m.type() === 'error') gameErrors.push(m.text()); });
await game.goto('http://127.0.0.1:5188/', { waitUntil: 'domcontentloaded' });
await game.waitForFunction(() => !document.querySelector('#btnStart')?.disabled, { timeout: 60000 });
await game.waitForTimeout(600);
await game.screenshot({ path: 'qa-final2/game-start.png' });
await game.tap('#btnStart');
await game.waitForTimeout(900);
// Real drops for an honest pile.
for (let i = 0; i < 7; i++) {
  await game.evaluate((x) => window.__JELLY_DEBUG__.drop(x), -1.5 + (i % 4) * 1.0);
  await game.waitForTimeout(760);
}
await game.waitForTimeout(900);
await game.screenshot({ path: 'qa-final2/game-pile.png' });
const stage = await game.locator('#stage').boundingBox();
await game.mouse.move(stage.x + stage.width * 0.66, stage.y + stage.height * 0.5);
await game.mouse.down();
await game.waitForTimeout(250);
await game.screenshot({ path: 'qa-final2/game-aim.png' });
await game.mouse.up();
await game.waitForTimeout(600);
await game.tap('#btn-pause');
await game.waitForTimeout(350);
await game.screenshot({ path: 'qa-final2/game-pause.png' });
await game.tap('#btnResume');
await game.waitForTimeout(300);
await game.evaluate(() => window.__JELLY_DEBUG__.forceGameOver());
await game.waitForTimeout(950);
await game.screenshot({ path: 'qa-final2/game-gameover.png' });
console.log('GAME_ERRORS', gameErrors);

// Lab test gallery at desktop-ish viewport.
const lab = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1.5 });
const labErrors = [];
lab.on('pageerror', (e) => labErrors.push(e.message));
lab.on('console', (m) => { if (m.type() === 'error') labErrors.push(m.text()); });
await lab.goto('http://127.0.0.1:5188/lab.html', { waitUntil: 'domcontentloaded' });
await lab.waitForFunction(() => typeof window.__SOFTLAB__ !== 'undefined', { timeout: 30000 });
await lab.evaluate(() => window.__SOFTLAB__.setDebug(false));
await lab.waitForTimeout(500);
await lab.screenshot({ path: 'qa-final2/lab-fall.png' });
const scenarios = ['squeeze', 'stop', 'collide', 'stack', 'knead'];
for (const name of scenarios) {
  await lab.evaluate((n) => window.__SOFTLAB__.setScenario(n), name);
  await lab.waitForTimeout(name === 'stop' ? 600 : name === 'stack' ? 3300 : name === 'squeeze' ? 900 : 1300);
  if (name === 'squeeze') {
    const canvas = await lab.locator('#labCanvas').boundingBox();
    await lab.mouse.move(canvas.x + canvas.width * 0.5, canvas.y + canvas.height * 0.78);
    await lab.mouse.down();
    await lab.waitForTimeout(700);
    await lab.screenshot({ path: `qa-final2/lab-${name}.png` });
    await lab.mouse.up();
    continue;
  }
  await lab.screenshot({ path: `qa-final2/lab-${name}.png` });
}
// Big stack for a final lab hero image.
await lab.evaluate(() => window.__SOFTLAB__.setScenario('stack'));
await lab.waitForTimeout(3600);
await lab.screenshot({ path: 'qa-final2/lab-stack-hero.png' });
console.log('LAB_ERRORS', labErrors);
console.log('LAB_STATS', await lab.evaluate(() => ({ fps: window.__SOFTLAB__.fps, stats: window.__SOFTLAB__.stats })));
await browser.close();
