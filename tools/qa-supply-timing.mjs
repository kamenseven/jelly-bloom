import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
}});
const { SoftGameController } = await import('../src/game2d/SoftGameController.ts');
const ignore = new Proxy({}, { get: () => () => {} });
const controller = new SoftGameController({ hud: ignore, audio: ignore, score: { highestLevel: 2, update() {} }, renderer: ignore, haptics() {}, onGameOver() {} });
// Isolate scheduling from merging and collisions while recording actual entries.
controller.world.step = () => {};
controller.resolveMerges = () => {};
const entries = [];
const add = controller.world.addSideEntry.bind(controller.world);
controller.world.addSideEntry = (ball, side) => {
  entries.push({ time: controller.time, side, vx: ball.centerVX, slot: controller.supply.indexOf(ball) });
  add(ball, side);
};
controller.start();
for (let i = 0; i < 100; i++) controller.update(1 / 60);
assert.deepEqual(entries.map(e => e.side), ['left', 'right', 'left', 'right']);
assert.deepEqual(entries.map(e => e.slot), [0, 1, 2, 3]);
assert.ok(entries.every(e => e.vx === (e.side === 'left' ? 0.425 : -0.425)));

// Two vacancies occur in reverse slot order while their entry side is on cooldown.
const now = controller.time;
for (const [slot, delay] of [[3, 0], [1, 0.05]]) {
  controller.world.removeBody(controller.supply[slot]);
  controller.supply[slot] = null;
  controller.refillAt[slot] = now + delay;
}
controller.setPaused(true);
controller.update(10);
assert.equal(controller.time, now);
assert.equal(entries.length, 4);
controller.setPaused(false);
for (let i = 0; i < 80; i++) controller.update(1 / 60);
assert.deepEqual(entries.slice(4).map(e => e.slot), [3, 1]);
for (const side of ['left', 'right']) {
  const times = entries.filter(e => e.side === side).map(e => e.time);
  assert.ok(times.every((t, i) => i === 0 || t - times[i-1] >= 1 - 1e-8));
}
controller.start();
assert.equal(entries.at(-1).time, 0);
assert.equal(entries.at(-1).side, 'left');
console.log('Supply entry velocity, per-side one-second interval, queue order, pause and restart passed.');
