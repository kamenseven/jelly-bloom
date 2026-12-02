import { SoftBody } from './SoftBody';
import { DEFAULT_TUNING, type SoftBodyTuning } from './SoftBodyConfig';
import { closestOnSegment, EdgeSpatialHash } from './SpatialHash';

export interface ContainerBounds {
  left: number;
  right: number;
  floor: number;
}

export interface BumperState {
  side: 'left' | 'right';
  y: number;
  radius: number;
  progress: number;
  enabled: boolean;
}

export interface SoftWorldStats {
  stepMs: number;
  detectMs: number;
  solveMs: number;
  wallMs: number;
  bodyContacts: number;
  candidateEdges: number;
  contacts: number;
  maxPenetration: number;
  areaErrorAvg: number;
  areaErrorMax: number;
  sleeping: number;
  queryPairs: number;
  maxCellEdges: number;
}

interface ContactScratch {
  x: number;
  y: number;
  t: number;
  dist: number;
}

const CONTACT_BUDGET = 1600;

/**
 * Fixed-step 2D soft-body world with XPBD membranes, area constraints,
 * node-edge membrane collisions and a node-only spatial hash broadphase.
 */
export class SoftBodyWorld {
  tuning: SoftBodyTuning;
  bounds: ContainerBounds;
  bodies: SoftBody[] = [];
  touchingPairs = new Set<number>();
  readonly bumpers: { left: BumperState; right: BumperState } = {
    left: { side: 'left', y: 3.05, radius: 0.58, progress: 0, enabled: false },
    right: { side: 'right', y: 3.05, radius: 0.58, progress: 0, enabled: false },
  };
  private bumperHitBodies = new Set<number>();
  /** Optional per-substep game forces. The lab leaves this unset. */
  bodyAcceleration?: (body: SoftBody) => { x: number; y: number } | undefined;
  private sideEntries = new Map<SoftBody, 'left' | 'right'>();

  addSideEntry(body: SoftBody, side: 'left' | 'right'): void {
    this.sideEntries.set(body, side);
    this.addBody(body);
  }
  readonly stats: SoftWorldStats = {
    stepMs: 0,
    detectMs: 0,
    solveMs: 0,
    wallMs: 0,
    bodyContacts: 0,
    candidateEdges: 0,
    contacts: 0,
    maxPenetration: 0,
    areaErrorAvg: 0,
    areaErrorMax: 0,
    sleeping: 0,
    queryPairs: 0,
    maxCellEdges: 0,
  };

  private edgeHash = new EdgeSpatialHash(0.36);
  private contactScratch: ContactScratch = { x: 0, y: 0, t: 0, dist: 0 };
  private nodeBody: number[] = [];
  private nodeIndex: number[] = [];
  private edgeBody: number[] = [];
  private edgeIndex: number[] = [];
  private contactCount = 0;
  private orientation: number[] = [];
  private packedBodyCount = 0;
  private stepPenetration = 0;
  private areaErrors: number[] = [];
  private pairBase = 100000;

  constructor(bounds: ContainerBounds, tuning: SoftBodyTuning = DEFAULT_TUNING) {
    this.bounds = { ...bounds };
    this.tuning = { ...tuning };
  }

  addBody(body: SoftBody): void {
    this.bodies.push(body);
  }

  removeBody(body: SoftBody): void {
    this.sideEntries.delete(body);
    const index = this.bodies.indexOf(body);
    if (index >= 0) this.bodies.splice(index, 1);
    this.touchingPairs.clear();
  }

  clear(): void {
    this.bodies.length = 0;
    this.sideEntries.clear();
    this.touchingPairs.clear();
    this.contactCount = 0;
    this.stats.contacts = 0;
  }

  enableBumpers(y: number, radius: number): void {
    this.bumpers.left.enabled = true;
    this.bumpers.right.enabled = true;
    this.bumpers.left.y = y;
    this.bumpers.right.y = y;
    this.bumpers.left.radius = radius;
    this.bumpers.right.radius = radius;
    this.resetBumpers();
  }

  resetBumpers(): void {
    this.bumpers.left.progress = 0;
    this.bumpers.right.progress = 0;
    this.bumperHitBodies.clear();
  }

  pairKey(a: SoftBody, b: SoftBody): number {
    return a.id < b.id ? a.id * this.pairBase + b.id : b.id * this.pairBase + a.id;
  }

  isPairTouching(a: SoftBody, b: SoftBody): boolean {
    return this.touchingPairs.has(this.pairKey(a, b));
  }

  /**
   * One fixed physics step. Public callers own the fixed-step accumulator so
   * gameplay and lab clocks behave identically.
   */
  step(dt: number): void {
    const t0 = performance.now();
    const substeps = Math.max(1, this.tuning.substeps);
    const subDt = dt / substeps;
    this.stepPenetration = 0;
    this.areaErrors.length = 0;
    this.touchingPairs.clear();
    this.contactCount = 0;
    let detectMs = 0;
    let solveMs = 0;
    let wallMs = 0;
    let bodyContacts = 0;
    let candidateEdges = 0;
    let totalContacts = 0;

    for (let sub = 0; sub < substeps; sub++) {
      this.bumperHitBodies.clear();
      for (let b = 0; b < this.bodies.length; b++) {
        const body = this.bodies[b];
        body.touched = false;
        const entry = this.sideEntries.get(body);
        const margin = this.tuning.wallMargin;
        if ((entry === 'left' && body.left >= this.bounds.left + margin) ||
            (entry === 'right' && body.right <= this.bounds.right - margin)) {
          this.sideEntries.delete(body);
        }
        const acceleration = this.bodyAcceleration?.(body);
        body.beginStep(subDt, this.tuning, acceleration?.x, acceleration?.y);
      }

      const detectStart = performance.now();
      this.buildBroadphaseAndContacts();
      detectMs += performance.now() - detectStart;
      candidateEdges += this.edgeHash.packedBodies.length;
      totalContacts = Math.max(totalContacts, this.contactCount);

      const solveStart = performance.now();
      // Dense piles need a little less constraint work per substep to keep the
      // mobile frame budget. Single-body lab tests still use the full setting.
      const activeIterations =
        this.bodies.length >= 16
          ? Math.min(4, this.tuning.iterations)
          : this.bodies.length >= 10
            ? Math.min(6, this.tuning.iterations)
            : this.tuning.iterations;
      for (let iter = 0; iter < activeIterations; iter++) {
        for (let b = 0; b < this.bodies.length; b++) {
          const body = this.bodies[b];
          if (body.merging) continue;
          body.solveStretch(subDt, this.tuning);
          body.solveBending(subDt, this.tuning);
          body.solveArea(subDt, this.tuning);
        }

        const wallStart = performance.now();
        this.solveWalls();
        wallMs += performance.now() - wallStart;

        const before = this.stepPenetration;
        this.solveBodyContacts();
        this.solveBumpers();
        bodyContacts += 0; // contacts counted once below
        if (iter === 0 && this.tuning.substeps === 1) {
          this.stats.bodyContacts = Math.max(this.stats.bodyContacts, this.stepPenetration > before ? 1 : 0);
        }

        for (let b = 0; b < this.bodies.length; b++) {
          const body = this.bodies[b];
          if (!body.merging) body.solveSelfCollision(this.tuning);
        }
      }
      solveMs += performance.now() - solveStart;
      // Measure residual (post-solve) penetration rather than the transient
      // overlap that triggered the first contact correction.
      this.measureResidualPenetration();

      for (let b = 0; b < this.bodies.length; b++) {
        const body = this.bodies[b];
        body.endStep(subDt, this.tuning);
        this.sanitizeBody(body);
        this.areaErrors.push(body.areaError);
      }
    }

    this.stats.stepMs = performance.now() - t0;
    this.stats.detectMs = detectMs;
    this.stats.solveMs = solveMs;
    this.stats.wallMs = wallMs;
    this.stats.bodyContacts = bodyContacts;
    this.stats.candidateEdges = candidateEdges;
    this.stats.contacts = totalContacts;
    this.stats.maxPenetration = this.stepPenetration;
    let avg = 0;
    let max = 0;
    let sleeping = 0;
    for (let i = 0; i < this.areaErrors.length; i++) {
      const err = Math.abs(this.areaErrors[i]);
      avg += err;
      if (err > max) max = err;
    }
    if (this.areaErrors.length) avg /= this.areaErrors.length;
    for (let i = 0; i < this.bodies.length; i++) {
      if (this.bodies[i].sleeping) sleeping++;
    }
    this.stats.areaErrorAvg = avg;
    this.stats.areaErrorMax = max;
    this.stats.sleeping = sleeping;
    this.stepPenetration = 0;
    void this.packedBodyCount;
  }

  private buildBroadphaseAndContacts(): void {
    this.edgeHash.clear();
    this.touchingPairs.clear();
    this.contactCount = 0;
    const count = this.bodies.length;
    this.orientation.length = count;

    for (let b = 0; b < count; b++) {
      const body = this.bodies[b];
      body.updateBounds();
      // All membranes are generated with the same winding. Never re-evaluate
      // this from a folded frame; a sign flip in edge normals pulls bodies
      // into each other instead of resolving a contact.
      this.orientation[b] = 1;
      const n = body.n;
      for (let e = 0; e < n; e++) {
        const j = (e + 1) % n;
        this.edgeHash.insert(
          body.px[e],
          body.py[e],
          body.px[j],
          body.py[j],
          b * 64 + e,
          this.tuning.contactMargin + 0.07,
        );
      }
    }

    const contactMargin = this.tuning.contactMargin;
    let queryPairs = 0;
    let maxCellEdges = 0;
    // Dense piles get a lighter collision sample (every second membrane node).
    // The internal XPBD solve still runs on all 32 nodes, and the spline keeps
    // the silhouette smooth; this only reduces redundant contact candidates.
    const nodeStride = count >= 14 ? 2 : 1;
    for (let b = 0; b < count; b++) {
      const body = this.bodies[b];
      if (body.merging) continue;
      for (let i = 0; i < body.n; i += nodeStride) {
        const list = this.edgeHash.query(body.px[i], body.py[i]);
        if (!list || list.length === 0) continue;
        queryPairs += list.length;
        if (list.length > maxCellEdges) maxCellEdges = list.length;
        for (let k = 0; k < list.length; k++) {
          const packed = list[k];
          const eb = packed >> 6;
          if (eb === b) continue;
          const other = this.bodies[eb];
          if (!other || other.merging) continue;
          const edge = packed & 63;
          const j = (edge + 1) % other.n;
          closestOnSegment(
            body.px[i],
            body.py[i],
            other.px[edge],
            other.py[edge],
            other.px[j],
            other.py[j],
            this.contactScratch,
          );
          const dist = this.contactScratch.dist;
          if (dist > 0.14) continue;
          const ex = other.px[j] - other.px[edge];
          const ey = other.py[j] - other.py[edge];
          const elen = Math.hypot(ex, ey);
          if (elen < 1e-8) continue;
          const orient = this.orientation[eb];
          const nx = (orient * ey) / elen;
          const ny = (orient * -ex) / elen;
          const signed =
            (body.px[i] - this.contactScratch.x) * nx +
            (body.py[i] - this.contactScratch.y) * ny;
          if (signed > contactMargin + 0.035) continue;
          if (signed >= 0 && dist > contactMargin + 0.035) continue;
          if (signed < 0 && dist > 0.11) continue;
          if (this.contactCount >= CONTACT_BUDGET) break;

          this.nodeBody[this.contactCount] = b;
          this.nodeIndex[this.contactCount] = i;
          this.edgeBody[this.contactCount] = eb;
          this.edgeIndex[this.contactCount] = edge;
          this.contactCount++;

          if (signed < contactMargin * 1.7) {
            this.touchingPairs.add(this.pairKey(body, other));
            body.touched = true;
            other.touched = true;
          }
        }
      }
    }
    this.stats.queryPairs = queryPairs;
    this.stats.maxCellEdges = maxCellEdges;
  }

  private solveWalls(): void {
    const { left, right, floor } = this.bounds;
    const margin = this.tuning.wallMargin;
    for (let b = 0; b < this.bodies.length; b++) {
      const body = this.bodies[b];
      if (body.merging) continue;
      for (let i = 0; i < body.n; i++) {
        let pen = 0;
        let side = false;
        let floorTouch = false;
        if (this.sideEntries.get(body) !== 'left' && body.px[i] < left + margin) {
          pen = left + margin - body.px[i];
          body.px[i] = left + margin;
          side = true;
        } else if (this.sideEntries.get(body) !== 'right' && body.px[i] > right - margin) {
          pen = body.px[i] - (right - margin);
          body.px[i] = right - margin;
          side = true;
        }
        if (body.py[i] > floor - margin) {
          const dy = body.py[i] - (floor - margin);
          body.py[i] = floor - margin;
          if (dy > pen) pen = dy;
          floorTouch = true;
        }
        if (pen > 0 || side || floorTouch) {
          body.contactMask[i] = 1;
          if (side) body.sideMask[i] = 1;
          if (floorTouch) body.floorMask[i] = 1;
          body.touched = true;
          if (pen > this.stepPenetration) this.stepPenetration = pen;
        }
      }
    }
  }

  /**
   * Last-resort numerical guard. In normal play this never fires (area error
   * is below 1%), but a pathological overlap must never poison the spatial
   * hash or escape into an infinite coordinate.
   */
  private sanitizeBody(body: SoftBody): void {
    let bad = !Number.isFinite(body.centerX) || !Number.isFinite(body.centerY);
    if (!bad) {
      bad =
        Math.abs(body.centerX) > 30 ||
        body.centerY < -30 ||
        body.centerY > 30 ||
        body.areaRatio < 0.08 ||
        body.areaRatio > 8;
    }
    for (let i = 0; i < body.n && !bad; i++) {
      if (!Number.isFinite(body.px[i]) || !Number.isFinite(body.py[i])) bad = true;
    }
    if (!bad) return;
    const x = Math.max(this.bounds.left + 0.4, Math.min(this.bounds.right - 0.4, Number.isFinite(body.centerX) ? body.centerX : 0));
    const y = Math.max(-1.5, Math.min(this.bounds.floor - body.radius - 0.05, Number.isFinite(body.centerY) ? body.centerY : this.bounds.floor - body.radius));
    body.reset(x, y, body.radius, body.level, 0, 0);
    body.popPhase = 0;
    body.readyAt = 0;
  }

  private measureResidualPenetration(): void {
    const { left, right, floor } = this.bounds;
    const wallMargin = this.tuning.wallMargin;
    let maxPen = 0;
    for (let b = 0; b < this.bodies.length; b++) {
      const body = this.bodies[b];
      if (body.merging) continue;
      for (let i = 0; i < body.n; i++) {
        let pen = 0;
        if (this.sideEntries.get(body) !== 'left' && body.px[i] < left + wallMargin) pen = left + wallMargin - body.px[i];
        else if (this.sideEntries.get(body) !== 'right' && body.px[i] > right - wallMargin) pen = body.px[i] - (right - wallMargin);
        if (body.py[i] > floor - wallMargin) {
          const floorPen = body.py[i] - (floor - wallMargin);
          if (floorPen > pen) pen = floorPen;
        }
        if (pen > maxPen) maxPen = pen;
      }
    }
    const scratch = this.contactScratch;
    for (let ci = 0; ci < this.contactCount; ci++) {
      const a = this.bodies[this.nodeBody[ci]];
      const b = this.bodies[this.edgeBody[ci]];
      if (!a || !b) continue;
      const ai = this.nodeIndex[ci];
      const bi = this.edgeIndex[ci];
      const bj = (bi + 1) % b.n;
      closestOnSegment(a.px[ai], a.py[ai], b.px[bi], b.py[bi], b.px[bj], b.py[bj], scratch);
      const ex = b.px[bj] - b.px[bi];
      const ey = b.py[bj] - b.py[bi];
      const elen = Math.hypot(ex, ey);
      if (elen < 1e-8) continue;
      const orient = this.orientation[this.edgeBody[ci]] || 1;
      const nx = (orient * ey) / elen;
      const ny = (orient * -ex) / elen;
      const signed = (a.px[ai] - scratch.x) * nx + (a.py[ai] - scratch.y) * ny;
      const pen = this.tuning.contactMargin - signed;
      if (pen > maxPen) maxPen = pen;
    }
    this.stepPenetration = Math.max(0, maxPen);
  }

  private solveBumpers(): void {
    const sides: BumperState[] = [this.bumpers.left, this.bumpers.right];
    for (let s = 0; s < 2; s++) {
      const bumper = sides[s];
      if (!bumper.enabled || bumper.progress >= 1) continue;
      const centerX =
        bumper.side === 'left'
          ? this.bounds.left - bumper.progress * bumper.radius
          : this.bounds.right + bumper.progress * bumper.radius;
      const reach = bumper.radius + this.tuning.wallMargin;
      for (let b = 0; b < this.bodies.length; b++) {
        const body = this.bodies[b];
        if (body.merging) continue;
        for (let i = 0; i < body.n; i++) {
          const dx = body.px[i] - centerX;
          const dy = body.py[i] - bumper.y;
          const dist = Math.hypot(dx, dy);
          if (dist >= reach || dist < 1e-8) continue;
          const nx = dx / dist;
          const ny = dy / dist;
          body.px[i] = centerX + nx * reach;
          body.py[i] = bumper.y + ny * reach;
          body.contactMask[i] = 1;
          body.touched = true;
          const inward = bumper.side === 'left' ? -body.vx[i] : body.vx[i];
          if (inward > 1.2 && !this.bumperHitBodies.has(body.id)) {
            this.bumperHitBodies.add(body.id);
            // Input is intentionally cumulative: it takes several solid hits
            // on one side to drive that bumper fully into the wall.
            bumper.progress = Math.min(1, bumper.progress + 0.045 + inward * 0.003);
          }
        }
      }
    }
  }

  private solveBodyContacts(): void {
    // Core no-overlap guard. Node-edge contacts are the detailed membrane
    // response, but if two fast balloons tunnel into coincident centres there
    // are no nearby boundary edges left to generate a contact. This very soft
    // whole-body separation only engages at pathological overlap and gives the
    // membrane solver a sane starting configuration again.
    for (let b = 0; b < this.bodies.length; b++) {
      this.bodies[b].updateCenter();
    }
    for (let a = 0; a < this.bodies.length; a++) {
      const first = this.bodies[a];
      if (first.merging) continue;
      for (let b = a + 1; b < this.bodies.length; b++) {
        const second = this.bodies[b];
        if (second.merging) continue;
        const dx = second.centerX - first.centerX;
        const dy = second.centerY - first.centerY;
        let dist = Math.hypot(dx, dy);
        const minDist = (first.radius + second.radius) * 0.78;
        if (dist >= minDist) continue;
        let nx = dx;
        let ny = dy;
        if (dist < 1e-5) {
          nx = Math.cos(first.id * 1.7 + second.id * 0.9);
          ny = Math.sin(first.id * 1.7 + second.id * 0.9);
          dist = 1;
        } else {
          nx /= dist;
          ny /= dist;
        }
        const push = Math.min(0.05, (minDist - dist) * 0.25);
        for (let i = 0; i < first.n; i++) {
          first.px[i] -= nx * push;
          first.py[i] -= ny * push;
        }
        for (let i = 0; i < second.n; i++) {
          second.px[i] += nx * push;
          second.py[i] += ny * push;
        }
        first.updateBounds();
        second.updateBounds();
        first.touched = true;
        second.touched = true;
        this.touchingPairs.add(this.pairKey(first, second));
      }
    }

    for (let ci = 0; ci < this.contactCount; ci++) {
      const ab = this.nodeBody[ci];
      const ai = this.nodeIndex[ci];
      const bb = this.edgeBody[ci];
      const bi = this.edgeIndex[ci];
      const a = this.bodies[ab];
      const b = this.bodies[bb];
      if (!a || !b || a.merging || b.merging) continue;
      const bj = (bi + 1) % b.n;
      closestOnSegment(
        a.px[ai],
        a.py[ai],
        b.px[bi],
        b.py[bi],
        b.px[bj],
        b.py[bj],
        this.contactScratch,
      );
      const ex = b.px[bj] - b.px[bi];
      const ey = b.py[bj] - b.py[bi];
      const elen = Math.hypot(ex, ey);
      if (elen < 1e-8) continue;
      const orient = this.orientation[bb] || 1;
      const nx = (orient * ey) / elen;
      const ny = (orient * -ex) / elen;
      const signed =
        (a.px[ai] - this.contactScratch.x) * nx +
        (a.py[ai] - this.contactScratch.y) * ny;
      if (signed > this.tuning.contactMargin) continue;
      const pen = Math.min(0.16, this.tuning.contactMargin - signed);
      if (pen <= 0) continue;
      const t = this.contactScratch.t;
      const denom = 1 + ((1 - t) * (1 - t) + t * t);
      const corr = pen / denom;
      a.px[ai] += nx * corr;
      a.py[ai] += ny * corr;
      b.px[bi] -= nx * corr * (1 - t);
      b.py[bi] -= ny * corr * (1 - t);
      b.px[bj] -= nx * corr * t;
      b.py[bj] -= ny * corr * t;
      a.contactMask[ai] = 1;
      b.contactMask[bi] = 1;
      b.contactMask[bj] = 1;
      a.touched = true;
      b.touched = true;
      if (pen > this.stepPenetration) this.stepPenetration = pen;
    }
  }

  /** Apply a radial impulse to every node of a body (for shake tool / lab). */
  impulseBody(body: SoftBody, ix: number, iy: number): void {
    body.applyImpulse(ix, iy);
    this.wakeNear(body);
  }

  wakeNear(body: SoftBody): void {
    for (let i = 0; i < this.bodies.length; i++) {
      const other = this.bodies[i];
      if (other === body) continue;
      const dx = other.centerX - body.centerX;
      const dy = other.centerY - body.centerY;
      const reach = other.radius + body.radius + 0.4;
      if (dx * dx + dy * dy < reach * reach) other.wake();
    }
  }

  resetStats(): void {
    this.stats.stepMs = 0;
    this.stats.detectMs = 0;
    this.stats.solveMs = 0;
    this.stats.wallMs = 0;
    this.stats.bodyContacts = 0;
    this.stats.contacts = 0;
    this.stats.maxPenetration = 0;
    this.stats.areaErrorAvg = 0;
    this.stats.areaErrorMax = 0;
    this.stats.queryPairs = 0;
    this.stats.maxCellEdges = 0;
  }
}
