import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context);
  return nextResolve(specifier, context);
}});
const { SoftBody } = await import('../src/softbody/SoftBody.ts');
const { SoftBodyWorld } = await import('../src/softbody/SoftBodyWorld.ts');
const { DEFAULT_TUNING } = await import('../src/softbody/SoftBodyConfig.ts');
const { getLevel } = await import('../src/config/levels.ts');

function add(world, value, x, y, vy = 0) {
  const level = getLevel(value);
  const body = new SoftBody({ id: world.bodies.length + 1, level, x, y, radius: level.radius, nodeCount: 28, vy }, world.tuning);
  world.addBody(body);
  return body;
}

const tuning = { ...DEFAULT_TUNING, gravity: 0 };
const world = new SoftBodyWorld({ left: -8, right: 8, floor: 12 }, tuning);
const light = add(world, 2, 0, 4.1);
const heavy = add(world, 4096, 0, 2, 7);
let hit = false;
let peakSpeed = 0;
for (let frame = 0; frame < 60; frame++) {
  world.step(tuning.fixedStep);
  hit ||= world.isPairTouching(light, heavy);
  peakSpeed = Math.max(peakSpeed, Math.hypot(light.centerVX, light.centerVY));
}
console.log({ hit, peakSpeed });
assert.ok(hit);
assert.ok(peakSpeed < 3, 'a large ball cannot launch a resting small ball at full impact speed');

function dropBetween(gap) {
  const testWorld = new SoftBodyWorld({ left: -8, right: 8, floor: 12 }, DEFAULT_TUNING);
  const radius = getLevel(4096).radius;
  const left = add(testWorld, 4096, -radius - gap / 2, 4);
  const right = add(testWorld, 4096, radius + gap / 2, 4);
  const ball = add(testWorld, 2, 0, 1);
  for (let frame = 0; frame < 100; frame++) {
    left.reset(-radius - gap / 2, 4, radius, left.level);
    right.reset(radius + gap / 2, 4, radius, right.level);
    testWorld.step(DEFAULT_TUNING.fixedStep);
  }
  return ball.centerY;
}

const narrow = dropBetween(0.45);
const open = dropBetween(0.75);
console.log({ narrow, open });
assert.ok(narrow < 4, 'small ball must stay on the approach side of a narrow throat');
assert.ok(open > 5, 'small ball must still pass through an open route');
