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
  const game = new SoftGameController({hud:ignore, renderer:ignore, audio:ignore, score, haptics(){}, onGameOver(){}});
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
for (let frame = 0; frame < 120; frame++) {
  rail.update(1 / 60);
  const { supply, world } = rail.captureRepro();
  for (const ball of world.bodies.filter(body => supply.includes(body.id))) {
    assert.ok(Math.abs(ball.centerVY) < 1e-5, 'waiting rail must cancel bulk vertical drift');
    assert.ok(Math.abs(ball.centerY - 1.24) < 0.003);
  }
}
const slot = rail.getSupplyState().find(s => s.level);
assert.ok(rail.selectSlot(slot.index));
rail.setAim(slot.x, slot.y + 4);
assert.ok(rail.releaseLaunch());
rail.update(1/60);
const launched = rail.captureRepro().world.bodies.find(ball => ball.id === slot.id);
assert.ok(launched.centerVY > 1, 'released balls retain downward launch velocity');
