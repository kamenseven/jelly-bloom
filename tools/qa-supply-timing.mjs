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
controller.world.step = (dt) => {
  for (const ball of controller.world.bodies) ball.translateBodyContact(ball.centerVX * dt, 0);
};
controller.resolveMerges = () => {};
const entries = [];
const add = controller.world.addSideEntry.bind(controller.world);
controller.world.addSideEntry = (ball, side) => {
  assert.ok(side === 'left' ? ball.right < controller.world.bounds.left : ball.left > controller.world.bounds.right);
  entries.push({ time: controller.time, side, vx: ball.centerVX, slot: controller.supply.indexOf(ball) });
  add(ball, side);
};
controller.start();
for (let i = 0; i < 100; i++) controller.update(1 / 60);
assert.deepEqual(entries.map(e => e.side), ['left', 'right', 'left', 'right']);
assert.deepEqual(entries.map(e => e.slot), [0, 1, 2, 3]);
assert.ok(entries.every(e => e.vx === (e.side === 'left' ? 2.4 : -2.4)));
assert.ok(entries.every((entry, i) => i === 0 || entry.time - entries[i - 1].time >= 0.5 - 1e-8));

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
// An occupied entrance keeps the vacancy queued and consumes no random draw.
const first = controller.supply[0];
controller.world.removeBody(first);
controller.supply[0] = null;
const blocker = controller.makeBall(first.level, controller.world.bounds.left + 0.015, first.centerY, 0, 0);
controller.world.addBody(blocker);
controller.entrySide = 'left';
controller.nextSideEntryAt.right = 2;
controller.time = 1;
const beforeBlocked = entries.length;
const randomState = controller.randomState;
controller.refillSupply();
assert.equal(entries.length, beforeBlocked);
assert.equal(controller.randomState, randomState);
controller.world.removeBody(blocker);
controller.refillSupply();
assert.equal(entries.length, beforeBlocked + 1);
// With an admitted ball on the left, clearance beats the alternating tie-breaker.
controller.start();
const admitted = controller.supply[0];
admitted.translateBodyContact(-2 - admitted.centerX, 0);
controller.entrySide = 'left';
controller.time = 1;
controller.refillSupply();
assert.equal(entries.at(-1).side, 'right');
console.log('Outside births, speed, per-side interval, blocked entrance, queue order and clearance priority passed.');
