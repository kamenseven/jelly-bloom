import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const mime = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!/^(index\.html|assets\/[\w.-]+)$/.test(name)) { res.writeHead(404).end(); return; }
  try {
    const data = await readFile(new URL(`../dist/${name}`, import.meta.url));
    res.writeHead(200, { 'content-type': mime[name.split('.').at(-1)] }).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });
  const page = await browser.newPage({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { Math.random = () => 0.25; });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator('#btnStart').tap();
  const panel = page.locator('#developerPanel');
  const trigger = page.locator('.score-sum');
  const rect = await trigger.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const hold = async (ms) => {
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x:rect.x+rect.width/2,y:rect.y+rect.height/2}]});
    await page.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  };
  await hold(400);
  assert.equal(await panel.isVisible(), false);
  await hold(3100);
  assert.equal(await panel.isVisible(), true);
  assert.equal(await page.evaluate(() => typeof window.__JELLY_DEBUG__), 'undefined');
  assert.equal(await panel.locator('input').count(), await panel.locator('small').count());
  assert.equal(await panel.locator('[name=sideFriction]').inputValue(), '0.12');
  await panel.locator('[name=gravity]').fill('0');
  const expanded = await panel.boundingBox();
  await panel.getByRole('button', {name:'收起'}).tap();
  assert.equal(await panel.locator('#developerContent').isVisible(), false);
  assert.ok((await panel.boundingBox()).height < expanded.height / 2);
  await panel.getByRole('button', {name:'展开'}).tap();
  assert.equal(await panel.locator('[name=gravity]').inputValue(), '0');
  await panel.getByRole('button', {name:'随机加入 5 颗球'}).tap();
  await panel.getByRole('status').filter({hasText:/已加入五颗|没有足够空间/}).waitFor();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await panel.getByRole('button', {name:'复制复现数据'}).tap();
  await panel.getByRole('status').filter({hasText:'已复制复现数据'}).waitFor();
  const snapshot = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.world.tuning.gravity, 0);
  assert.equal(snapshot.supply.length, 4);
  assert.ok(snapshot.world.bodies.length > 0 && snapshot.world.bodies.every(ball => ball.px.length === 28));
  assert.ok(snapshot.world.bodies.every(ball => ball.vy.length === 28));
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', {value: () => Promise.reject(new Error('denied'))}));
  await panel.getByRole('button', {name:'复制复现数据'}).tap();
  assert.equal(JSON.parse(await panel.getByRole('textbox', {name:'复现数据 JSON'}).inputValue()).format, 'jelly-bloom-repro');
  await hold(3100);
  assert.equal(await panel.isVisible(), false);
  await hold(3100);
  assert.equal(await panel.locator('[name=gravity]').inputValue(), '11.5');
  assert.deepEqual(errors, []);
  console.log('Production touch toggle, parameter help, insertion and reset verified.');
} finally {
  await browser?.close();
  server.close();
}
