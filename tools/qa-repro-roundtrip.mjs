import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context);
  return nextResolve(specifier, context);
}});
const { SoftGameController } = await import('../src/game2d/SoftGameController.ts');
const ignore = new Proxy({}, { get: () => () => {} });
const create = () => {
  const score = { score: 0, bestScore: 0, highestLevel: 2, bestLevel: 2, update() {}, persist() {}, markPractice() {}, addMerge(value) {
    this.highestLevel = Math.max(value, this.highestLevel);
    this.score += value;
    return { points: value, newLevelRecord: false };
  } };
  const renderer = new Proxy({ worldToScreen: (x, y) => ({ x, y }) }, { get: (target, key) => target[key] ?? (() => {}) });
  const game = new SoftGameController({hud:ignore, renderer, audio:ignore, score, haptics(){}, onGameOver(){}});
  game.start();
  return game;
};
const source = create();
source.tuning.gravity = 8;
const count = source.world.bodies.length;
assert.ok(source.insertDeveloperSet());
const added = source.world.bodies.slice(count);
assert.equal(added.length, 5);
assert.equal(new Set(added.map(body => body.level.value)).size, 5);
assert.ok(added.every(body => body.level.value >= 2 && body.level.value <= 4096));
source.world.bumpers.left.progress = 0.7;
for (let i = 0; i < 20; i++) source.update(1/60);
const snapshot = JSON.parse(JSON.stringify(source.captureRepro()));
const restored = create();
restored.restoreRepro(snapshot);
const normalized = game => JSON.parse(JSON.stringify(game.captureRepro()));
assert.deepEqual(normalized(restored), snapshot);
source.useShake();
restored.useShake();
for (let i = 0; i < 180; i++) {
  source.update(1/60);
  restored.update(1/60);
  assert.deepEqual(normalized(restored), normalized(source), `diverged on frame ${i}`);
}
console.log('Snapshot JSON round trip and 180 fixed-step frames matched, including shake and queued refills.');

// A waiting ball may have accumulated vertical momentum in a v1 snapshot.
// It must not carry that drift into the next collision or launch.
const rail = create();
const saved = normalized(rail);
const waiting = saved.world.bodies[0];
waiting.centerVY = 10.6967;
waiting.vy.fill(10.6967);
rail.restoreRepro(saved);
rail.refillAt.fill(Infinity);
let movedWithinBand = false;
for (let frame = 0; frame < 120; frame++) {
  rail.update(1 / 60);
  const ball = rail.world.bodies[0];
  assert.ok(ball.centerY >= 0.94 - 1e-5 && ball.centerY <= 1.54 + 1e-5);
  movedWithinBand ||= ball.centerY > 1.25 && ball.centerY < 1.53 && ball.centerVY > 0;
}
assert.ok(movedWithinBand, 'waiting balls can move vertically before the air wall stops them');
const waitingBody = rail.world.bodies[0];
assert.ok(Math.abs(waitingBody.centerY - 1.54) < 0.002 && Math.abs(waitingBody.centerVY) < 0.002, `lower wall: y=${waitingBody.centerY}, vy=${waitingBody.centerVY}`);
waitingBody.applyImpulse(0, -2);
for (let frame = 0; frame < 60; frame++) {
  rail.update(1 / 60);
  assert.ok(waitingBody.centerY >= 0.94 - 1e-5 && waitingBody.centerY <= 1.54 + 1e-5);
}
assert.ok(Math.abs(waitingBody.centerY - 0.94) < 0.002 && Math.abs(waitingBody.centerVY) < 0.002, `upper wall: y=${waitingBody.centerY}, vy=${waitingBody.centerVY}`);
const slot = rail.getSupplyState().find(s => s.level);
assert.ok(rail.selectSlot(slot.index));
rail.setAim(slot.x, slot.y + 4);
assert.ok(rail.releaseLaunch());
rail.update(1/60);
const launched = rail.captureRepro().world.bodies.find(ball => ball.id === slot.id);
assert.ok(launched.centerVY > 1, 'released balls retain downward launch velocity');

// An isolated waiting ball converges to the inward speed from either side.
for (const side of [-1, 1]) {
  const drift = create();
  const body = drift.world.bodies[0];
  drift.world.clear();
  body.reset(side * 1.5, 1.24, body.radius, body.level, 0, 0);
  drift.world.addBody(body);
  drift.refillAt.fill(Infinity);
  for (let i = 0; i < 30; i++) drift.update(1 / 60);
  assert.ok(Math.abs(body.centerVX + side * 0.4) < 0.005);
  assert.ok(Math.abs(body.centerX) < 1.45);
}

const merging = create();
const cooldown = normalized(merging);
const seed = cooldown.world.bodies[0];
// One waiting 2 merges with a field 2 and remains selectable as a 4.
cooldown.world.bodies = [{ ...seed, value: 2 }, { ...seed, id: 2, value: 2 }];
cooldown.state.bodySequence = 2;
merging.restoreRepro(cooldown);
merging.resolveMerges();
const result = merging.world.bodies[0];
assert.equal(result.level.value, 4);
assert.equal(result.readyAt, merging.time + 0.7);
// Launching during the cooldown must not bypass the restriction.
result.translateBodyContact(-result.centerX, 0);
assert.ok(merging.selectSlot(0));
merging.setAim(0, result.centerY + 4);
assert.ok(merging.releaseLaunch());
const partner = merging.makeBall(result.level, result.centerX, result.centerY, 0, 0);
merging.world.addBody(partner);
merging.time = result.readyAt - 0.001;
merging.resolveMerges();
assert.equal(merging.world.bodies.length, 2);
merging.time = result.readyAt;
merging.resolveMerges();
assert.equal(merging.world.bodies[0].level.value, 8);
assert.equal(merging.world.bodies.length, 1);
