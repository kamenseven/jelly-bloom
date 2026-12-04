import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context);
  return nextResolve(specifier, context);
}});
const { SoftBodyWorld } = await import('../src/softbody/SoftBodyWorld.ts');
const { SoftBody } = await import('../src/softbody/SoftBody.ts');
const { getLevel } = await import('../src/config/levels.ts');
const { DEFAULT_TUNING } = await import('../src/softbody/SoftBodyConfig.ts');
const world = new SoftBodyWorld({ left: -3.15, right: 3.15, ceiling: 0, floor: 7.15 }, DEFAULT_TUNING);
world.enableBumpers(2.7, 0.58);
const level = getLevel(4096);
const body = new SoftBody({id: 1, level, x: 0, y: 2.7, radius: level.radius, nodeCount: 28}, DEFAULT_TUNING);
world.addBody(body);
// Place a vertical membrane segment against the left wall, with the bumper
// centre halfway between nodes. Neither endpoint reaches the sensor when flush.
for (let i = 0; i < body.n; i++) {
  const a = 2 * Math.PI * i / body.n;
  body.px[i] = -2.6 + 0.538 * Math.cos(a);
  body.py[i] = 2.7 + 1.6 * Math.sin(a + 0.03);
}
body.px[13] = body.px[14] = -3.138;
body.py[13] = 2.48;
body.py[14] = 2.92;
world.bumpers.left.progress = 1;
for (let i = 0; i < 600; i++) {
  world.bumperContactSides.clear();
  world.solveBumpers();
  world.updateBumperProgress(1 / 120);
  assert.equal(world.bumpers.left.progress, 1, 'flush bumper stays held between membrane nodes');
}
world.removeBody(body);
for (let i = 0; i < 60; i++) {
  world.bumperContactSides.clear();
  world.solveBumpers();
  world.updateBumperProgress(1 / 120);
}
assert.ok(world.bumpers.left.progress < 1e-10, 'fully recovers in 0.5 seconds after release');
console.log('Large membrane segment holds flush bumper for five seconds; release recovers in 0.5 seconds.');
