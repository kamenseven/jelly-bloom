import { chromium } from 'playwright-core';
import fs from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const outDir = 'qa';
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'] });

async function setup(width, height, deviceScaleFactor = 2, mobile = false) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:5188/?quality=high', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const b = document.querySelector('#btnStart');
    return b && !b.disabled;
  }, { timeout: 90000 });
  await page.waitForTimeout(500);
  return { context, page, errors };
}

async function rectInfo(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom, right: r.right };
  }, selector);
}

async function overflowInfo(page) {
  return page.evaluate(() => ({
    innerW: window.innerWidth,
    innerH: window.innerHeight,
    bodyScrollW: document.body.scrollWidth,
    bodyScrollH: document.body.scrollHeight,
    docScrollY: window.scrollY,
    canvas: (() => { const c = document.querySelector('#game-canvas'); const r = c.getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
  }));
}

{
  const { context, page, errors } = await setup(320, 568);
  console.log('320x568 start', await overflowInfo(page), 'start content', await rectInfo(page, '.start-content'), 'btn', await rectInfo(page, '#btnStart'));
  await page.screenshot({ path: `${outDir}/small-start.png` });
  await page.click('#btnStart');
  await page.waitForTimeout(900);
  console.log('320x568 game', await overflowInfo(page), 'stage', await rectInfo(page, '#stage'));
  await page.screenshot({ path: `${outDir}/small-game.png` });
  await page.click('#btn-pause');
  await page.waitForTimeout(500);
  console.log('320 pause dialog', await rectInfo(page, '.pause-dialog'), 'resume btn', await rectInfo(page, '#btnResume'));
  await page.screenshot({ path: `${outDir}/small-pause.png` });
  await page.click('#btnResume');
  await page.waitForTimeout(400);
  await page.evaluate(() => window.__JELLY_DEBUG__.forceGameOver());
  await page.waitForTimeout(1200);
  console.log('320 gameover dialog', await rectInfo(page, '.gameover-dialog'), 'restart btn', await rectInfo(page, '#btnRestart'));
  await page.screenshot({ path: `${outDir}/small-gameover.png` });
  console.log('errors', errors);
  await context.close();
}

{
  const { context, page, errors } = await setup(844, 390, 2, true);
  console.log('landscape start', await overflowInfo(page), 'content', await rectInfo(page, '.start-content'), 'btn', await rectInfo(page, '#btnStart'));
  await page.screenshot({ path: `${outDir}/landscape-start2.png` });
  await page.tap('#btnStart');
  await page.waitForTimeout(800);
  console.log('landscape game', await overflowInfo(page), 'stage', await rectInfo(page, '#stage'));
  await page.screenshot({ path: `${outDir}/landscape-game2.png` });
  await page.tap('#btn-pause');
  await page.waitForTimeout(500);
  console.log('landscape pause dialog', await rectInfo(page, '.pause-dialog'), 'resume', await rectInfo(page, '#btnResume'));
  await page.screenshot({ path: `${outDir}/landscape-pause.png` });
  await page.tap('#btnResume');
  await page.waitForTimeout(400);
  await page.evaluate(() => window.__JELLY_DEBUG__.forceGameOver());
  await page.waitForTimeout(1200);
  console.log('landscape gameover dialog', await rectInfo(page, '.gameover-dialog'), 'restart', await rectInfo(page, '#btnRestart'));
  await page.screenshot({ path: `${outDir}/landscape-gameover.png` });
  console.log('errors', errors);
  await context.close();
}

{
  const { context, page, errors } = await setup(390, 844, 3, true);
  await page.screenshot({ path: `${outDir}/iphone-start.png` });
  await page.tap('#btnStart');
  await page.waitForTimeout(900);
  const stage = await page.locator('#stage').boundingBox();
  console.log('iphone stage', stage);
  // Fire a touch drag via CDP to make sure pointer capture still drops.
  const client = await context.newCDPSession(page);
  const cx = stage.x + stage.width * 0.35;
  const cy = stage.y + stage.height * 0.55;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
  await page.waitForTimeout(120);
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 60, y: cy }] });
  await page.waitForTimeout(120);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(1500);
  console.log('iphone balls after touch drag', await page.evaluate(() => window.__JELLY_DEBUG__.snapshot().balls.length), 'scroll', await overflowInfo(page));
  await page.screenshot({ path: `${outDir}/iphone-game.png` });
  console.log('errors', errors);
  await context.close();
}

await browser.close();
