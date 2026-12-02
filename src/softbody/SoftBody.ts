import type { JellyLevel } from '../config/levels';
import { clamp } from '../utils/colors';
import type { SoftBodyTuning } from './SoftBodyConfig';

export interface SoftBodyInit {
  id: number;
  level: JellyLevel;
  x: number;
  y: number;
  radius: number;
  nodeCount: number;
  vx?: number;
  vy?: number;
  seed?: number;
}

export interface SoftBodyMetrics {
  areaRatio: number;
  areaErrorPercent: number;
  maxPenetration: number;
  contacts: number;
  liquidMagnitude: number;
}

/**
 * A closed 2D water-balloon membrane simulated with XPBD.
 *
 * Internal constraints (edge length, bending and area) are solved by the body.
 * Wall/body contacts are injected by SoftBodyWorld between those passes.
 * The low-dimensional liquid proxy is integrated here because it needs the
 * membrane's bulk velocity.
 */
export class SoftBody {
  readonly id: number;
  readonly n: number;
  level: JellyLevel;
  levelValue: number;
  radius: number;
  readonly seed: number;

  px: Float32Array;
  py: Float32Array;
  ppx: Float32Array;
  ppy: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  contactMask: Uint8Array;
  floorMask: Uint8Array;
  sideMask: Uint8Array;

  private lambdaEdge: Float32Array;
  private lambdaBend: Float32Array;
  private lambdaArea = 0;

  readonly edgeRest: Float32Array;
  readonly bendRest: Float32Array;
  restArea = 0;
  area = 0;
  areaRatio = 1;
  areaError = 0;

  centerX = 0;
  centerY = 0;
  prevCenterX = 0;
  prevCenterY = 0;
  centerVX = 0;
  centerVY = 0;
  prevCenterVX = 0;
  prevCenterVY = 0;

  liquidX = 0;
  liquidY = 0;
  liquidVX = 0;
  liquidVY = 0;

  left = 0;
  right = 0;
  top = 0;
  bottom = 0;

  age = 0;
  alive = true;
  merging = false;
  readyAt = 0;
  spawnScale = 1;
  popPhase = 0;

  sleeping = false;
  sleepTimer = 0;
  contactThisStep = false;
  /** True when any surface contact was found this step (set by world). */
  touched = false;
  /** Optional gameplay bookkeeping. */
  lastMergeAt = -10;

  private rayScratchX = 0;
  private rayScratchY = 0;
  private maxNodeSpeedSq = 0;

  constructor(init: SoftBodyInit, tuning: SoftBodyTuning) {
    this.id = init.id;
    this.level = init.level;
    this.levelValue = init.level.value;
    this.radius = init.radius;
    this.seed = init.seed ?? init.id * 17.13 + init.radius * 41.7;
    this.n = Math.max(24, Math.min(48, Math.round(init.nodeCount)));
    this.px = new Float32Array(this.n);
    this.py = new Float32Array(this.n);
    this.ppx = new Float32Array(this.n);
    this.ppy = new Float32Array(this.n);
    this.vx = new Float32Array(this.n);
    this.vy = new Float32Array(this.n);
    this.contactMask = new Uint8Array(this.n);
    this.floorMask = new Uint8Array(this.n);
    this.sideMask = new Uint8Array(this.n);
    this.lambdaEdge = new Float32Array(this.n);
    this.lambdaBend = new Float32Array(this.n);
    this.edgeRest = new Float32Array(this.n);
    this.bendRest = new Float32Array(this.n);

    this.reset(init.x, init.y, init.radius, init.level, init.vx ?? 0, init.vy ?? 0);
    this.spawnScale = 1;
    this.age = 0;
    this.alive = true;
    this.merging = false;
    this.readyAt = 0;
    this.sleeping = false;
    this.sleepTimer = 0;
    this.popPhase = 1;
    this.lastMergeAt = -10;
    // Silence an unused tuning read in strict builds while making the
    // dependency explicit for future per-body parameters.
    void tuning;
  }

  reset(
    x: number,
    y: number,
    radius: number,
    level: JellyLevel,
    vx = 0,
    vy = 0,
  ): void {
    this.level = level;
    this.levelValue = level.value;
    this.radius = radius;
    this.centerX = x;
    this.centerY = y;
    this.prevCenterX = x;
    this.prevCenterY = y;
    this.centerVX = vx;
    this.centerVY = vy;
    this.prevCenterVX = vx;
    this.prevCenterVY = vy;
    this.liquidX = 0;
    this.liquidY = 0;
    this.liquidVX = 0;
    this.liquidVY = 0;
    this.age = 0;
    this.alive = true;
    this.merging = false;
    this.sleeping = false;
    this.sleepTimer = 0;
    this.areaRatio = 1;
    this.areaError = 0;
    this.spawnScale = 1;
    this.popPhase = 1;
    this.lambdaArea = 0;
    this.lambdaEdge.fill(0);
    this.lambdaBend.fill(0);
    this.contactMask.fill(0);
    this.floorMask.fill(0);
    this.sideMask.fill(0);

    const phase = this.seed % (Math.PI * 2);
    for (let i = 0; i < this.n; i++) {
      const a = (i / this.n) * Math.PI * 2 + phase;
      // A barely-organic rest outline avoids a mathematically perfect circle
      // locking into a visible polygon.
      const organic =
        1 +
        Math.sin(a * 3 + this.seed) * 0.007 +
        Math.cos(a * 5 - this.seed * 0.7) * 0.004;
      this.px[i] = x + Math.cos(a) * radius * organic;
      this.py[i] = y + Math.sin(a) * radius * organic;
      this.ppx[i] = this.px[i];
      this.ppy[i] = this.py[i];
      this.vx[i] = vx;
      this.vy[i] = vy;
    }

    this.measureEdgeRests();
    this.computeArea();
    this.restArea = this.area;
    this.updateBounds();
    this.updateCenter();
  }

  private measureEdgeRests(): void {
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n;
      this.edgeRest[i] = Math.hypot(this.px[j] - this.px[i], this.py[j] - this.py[i]);
      const k = (i + 2) % this.n;
      this.bendRest[i] = Math.hypot(this.px[k] - this.px[i], this.py[k] - this.py[i]);
    }
  }

  beginStep(dt: number, tuning: SoftBodyTuning): void {
    this.age += dt;
    this.lambdaArea = 0;
    this.lambdaEdge.fill(0);
    this.lambdaBend.fill(0);
    this.contactMask.fill(0);
    this.floorMask.fill(0);
    this.sideMask.fill(0);
    this.contactThisStep = false;
    this.prevCenterX = this.centerX;
    this.prevCenterY = this.centerY;

    const damping = Math.exp(-tuning.airDamping);
    const g = tuning.gravity * dt;
    for (let i = 0; i < this.n; i++) {
      this.ppx[i] = this.px[i];
      this.ppy[i] = this.py[i];
      this.vx[i] *= damping;
      this.vy[i] *= damping;
      this.vy[i] += g;
    }

    const pressure = tuning.pressureAccel * dt;
    if (pressure > 0) {
      // Winding is fixed at construction. Recomputing the sign from a
      // temporarily folded contour would flip pressure and destabilise it.
      const orientation = 1;
      // Edge-distributed pressure: sum(normal * edgeLength) over a closed
      // polygon is zero, so this cannot inject net linear momentum.
      for (let i = 0; i < this.n; i++) {
        const j = (i + 1) % this.n;
        const dx = this.px[j] - this.px[i];
        const dy = this.py[j] - this.py[i];
        const len = Math.hypot(dx, dy);
        if (len < 1e-8) continue;
        const fx = (orientation * dy / len) * pressure * len * 0.5;
        const fy = (orientation * -dx / len) * pressure * len * 0.5;
        this.vx[i] += fx;
        this.vy[i] += fy;
        this.vx[j] += fx;
        this.vy[j] += fy;
      }
    }

    for (let i = 0; i < this.n; i++) {
      const speedSq = this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i];
      if (speedSq > tuning.maxNodeSpeed * tuning.maxNodeSpeed) {
        const scale = tuning.maxNodeSpeed / Math.sqrt(speedSq);
        this.vx[i] *= scale;
        this.vy[i] *= scale;
      }
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
    }
    this.updateCenter();
    this.applyLiquidPressure(tuning);
    this.updateBounds();
  }

  /**
   * The liquid proxy changes the shape through a zero-first-order-area dipole:
   * nodes facing the offset bulge outward, opposite nodes recede, and the
   * global area constraint redistributes the rest. This is what makes the
   * membrane lag behind a stopping body instead of just looking wobbly.
   */
  private applyLiquidPressure(tuning: SoftBodyTuning): void {
    const qx = this.liquidX;
    const qy = this.liquidY + this.radius * tuning.liquidSag;
    if (qx * qx + qy * qy < 1e-10) return;
    const maxLocal = this.radius * 0.16;
    const gain = tuning.liquidShapeGain;
    const cx = this.centerX;
    const cy = this.centerY;
    let shiftX = 0;
    let shiftY = 0;
    for (let i = 0; i < this.n; i++) {
      const dx = this.px[i] - cx;
      const dy = this.py[i] - cy;
      const len = Math.hypot(dx, dy) || 1;
      const nx = dx / len;
      const ny = dy / len;
      let bulge = (qx * nx + qy * ny) * gain;
      if (bulge > maxLocal) bulge = maxLocal;
      else if (bulge < -maxLocal) bulge = -maxLocal;
      const ddx = nx * bulge;
      const ddy = ny * bulge;
      this.px[i] += ddx;
      this.py[i] += ddy;
      shiftX += ddx;
      shiftY += ddy;
    }
    // A radial dipole has a non-zero mean (q/2): remove it so internal liquid
    // motion deforms the membrane without teleporting the whole balloon.
    shiftX /= this.n;
    shiftY /= this.n;
    for (let i = 0; i < this.n; i++) {
      this.px[i] -= shiftX;
      this.py[i] -= shiftY;
    }
  }

  solveStretch(dt: number, tuning: SoftBodyTuning): void {
    const alpha = tuning.stretchCompliance / (dt * dt);
    const lambda = this.lambdaEdge;
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n;
      const dx = this.px[j] - this.px[i];
      const dy = this.py[j] - this.py[i];
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-8) continue;
      const c = dist - this.edgeRest[i];
      const dLambda = (-c - alpha * lambda[i]) / (2 + alpha);
      lambda[i] += dLambda;
      const nx = dx / dist;
      const ny = dy / dist;
      this.px[i] -= dLambda * nx;
      this.py[i] -= dLambda * ny;
      this.px[j] += dLambda * nx;
      this.py[j] += dLambda * ny;
    }
  }

  solveBending(dt: number, tuning: SoftBodyTuning): void {
    const alpha = tuning.bendingCompliance / (dt * dt);
    const lambda = this.lambdaBend;
    for (let i = 0; i < this.n; i++) {
      const j = (i + 2) % this.n;
      const dx = this.px[j] - this.px[i];
      const dy = this.py[j] - this.py[i];
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-8) continue;
      const c = dist - this.bendRest[i];
      const dLambda = (-c - alpha * lambda[i]) / (2 + alpha);
      lambda[i] += dLambda;
      const nx = dx / dist;
      const ny = dy / dist;
      this.px[i] -= dLambda * nx;
      this.py[i] -= dLambda * ny;
      this.px[j] += dLambda * nx;
      this.py[j] += dLambda * ny;
    }
  }

  solveArea(dt: number, tuning: SoftBodyTuning): void {
    let twice = 0;
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n;
      twice += this.px[i] * this.py[j] - this.px[j] * this.py[i];
    }
    const signed = twice * 0.5;
    // A contour that has momentarily folded inside-out cannot be fixed by
    // reversing the gradient (that injects a huge, discontinuous impulse).
    // Keep the original winding and simply skip the area pass while degenerate;
    // stretch, bending and self-collision recover the simple closed loop.
    if (signed < this.restArea * 0.08) return;
    const c = signed - this.restArea;
    const alpha = tuning.areaCompliance / (dt * dt);

    let denom = 0;
    for (let i = 0; i < this.n; i++) {
      const next = (i + 1) % this.n;
      const prev = (i - 1 + this.n) % this.n;
      const gx = 0.5 * (this.py[next] - this.py[prev]);
      const gy = 0.5 * (this.px[prev] - this.px[next]);
      denom += gx * gx + gy * gy;
    }
    if (denom < 1e-8) return;
    const dLambda = (-c - alpha * this.lambdaArea) / (denom + alpha);
    this.lambdaArea += dLambda;
    for (let i = 0; i < this.n; i++) {
      const next = (i + 1) % this.n;
      const prev = (i - 1 + this.n) % this.n;
      const gx = 0.5 * (this.py[next] - this.py[prev]);
      const gy = 0.5 * (this.px[prev] - this.px[next]);
      this.px[i] += gx * dLambda;
      this.py[i] += gy * dLambda;
    }
  }

  /** Cheap self-collision guard for extremely squashed balloons. */
  solveSelfCollision(tuning: SoftBodyTuning): void {
    const minDist = tuning.selfCollisionDistance;
    const minSq = minDist * minDist;
    for (let i = 0; i < this.n; i++) {
      const jStart = i + 3;
      for (let j = jStart; j < this.n; j++) {
        if (i === 0 && j === this.n - 2) continue;
        if (i === 0 && j === this.n - 3) continue;
        if (i === 1 && j === this.n - 1) continue;
        const dx = this.px[j] - this.px[i];
        const dy = this.py[j] - this.py[i];
        const dsq = dx * dx + dy * dy;
        if (dsq >= minSq || dsq < 1e-12) continue;
        const dist = Math.sqrt(dsq);
        const pen = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const ny = dy / dist;
        this.px[i] -= nx * pen;
        this.py[i] -= ny * pen;
        this.px[j] += nx * pen;
        this.py[j] += ny * pen;
      }
    }
    // A balloon that folds over itself can cross two non-adjacent edges even
    // when every node pair is still separated. This tiny intersection guard
    // keeps the closed contour simple under extreme kneading.
    for (let i = 0; i < this.n; i++) {
      const i2 = (i + 1) % this.n;
      const ax = this.px[i];
      const ay = this.py[i];
      const bx = this.px[i2];
      const by = this.py[i2];
      for (let j = i + 3; j < this.n; j++) {
        if (i === 0 && j === this.n - 2) continue;
        if (i === 0 && j === this.n - 1) continue;
        if (i === 1 && j === this.n - 1) continue;
        const j2 = (j + 1) % this.n;
        if (j2 === i) continue;
        const cx = this.px[j];
        const cy = this.py[j];
        const dx = this.px[j2];
        const dy = this.py[j2];
        const denom = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
        if (Math.abs(denom) < 1e-10) continue;
        const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / denom;
        const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / denom;
        if (t <= 0.02 || t >= 0.98 || u <= 0.02 || u >= 0.98) continue;
        // Push the two crossing segments apart along their average outward
        // normal. The correction is deliberately tiny; it is repeated by the
        // XPBD iterations and only prevents tangles, not legitimate dents.
        const abx = bx - ax;
        const aby = by - ay;
        const cdx = dx - cx;
        const cdy = dy - cy;
        let nx = -aby;
        let ny = abx;
        const nlen = Math.hypot(nx, ny) || 1;
        nx /= nlen;
        ny /= nlen;
        const sign =
          (cx - ax) * nx + (cy - ay) * ny > 0 ? -1 : 1;
        const push = 0.004;
        this.px[i] += nx * push * sign;
        this.py[i] += ny * push * sign;
        this.px[i2] += nx * push * sign;
        this.py[i2] += ny * push * sign;
        this.px[j] -= nx * push * sign;
        this.py[j] -= ny * push * sign;
        this.px[j2] -= nx * push * sign;
        this.py[j2] -= ny * push * sign;
      }
    }
  }

  endStep(dt: number, tuning: SoftBodyTuning): void {
    const invDt = 1 / dt;
    const air = Math.exp(-tuning.airDamping * 3.0);
    // A body in contact should lose a little bulk kinetic energy every step.
    // This is uniform damping (unlike tangential node friction), so it cannot
    // make the balloon "walk" sideways.
    const bulkDamping = this.touched ? 0.955 : 0.998;
    let maxSpeedSq = 0;
    for (let i = 0; i < this.n; i++) {
      let vx = (this.px[i] - this.ppx[i]) * invDt;
      let vy = (this.py[i] - this.ppy[i]) * invDt;
      vx *= air * bulkDamping;
      vy *= air * bulkDamping;
      if (this.contactMask[i]) {
        const damp = 1 - tuning.contactDamping;
        vx *= damp;
        vy *= damp;
      }
      // Coulomb-ish floor/wall friction. A water balloon that lands should
      // settle near the drop point instead of skating across a frictionless
      // floor; normal contact keeps its own damping.
      if (this.floorMask[i]) vx *= 1 - tuning.floorFriction;
      if (this.sideMask[i]) vy *= 1 - tuning.floorFriction;
      const speedSq = vx * vx + vy * vy;
      if (speedSq > tuning.maxNodeSpeed * tuning.maxNodeSpeed) {
        const scale = tuning.maxNodeSpeed / Math.sqrt(speedSq);
        vx *= scale;
        vy *= scale;
      }
      this.vx[i] = vx;
      this.vy[i] = vy;
      if (speedSq > maxSpeedSq) maxSpeedSq = speedSq;
    }
    this.maxNodeSpeedSq = maxSpeedSq;

    this.updateCenter();
    this.centerVX = (this.centerX - this.prevCenterX) * invDt;
    this.centerVY = (this.centerY - this.prevCenterY) * invDt;

    // Only *contact/constraint* impulses should slosh the liquid. A supported
    // balloon sees a tiny +g cancellation every step and a free-falling one
    // accelerates with gravity; both would otherwise pump the liquid to its
    // clamp. Use a dead zone and only read the velocity jump on contact.
    const dvx = this.centerVX - this.prevCenterVX;
    const dvyRaw = this.centerVY - this.prevCenterVY;
    if (this.touched) {
      const dead = 0.38;
      if (Math.abs(dvx) > dead) this.liquidVX -= dvx * tuning.liquidInertiaGain;
      if (Math.abs(dvyRaw) > dead * 1.8) {
        const dvy = dvyRaw - tuning.gravity * dt;
        this.liquidVY -= dvy * tuning.liquidInertiaGain;
      }
    }

    this.liquidVX += (-tuning.liquidStiffness * this.liquidX - tuning.liquidDamping * this.liquidVX) * dt;
    this.liquidVY += (-tuning.liquidStiffness * this.liquidY - tuning.liquidDamping * this.liquidVY) * dt;
    this.liquidX += this.liquidVX * dt;
    this.liquidY += this.liquidVY * dt;

    const maxOffset = tuning.liquidMaxOffset * this.radius;
    const qLen = Math.hypot(this.liquidX, this.liquidY);
    if (qLen > maxOffset) {
      const scale = maxOffset / qLen;
      this.liquidX *= scale;
      this.liquidY *= scale;
      this.liquidVX *= 0.72;
      this.liquidVY *= 0.72;
    }

    this.prevCenterVX = this.centerVX;
    this.prevCenterVY = this.centerVY;

    this.computeArea();
    this.areaRatio = this.restArea > 1e-8 ? this.area / this.restArea : 1;
    this.areaError = this.areaRatio - 1;
    this.updateBounds();

    if (this.age > 0.8 && !this.touched) {
      const speedSq = this.centerVX * this.centerVX + this.centerVY * this.centerVY;
      if (speedSq < 0.0025 && this.maxNodeSpeedSq < 0.02 && Math.abs(this.areaError) < 0.02) {
        this.sleepTimer += dt;
      } else {
        this.sleepTimer = 0;
      }
    } else {
      this.sleepTimer = 0;
    }
    this.sleeping = this.sleepTimer > 0.65;
  }

  updateCenter(): void {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < this.n; i++) {
      sx += this.px[i];
      sy += this.py[i];
    }
    this.centerX = sx / this.n;
    this.centerY = sy / this.n;
  }

  computeArea(): void {
    let twice = 0;
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n;
      twice += this.px[i] * this.py[j] - this.px[j] * this.py[i];
    }
    this.area = Math.abs(twice * 0.5);
  }

  updateBounds(): void {
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (let i = 0; i < this.n; i++) {
      if (this.px[i] < left) left = this.px[i];
      if (this.px[i] > right) right = this.px[i];
      if (this.py[i] < top) top = this.py[i];
      if (this.py[i] > bottom) bottom = this.py[i];
    }
    this.left = left;
    this.right = right;
    this.top = top;
    this.bottom = bottom;
  }

  /** Signed area orientation used for edge normals. */
  signedArea(): number {
    let twice = 0;
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n;
      twice += this.px[i] * this.py[j] - this.px[j] * this.py[i];
    }
    return twice * 0.5;
  }

  applyImpulse(dx: number, dy: number): void {
    for (let i = 0; i < this.n; i++) {
      this.vx[i] += dx;
      this.vy[i] += dy;
    }
    this.sleeping = false;
    this.sleepTimer = 0;
  }

  applyVelocity(dx: number, dy: number): void {
    for (let i = 0; i < this.n; i++) {
      this.vx[i] += dx;
      this.vy[i] += dy;
    }
    this.sleeping = false;
    this.sleepTimer = 0;
  }

  wake(): void {
    this.sleeping = false;
    this.sleepTimer = 0;
  }

  /** Fraction of liquid offset relative to radius, for debug + visuals. */
  getLiquidRatio(): number {
    if (this.radius < 1e-6) return 0;
    return Math.hypot(this.liquidX, this.liquidY) / this.radius;
  }

  applyLocalPress(
    x: number,
    y: number,
    radius: number,
    strength: number,
    pushTowardCenter = true,
  ): number {
    let affected = 0;
    const r2 = radius * radius;
    for (let i = 0; i < this.n; i++) {
      const dx = this.px[i] - x;
      const dy = this.py[i] - y;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      affected++;
      let nx = dx;
      let ny = dy;
      const len = Math.hypot(nx, ny) || 1;
      if (pushTowardCenter) {
        nx = this.centerX - this.px[i];
        ny = this.centerY - this.py[i];
      }
      const nLen = Math.hypot(nx, ny) || 1;
      const falloff = 1 - d2 / r2;
      const impulse = strength * falloff * 0.06;
      this.vx[i] += (nx / nLen) * impulse;
      this.vy[i] += (ny / nLen) * impulse;
    }
    if (affected > 0) this.wake();
    return affected;
  }

  metrics(): SoftBodyMetrics {
    return {
      areaRatio: this.areaRatio,
      areaErrorPercent: this.areaError * 100,
      maxPenetration: 0,
      contacts: 0,
      liquidMagnitude: this.getLiquidRatio(),
    };
  }
}
