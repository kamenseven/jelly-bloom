import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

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
const { DEFAULT_TUNING, WATER_GAME } = await import('../src/softbody/SoftBodyConfig.ts');
const { innerWidth, floorY, cornerChamfer } = WATER_GAME.container;
const bounds = { left: -innerWidth / 2, right: innerWidth / 2, floor: floorY, ceiling: WATER_GAME.container.topY, chamfer: cornerChamfer };
const { fixedStep } = DEFAULT_TUNING;

function makeBody(world, id, value, x, y, vx = 0, vy = 0) {
  const level = getLevel(value);
  const body = new SoftBody({ id, level, x, y, radius: level.radius, nodeCount: world.tuning.nodes, vx, vy }, world.tuning);
  world.addBody(body);
  return body;
}

function contains(body, x, y) {
  let inside = false;
  for (let i = 0, j = body.n - 1; i < body.n; j = i++) {
    const dy = body.py[j] - body.py[i];
    if ((body.py[i] > y) !== (body.py[j] > y) && x < body.px[i] + (body.px[j] - body.px[i]) * (y - body.py[i]) / dy) inside = !inside;
  }
  return inside;
}

function overlapNodes(a, b) {
  let count = 0;
  for (let i = 0; i < a.n; i++) count += Number(contains(b, a.px[i], a.py[i]));
  for (let i = 0; i < b.n; i++) count += Number(contains(a, b.px[i], b.py[i]));
  return count;
}

function hasCrossing(a, b) {
  const cross = (x, y, u, v) => x * v - y * u;
  for (let i = 0; i < a.n; i++) {
    const next = (i + 1) % a.n;
    const ux = a.px[next] - a.px[i];
    const uy = a.py[next] - a.py[i];
    for (let j = 0; j < b.n; j++) {
      const end = (j + 1) % b.n;
      const vx = b.px[end] - b.px[j];
      const vy = b.py[end] - b.py[j];
      const denom = cross(ux, uy, vx, vy);
      if (Math.abs(denom) < 1e-9) continue;
      const dx = b.px[j] - a.px[i];
      const dy = b.py[j] - a.py[i];
      const t = cross(dx, dy, vx, vy) / denom;
      const s = cross(dx, dy, ux, uy) / denom;
      if (t > 0 && t < 1 && s > 0 && s < 1) return true;
    }
  }
  return false;
}

function kinetic(bodies) {
  return bodies.reduce((sum, body) => sum + body.vx.reduce((bodySum, vx, i) => bodySum + vx * vx + body.vy[i] ** 2, 0) / (body.n * body.inverseMass), 0);
}

const quiet = { ...DEFAULT_TUNING, gravity: 0, pressureAccel: 0, liquidShapeGain: 0 };
const cases = [
  { name: '256/512 offset crossing near the floor', a: [256, -2.12, 4.99], b: [512, -0.92, 5.91], tuning: quiet },
  { name: 'wall-pinned horizontal overlap', a: [2048, -1.5, 4], b: [4096, 1.21, 4], tuning: quiet },
  { name: 'concentric near floor', a: [2048, 0, 5.15], b: [4096, 0, 5.15], tuning: quiet },
  { name: 'crossing with both centroids outside', a: [2048, -1.22, 3.85], b: [4096, 1.06, 4.05], tuning: quiet },
  { name: 'settling under gravity', a: [2048, -1.45, 4.95], b: [4096, 1.15, 4.95], tuning: DEFAULT_TUNING },
  { name: 'mixed pile settling under gravity', a: [2048, -1.3, 4.8], b: [4096, 1.12, 5.06], tuning: DEFAULT_TUNING,
    extras: [[128, -2.07, 1.1, 1, 1], [32, 2.25, 1.45, -1, 4], [2, 0, 0.45, -0.5, 5]] },
];

const failures = [];
for (const { name, a: initA, b: initB, tuning, extras = [] } of cases) {
  const world = new SoftBodyWorld(bounds, tuning);
  const a = makeBody(world, 1, ...initA);
  const b = makeBody(world, 2, ...initB);
  const bodies = [a, b, ...extras.map((init, i) => makeBody(world, i + 3, ...init))];
  const started = overlapNodes(a, b);
  let lastCrossing = -1;
  let peakEnergy = 0;
  let peakAreaError = 0;
  let peakLargeAreaError = 0;
  let touched = false;
  let lastOverlap = -1;
  let residual = 0;
  for (let frame = 0; frame < 240; frame++) {
    world.step(fixedStep);
    touched ||= world.isPairTouching(a, b);
    peakEnergy = Math.max(peakEnergy, kinetic([a, b]));
    peakAreaError = Math.max(peakAreaError, world.stats.areaErrorMax);
    peakLargeAreaError = Math.max(peakLargeAreaError, Math.abs(a.areaError), Math.abs(b.areaError));
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        if (overlapNodes(bodies[i], bodies[j])) lastOverlap = frame;
        if (hasCrossing(bodies[i], bodies[j])) lastCrossing = frame;
      }
    }
    for (const body of bodies) {
      assert.ok(body.left >= bounds.left - 1e-5 && body.right <= bounds.right + 1e-5 &&
        body.top >= bounds.ceiling - 1e-5 && body.bottom <= bounds.floor + 1e-5, `${name}: wall escape`);
    }
    if (frame >= 180) residual = Math.max(residual, world.stats.maxPenetration);
  }
  console.log(name, { started, touched, lastOverlap, lastCrossing, peakEnergy, peakAreaError, peakLargeAreaError, residual });
  try {
    assert.ok(started > 4 && touched, `${name}: expected true membrane overlap and published contact`);
    assert.ok(lastOverlap < 40 && lastCrossing < 40, `${name}: overlap or segment crossing persisted until frame ${Math.max(lastOverlap, lastCrossing)}`);
    // Peak area error is transient while a tiny membrane is squeezed between
    // much larger ones; the large bodies themselves stay well below 2%.
    assert.ok(peakLargeAreaError < 0.02 && peakAreaError < 0.1, `${name}: excessive area change`);
    assert.ok(residual < 0.035, `${name}: residual penetration`);
    if (tuning === quiet) assert.ok(peakEnergy < 0.5, `${name}: repair injected kinetic energy`);
  } catch (error) {
    failures.push(error.message);
  }
}
assert.deepEqual(failures, []);
