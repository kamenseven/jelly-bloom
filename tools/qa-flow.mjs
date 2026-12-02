import { chromium } from 'playwright-core';
import fs from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const outDir = 'qa';
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  executablePath: EDGE,
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const logs = [];
page.on('console', (msg) => {
  if (msg.type() === 'error' || msg.type() === 'warning') logs.push(`[${msg.type()}] ${msg.text()}`);
});
page.on('pageerror', (err) => logs.push(`[pageerror] ${err.stack || err.message}`));

const state = () => page.evaluate(() => window.__JELLY_DEBUG__?.state?.());
const snapshot = () => page.evaluate(() => window.__JELLY_DEBUG__?.snapshot?.());
const info = () => page.evaluate(() => window.__JELLY_DEBUG__?.info?.());

await page.goto('http://127.0.0.1:5188/?quality=high', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const b = document.querySelector('#btnStart');
  return b && !b.disabled;
}, { timeout: 90000 });
await page.waitForTimeout(500);
await page.click('#btnStart');
await page.waitForTimeout(800);
console.log('phase after start', await state());

const stage = await page.locator('#stage').boundingBox();
async function dropAt(fraction) {
  if (!stage) return;
  const y = stage.y + stage.height * 0.55;
  const x = stage.x + stage.width * fraction;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.move(x + 25, y, { steps: 4 });
  await page.waitForTimeout(100);
  await page.mouse.up();
  await page.waitForTimeout(650);
}
for (const f of [0.35, 0.45, 0.55, 0.65, 0.42, 0.58]) await dropAt(f);
await page.waitForTimeout(1200);
console.log('after 6 drops', await snapshot());

const queueBefore = await page.evaluate(() => ({
  now: document.querySelector('#currentValue')?.textContent,
  next: document.querySelector('#nextValue')?.textContent,
  shake: document.querySelector('#shakeCount')?.textContent,
  swap: document.querySelector('#swapCount')?.textContent,
}));
await page.click('#toolShake');
await page.waitForTimeout(400);
await page.click('#toolSwap');
await page.waitForTimeout(500);
const queueAfter = await page.evaluate(() => ({
  now: document.querySelector('#currentValue')?.textContent,
  next: document.querySelector('#nextValue')?.textContent,
  shake: document.querySelector('#shakeCount')?.textContent,
  swap: document.querySelector('#swapCount')?.textContent,
}));
console.log('tools', queueBefore, '->', queueAfter);
await page.screenshot({ path: `${outDir}/flow-tools.png` });

await page.click('#btn-pause');
await page.waitForTimeout(600);
console.log('paused?', await state(), 'overlay', await page.locator('#screenPause.is-open').count());
await page.screenshot({ path: `${outDir}/flow-pause.png` });
await page.click('#switchSound');
await page.click('#switchHaptics');
const settings1 = await page.evaluate(() => ({
  sound: JSON.parse(localStorage.getItem('jelly-bloom-progress-v1') || '{}').settings,
  soundSwitch: document.querySelector('#switchSound').getAttribute('aria-checked'),
  hapticsSwitch: document.querySelector('#switchHaptics').getAttribute('aria-checked'),
}));
console.log('settings after toggle', settings1);
await page.click('#switchSound');
await page.click('#switchHaptics');
await page.click('#btnResume');
await page.waitForTimeout(500);
console.log('resumed?', await state());

// Fill a little, then intentionally park several settled jellies above the
// danger line to exercise the real "sustained overflow => game over" path.
await page.evaluate(() => {
  const d = window.__JELLY_DEBUG__;
  [64, 32, 128, 16, 8, 4].forEach((v, i) => d.spawn(v, -1.9 + i * 0.8));
});
await page.waitForTimeout(1500);
await page.evaluate(() => {
  const d = window.__JELLY_DEBUG__;
  const balls = d.controller.activeBalls.slice(0, 4);
  balls.forEach((ball, i) => {
    if (!ball.body) return;
    ball.body.setGravityScale(0, true);
    ball.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    ball.body.setTranslation({ x: -1.6 + i * 1.05, y: 3.55, z: 0 }, true);
  });
});
await page.waitForTimeout(1000);
console.log('danger snapshot', await snapshot());
await page.screenshot({ path: `${outDir}/flow-danger.png` });
await page.waitForFunction(() => window.__JELLY_DEBUG__?.state?.() === 'gameover', { timeout: 12000 }).catch(() => {});
const dangerState = await state();
console.log('after danger wait state', dangerState, 'snap', await snapshot());
if (dangerState === 'gameover') {
  await page.waitForTimeout(1300);
  const overVisible = await page.locator('#screenGameOver.is-open').count();
  console.log('gameover overlay', overVisible, await page.evaluate(() => ({
    score: document.querySelector('#finalScore')?.textContent,
    best: document.querySelector('#finalBest')?.textContent,
    bestLevel: document.querySelector('#finalBestLevel')?.textContent,
    merges: document.querySelector('#finalMerges')?.textContent,
  })));
  await page.screenshot({ path: `${outDir}/flow-gameover.png` });
  await page.click('#btnRestart');
  await page.waitForTimeout(900);
  console.log('restart state', await state(), await info());
  await page.screenshot({ path: `${outDir}/flow-restart.png` });
}

// Home flow + persistent records.
await page.click('#btn-pause');
await page.waitForTimeout(400);
await page.click('#btnHomePause');
await page.waitForTimeout(700);
console.log('home state', await state(), 'start open', await page.locator('#screenStart.is-open').count());
console.log('start values', await page.evaluate(() => ({
  best: document.querySelector('#startBest')?.textContent,
  level: document.querySelector('#startBestLevel')?.textContent,
})));
await page.screenshot({ path: `${outDir}/flow-home.png` });

// Landscape layout sanity.
await page.setViewportSize({ width: 844, height: 390 });
await page.waitForTimeout(600);
await page.screenshot({ path: `${outDir}/flow-landscape-start.png` });
await page.click('#btnStart');
await page.waitForTimeout(700);
await page.screenshot({ path: `${outDir}/flow-landscape-game.png` });
console.log('landscape state', await state(), await info());

console.log('--- LOGS ---');
for (const line of logs) console.log(line);
await browser.close();
