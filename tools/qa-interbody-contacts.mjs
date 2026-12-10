import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Match Vite's extensionless TypeScript resolution without a dev server.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { getLevel } = await import('../src/config/levels.ts');
const { SoftBody } = await import('../src/softbody/SoftBody.ts');
const { SoftBodyWorld } = await import('../src/softbody/SoftBodyWorld.ts');
const { DEFAULT_TUNING } = await import('../src/softbody/SoftBodyConfig.ts');
const dt = DEFAULT_TUNING.fixedStep;
const tuning = { ...DEFAULT_TUNING, gravity: 0, pressureAccel: 0, liquidShapeGain: 0 };

function makeBody(world, id, value, x, y, vx = 0, vy = 0, nodeCount = 28) {
  const level = getLevel(value);
  const body = new SoftBody({ id, level, x, y, radius: level.radius, nodeCount, vx, vy }, world.tuning);
  world.addBody(body);
  return body;
}

// Exercise a single loaded contact: friction must oppose slide, not add bounce.
function contactSlide(bodyFriction) {
  const world = new SoftBodyWorld({ left: -8, right: 8, floor: 8 }, { ...tuning, bodyFriction });
  const a = makeBody(world, 1, 2, 0, -0.3);
  const b = makeBody(world, 2, 2, 0, 0.3);
  a.px[0] = 0;
  a.py[0] = -0.02;
  b.px[0] = -0.15;
  b.py[0] = 0;
  b.px[1] = 0.15;
  b.py[1] = 0;
  a.vx[0] = 0.4;
  a.vy[0] = 0.5;
  world.contactCount = 1;
  world.nodeBody[0] = 0;
  world.nodeIndex[0] = 0;
  world.edgeBody[0] = 1;
  world.edgeIndex[0] = 0;
  world.solveBodyContactVelocities();
  assert.ok(Math.abs(a.vy[0] - (b.vy[0] + b.vy[1]) / 2) < 1e-6);
  return a.vx[0] - (b.vx[0] + b.vx[1]) / 2;
}
const freeSlide = contactSlide(0);
const loadedSlide = contactSlide(DEFAULT_TUNING.bodyFriction);
assert.ok(loadedSlide >= 0 && loadedSlide < freeSlide - 0.05);
console.log('Loaded contact slide', { freeSlide, loadedSlide });

// Wall grip changes only the tangential channel, not the normal response.
{
  const world = new SoftBodyWorld({ left: -8, right: 8, floor: 8 }, tuning);
  const body = makeBody(world, 1, 2, 0, 0);
  body.sideMask[0] = body.contactMask[0] = 1;
  body.ppx[0] = body.px[0] - 1 / 120;
  body.ppy[0] = body.py[0] - 1 / 120;
  body.reconstructVelocities(1 / 120, { ...tuning, sideFriction: 0 });
  const normal = body.vx[0];
  const tangent = body.vy[0];
  body.reconstructVelocities(1 / 120, tuning);
  assert.equal(body.vx[0], normal);
  assert.ok(Math.abs(body.vy[0] / tangent - 0.88) < 1e-6);
}

function kinetic(bodies) {
  return bodies.reduce((sum, body) => sum + body.vx.reduce((bodySum, vx, i) => bodySum + vx * vx + body.vy[i] ** 2, 0), 0);
}

function spin(body) {
  let momentum = 0;
  let inertia = 0;
  for (let i = 0; i < body.n; i++) {
    const dx = body.px[i] - body.centerX;
    const dy = body.py[i] - body.centerY;
    momentum += dx * (body.vy[i] - body.centerVY) - dy * (body.vx[i] - body.centerVX);
    inertia += dx * dx + dy * dy;
  }
  return Math.abs(momentum / inertia);
}

function crossingCount(a, b) {
  const cross = (x, y, u, v) => x * v - y * u;
  let intersections = 0;
  for (let i = 0; i < a.n; i++) {
    const j = (i + 1) % a.n;
    const ux = a.px[j] - a.px[i];
    const uy = a.py[j] - a.py[i];
    for (let k = 0; k < b.n; k++) {
      const l = (k + 1) % b.n;
      const vx = b.px[l] - b.px[k];
      const vy = b.py[l] - b.py[k];
      const denom = cross(ux, uy, vx, vy);
      if (Math.abs(denom) < 1e-9) continue;
      const dx = b.px[k] - a.px[i];
      const dy = b.py[k] - a.py[i];
      const t = cross(dx, dy, vx, vy) / denom;
      const s = cross(dx, dy, ux, uy) / denom;
      if (t > 0 && t < 1 && s > 0 && s < 1) intersections++;
    }
  }
  return intersections;
}

{
  const world = new SoftBodyWorld({ left: -8, right: 8, floor: 8 }, tuning);
  const a = makeBody(world, 1, 2, 0, 0);
  const b = makeBody(world, 2, 64, 0, 0, 0, 0, 44);
  let peakEnergy = 0;
  let peakSpin = 0;
  world.step(dt);
  assert.ok(world.isPairTouching(a, b), 'recovery should publish pair contact');
  for (let i = 0; i < 60; i++) {
    world.step(dt);
    peakEnergy = Math.max(peakEnergy, kinetic([a, b]));
    peakSpin = Math.max(peakSpin, spin(a), spin(b));
  }
  const separation = Math.hypot(b.centerX - a.centerX, b.centerY - a.centerY);
  assert.ok(separation > a.radius + b.radius - 0.015, 'nested unequal membranes should fully separate');
  assert.equal(crossingCount(a, b), 0);
  assert.ok(peakEnergy < 0.01, 'stationary nested pair should acquire negligible kinetic energy');
  assert.ok(peakSpin < 0.1, 'overlap correction should induce negligible spin');
  console.log('Nested pair', { separation, peakEnergy, peakSpin });
}

{
  const world = new SoftBodyWorld({ left: -8, right: 8, floor: 8 }, tuning);
  const a = makeBody(world, 1, 2, -0.9, -0.09, 6);
  const b = makeBody(world, 2, 32, 0, 0, 0, 0, 36);
  const initialEnergy = kinetic([a, b]);
  let touched = false;
  let peakEnergy = 0;
  let peakSpin = 0;
  let crossingFrames = 0;
  let deformed = false;
  for (let i = 0; i < 85; i++) {
    world.step(dt);
    touched ||= world.isPairTouching(a, b);
    peakEnergy = Math.max(peakEnergy, kinetic([a, b]));
    peakSpin = Math.max(peakSpin, spin(a), spin(b));
    crossingFrames += crossingCount(a, b) > 0 ? 1 : 0;
    deformed ||= Math.abs((a.right - a.left) - 2 * a.radius) > 0.02;
  }
  assert.ok(touched && deformed, 'oblique impact should register contact and deform the membrane');
  console.log('Oblique velocities', { heavyVX: b.centerVX, lightVX: a.centerVX });
  assert.ok(b.centerVX > 0, 'normal contact should transfer some momentum to the heavy body');
  assert.ok(b.centerVX < 0.35, 'a 2-tier hit must not punt a 32-tier ball');
  assert.ok(peakEnergy < 1.02 * initialEnergy, 'collision must not spike energy');
  assert.ok(peakSpin < 9, 'off-center impact must not produce violent spin');
  assert.ok(crossingFrames <= 2 && crossingCount(a, b) === 0, 'the membranes must not remain crossed');
  console.log('Oblique impact', { energyRatio: peakEnergy / initialEnergy, peakSpin, crossingFrames });
}

{
  const world = new SoftBodyWorld({ left: -8, right: 8, floor: 8 }, tuning);
  const a = makeBody(world, 3, 8, -0.4, 0, 1);
  const b = makeBody(world, 4, 8, 0.4, 0, -1);
  let touched = false;
  for (let i = 0; i < 12; i++) {
    world.step(dt);
    touched ||= world.isPairTouching(a, b);
  }
  assert.ok(touched, 'equal-level impact should publish contact for the merge controller');
  a.merging = true;
  world.step(dt);
  assert.equal(world.isPairTouching(a, b), false, 'merging bodies should leave collision pairs');
  console.log('Merge contact publication passed');
}

{
  const world = new SoftBodyWorld({ left: -2.5, right: 2.5, floor: 7.15 });
  const a = makeBody(world, 1, 64, 0, 6.48, 0, 0, 40);
  const b = makeBody(world, 2, 2, 0.02, 6.33);
  const c = makeBody(world, 3, 16, 0.04, 2.8, 0.12, 6, 32);
  let peakSpin = 0;
  let restingPenetration = 0;
  for (let i = 0; i < 240; i++) {
    world.step(dt);
    peakSpin = Math.max(peakSpin, spin(a), spin(b), spin(c));
    if (i > 160) {
      assert.equal(crossingCount(a, b) + crossingCount(a, c) + crossingCount(b, c), 0);
      restingPenetration = Math.max(restingPenetration, world.stats.maxPenetration);
    }
  }
  const finalSpeed = Math.max(...[a, b, c].map(({ centerVX, centerVY }) => Math.hypot(centerVX, centerVY)));
  console.log('Loaded pile', { peakSpin, restingPenetration, finalSpeed });
  assert.ok(peakSpin < 8 && restingPenetration < 0.035);
}
