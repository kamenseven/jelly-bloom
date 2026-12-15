import { SoftBody } from './SoftBody';
import { DEFAULT_TUNING, type SoftBodyTuning } from './SoftBodyConfig';
import { closestOnSegment, EdgeSpatialHash } from './SpatialHash';

export interface ContainerBounds {
  left: number;
  right: number;
  floor: number;
  ceiling?: number;
  chamfer?: number;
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
  nx: number;
  ny: number;
}

const CONTACT_BUDGET = 1600;
const MAX_RECOVERY_PER_PASS = 0.045;
const MAX_CONTACT_MASS_RATIO = 32;
const MAX_LARGE_RECOVERY_PASS = 0.18;
const SMALL_CONTACT_RADIUS = 0.5;
const SQUEEZE_RADIUS_RATIO = 2.5;
const SQUEEZE_CONTACT_SKIN = 0.028;
const SQUEEZE_TRANSFER_SPEED = 2.4;

function isSqueezePair(small: SoftBody, large: SoftBody): boolean {
  return small.radius <= SMALL_CONTACT_RADIUS && large.radius >= small.radius * SQUEEZE_RADIUS_RATIO;
}

function squeezeSkin(a: SoftBody, b: SoftBody): number {
  return isSqueezePair(a, b) || isSqueezePair(b, a) ? SQUEEZE_CONTACT_SKIN : 0;
}
interface RecoveryPair {
  a: SoftBody;
  b: SoftBody;
  nx: number;
  ny: number;
  active?: boolean;
}

function projectionDepth(a: SoftBody, b: SoftBody, nx: number, ny: number): number {
  let lead = -Infinity;
  let trail = Infinity;
  for (let i = 0; i < a.n; i++) lead = Math.max(lead, a.px[i] * nx + a.py[i] * ny);
  for (let i = 0; i < b.n; i++) trail = Math.min(trail, b.px[i] * nx + b.py[i] * ny);
  return lead - trail;
}

function containsPoint(body: SoftBody, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = body.n - 1; i < body.n; j = i++) {
    const yi = body.py[i];
    const yj = body.py[j];
    if ((yi > y) !== (yj > y) && x < body.px[i] + (body.px[j] - body.px[i]) * (y - yi) / (yj - yi)) {
      inside = !inside;
    }
  }
  return inside;
}

/** Monotone-chain hull of the live membrane, returned as body node indices. */
function convexHullIndices(body: SoftBody): number[] {
  const order = Array.from({ length: body.n }, (_, i) => i).sort((a, b) => {
    const dx = body.px[a] - body.px[b];
    return dx !== 0 ? dx : body.py[a] - body.py[b];
  });
  const cross = (o: number, a: number, b: number): number =>
    (body.px[a] - body.px[o]) * (body.py[b] - body.py[o]) -
    (body.py[a] - body.py[o]) * (body.px[b] - body.px[o]);
  const lower: number[] = [];
  for (const index of order) {
    while (lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], index) <= 0) lower.pop();
    lower.push(index);
  }
  const upper: number[] = [];
  for (let k = order.length - 1; k >= 0; k--) {
    const index = order[k];
    while (upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], index) <= 0) upper.pop();
    upper.push(index);
  }
  lower.pop();
  upper.pop();
  return lower.length ? lower.concat(upper) : order;
}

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
    left: { side: 'left', y: 2.7, radius: 0.58, progress: 0, enabled: false },
    right: { side: 'right', y: 2.7, radius: 0.58, progress: 0, enabled: false },
  };
  private bumperContactSides = new Set<'left' | 'right'>();
  private bumperContactSpeeds: { left: number; right: number } = { left: 0, right: 0 };
  /** Optional per-substep game forces. The lab leaves this unset. */
  bodyAcceleration?: (body: SoftBody, dt: number, entering: boolean) => { x: number; y: number } | undefined;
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
  private contactScratch: ContactScratch = { x: 0, y: 0, t: 0, dist: 0, nx: 0, ny: 0 };
  private nodeBody: number[] = [];
  private nodeIndex: number[] = [];
  private edgeBody: number[] = [];
  private edgeIndex: number[] = [];
  private contactCount = 0;
  private readonly squeezedBodies = new Set<SoftBody>();
  private readonly blockedGapNormals = new Map<SoftBody, { x: number; y: number }>();

  private markSqueeze(a: SoftBody, b: SoftBody): void {
    if (isSqueezePair(a, b)) this.squeezedBodies.add(a);
    if (isSqueezePair(b, a)) this.squeezedBodies.add(b);
  }
  private nearestEdge: number[] = [];
  private nearestDistance: number[] = [];
  private recoveryPairs = new Map<number, RecoveryPair>();
  /** Optional position constraint for game-controlled bodies, applied before walls. */
  constrainBody?: (body: SoftBody) => void;
  constrainVelocity?: (body: SoftBody) => void;
  verticalCenterRange?: (body: SoftBody) => { min: number; max: number } | undefined;
  /** Return false for driven objects (for example waiting supply balls) that must stay responsive. */
  canSleep?: (body: SoftBody) => boolean;
  private stepPenetration = 0;
  private areaErrors: number[] = [];
  private pairBase = 100000;

  constructor(bounds: ContainerBounds, tuning: SoftBodyTuning = DEFAULT_TUNING) {
    this.bounds = { ...bounds };
    this.tuning = { ...tuning };
  }

  captureFrame() {
    return {
      bounds: { ...this.bounds }, tuning: { ...this.tuning },
      bumpers: { left: { ...this.bumpers.left }, right: { ...this.bumpers.right } },
      bodies: this.bodies.map((body) => body.captureFrame()),
      sideEntries: Array.from(this.sideEntries, ([body, side]) => ({ id: body.id, side })),
      recoveryPairs: Array.from(this.recoveryPairs.values(), ({ a, b, ...state }) => ({ ...state, a: a.id, b: b.id })),
    };
  }

  restoreFrame(frame: ReturnType<SoftBodyWorld['captureFrame']>, bodies: SoftBody[]): void {
    this.clear();
    this.bounds = { ...frame.bounds };
    this.tuning = { ...frame.tuning };
    Object.assign(this.bumpers.left, frame.bumpers.left);
    Object.assign(this.bumpers.right, frame.bumpers.right);
    this.bodies.push(...bodies);
    const byId = new Map(bodies.map(body => [body.id, body]));
    for (const { id, side } of frame.sideEntries) {
      const body = byId.get(id);
      if (body) this.sideEntries.set(body, side);
    }
    for (const { a: idA, b: idB, ...state } of frame.recoveryPairs) {
      const a = byId.get(idA);
      const b = byId.get(idB);
      if (a && b) this.recoveryPairs.set(this.pairKey(a, b), { ...state, a, b });
    }
  }

  addBody(body: SoftBody): void {
    this.bodies.push(body);
  }

  removeBody(body: SoftBody): void {
    this.sideEntries.delete(body);
    const index = this.bodies.indexOf(body);
    if (index >= 0) this.bodies.splice(index, 1);
    this.touchingPairs.clear();
    this.recoveryPairs.clear();
  }

  clear(): void {
    this.bodies.length = 0;
    this.sideEntries.clear();
    this.touchingPairs.clear();
    this.recoveryPairs.clear();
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
    this.bumperContactSides.clear();
  }

  pairKey(a: SoftBody, b: SoftBody): number {
    return a.id < b.id ? a.id * this.pairBase + b.id : b.id * this.pairBase + a.id;
  }

  isPairTouching(a: SoftBody, b: SoftBody): boolean {
    return this.touchingPairs.has(this.pairKey(a, b));
  }

  /** Wake resting bodies that an awake neighbour can reach this substep. */
  private wakeSleepingBodies(subDt: number): void {
    if (this.canSleep) {
      for (const body of this.bodies) {
        if (body.sleeping && !this.canSleep(body)) body.wake();
      }
    }
    const skin = this.tuning.contactMargin + 0.02;
    let changed = true;
    while (changed) {
      changed = false;
      for (let a = 0; a < this.bodies.length; a++) {
        const first = this.bodies[a];
        if (first.merging) continue;
        for (let b = a + 1; b < this.bodies.length; b++) {
          const second = this.bodies[b];
          if (second.merging || first.sleeping === second.sleeping) continue;
          const awake = first.sleeping ? second : first;
          const sleeper = first.sleeping ? first : second;
          const reach = skin + awake.maxNodeSpeed * subDt;
          if (awake.right + reach < sleeper.left || awake.left - reach > sleeper.right ||
              awake.bottom + reach < sleeper.top || awake.top - reach > sleeper.bottom) continue;
          // A proximity wake must reset the timer. Otherwise the body wakes
          // for one substep and immediately falls asleep again, producing a
          // sleep/wake flicker that can destabilise a resting pile.
          sleeper.wake();
          changed = true;
        }
      }
    }
  }

  wakeAll(): void {
    for (const body of this.bodies) body.wake();
  }

  /**
   * Sleep whole contact components together. Sleeping one body of a resting
   * cluster while a neighbour is still awake makes it wake and re-sleep every
   * substep, freezing support intermittently and destabilising the pile.
   */
  private updateSleepClusters(): void {
    const count = this.bodies.length;
    const parent = Array.from({ length: count }, (_, i) => i);
    const find = (x: number): number => {
      let root = x;
      while (parent[root] !== root) root = parent[root];
      while (parent[x] !== x) {
        const next = parent[x];
        parent[x] = root;
        x = next;
      }
      return root;
    };
    const union = (a: number, b: number): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };
    const skin = this.tuning.contactMargin + 0.03;
    for (let a = 0; a < count; a++) {
      const first = this.bodies[a];
      if (first.merging) continue;
      for (let b = a + 1; b < count; b++) {
        const second = this.bodies[b];
        if (second.merging) continue;
        if (first.right + skin < second.left || second.right + skin < first.left ||
            first.bottom + skin < second.top || second.bottom + skin < first.top) continue;
        union(a, b);
      }
    }
    const ready = new Map<number, boolean>();
    for (let i = 0; i < count; i++) {
      const body = this.bodies[i];
      if (body.merging) continue;
      const root = find(i);
      const calm = body.sleepTimer > 0.65 && (this.canSleep?.(body) ?? true);
      ready.set(root, (ready.get(root) ?? true) && calm);
    }
    for (let i = 0; i < count; i++) {
      const body = this.bodies[i];
      body.sleeping = !body.merging && (ready.get(find(i)) ?? false);
    }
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
      this.bumperContactSides.clear();
      this.bumperContactSpeeds = { left: 0, right: 0 };
      this.squeezedBodies.clear();
      this.blockedGapNormals.clear();
      this.wakeSleepingBodies(subDt);
      for (const body of this.bodies) if (body.sleeping) body.freezeForSleep();
      for (let b = 0; b < this.bodies.length; b++) {
        const body = this.bodies[b];
        if (body.sleeping) continue;
        body.touched = false;
        const entry = this.sideEntries.get(body);
        const margin = this.tuning.wallMargin;
        if ((entry === 'left' && body.left >= this.bounds.left + margin) ||
            (entry === 'right' && body.right <= this.bounds.right - margin)) {
          this.sideEntries.delete(body);
        }
        this.constrainVelocity?.(body);
        const entering = this.sideEntries.has(body);
        const acceleration = this.bodyAcceleration?.(body, subDt, entering);
        // Keep the configured entry speed while crossing the wall opening.
        const airDamping = entering ? 0 : this.tuning.airDamping;
        body.beginStep(subDt, this.tuning, acceleration?.x, acceleration?.y, airDamping);
      }

      const detectStart = performance.now();
      this.findRecoveryPairs();
      this.solveLargeBodyRecovery(true);
      this.buildBroadphaseAndContacts();
      detectMs += performance.now() - detectStart;
      candidateEdges += this.edgeHash.packedBodies.length;
      totalContacts = Math.max(totalContacts, this.contactCount);

      const solveStart = performance.now();
      // Dense piles need a little less constraint work per substep to keep the
      // mobile frame budget. Single-body lab tests still use the full setting.
      const activeIterations =
        this.bodies.length >= 20
          ? Math.min(6, this.tuning.iterations)
          : this.bodies.length >= 12
            ? Math.min(8, this.tuning.iterations)
            : this.tuning.iterations;
      for (let iter = 0; iter < activeIterations; iter++) {
        for (let b = 0; b < this.bodies.length; b++) {
          const body = this.bodies[b];
          if (body.merging || body.sleeping) continue;
          body.solveStretch(subDt, this.tuning);
          body.solveBending(subDt, this.tuning);
          body.solveArea(subDt, this.tuning);
          this.constrainBody?.(body);
        }

        const wallStart = performance.now();
        this.solveWalls();
        wallMs += performance.now() - wallStart;

        this.solveBodyContacts();
        this.solveLargeBodyRecovery(false);
        this.solveBumpers();

        for (let b = 0; b < this.bodies.length; b++) {
          const body = this.bodies[b];
          if (!body.merging && !body.sleeping) body.solveSelfCollision(this.tuning);
        }
      }
      if (this.constrainBody) {
        for (const body of this.bodies) {
          if (!body.merging && !body.sleeping) this.constrainBody(body);
        }
      }
      this.solveWalls();
      this.solveNarrowGaps();
      this.updateBumperProgress(subDt);
      solveMs += performance.now() - solveStart;
      // Measure residual (post-solve) penetration rather than the transient
      // overlap that triggered the first contact correction.
      this.measureResidualPenetration();
      bodyContacts = Math.max(bodyContacts, this.touchingPairs.size);
      for (const body of this.bodies) {
        if (!body.sleeping) body.reconstructVelocities(subDt, this.tuning);
      }
      this.solveBodyContactVelocities();
      for (const body of this.squeezedBodies) {
        body.limitSqueezeVelocity(SQUEEZE_TRANSFER_SPEED, this.blockedGapNormals.get(body));
        body.dampSqueezedMembrane(subDt);
      }

      for (let b = 0; b < this.bodies.length; b++) {
        const body = this.bodies[b];
        if (body.sleeping) continue;
        this.constrainVelocity?.(body);
        body.endStep(subDt, this.tuning);
        this.sanitizeBody(body);
        this.areaErrors.push(body.areaError);
      }
      this.updateSleepClusters();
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
  }

  /** Keep the small ball on its approach side of a narrow two-ball throat. */
  private solveNarrowGaps(): void {
    const largeBalls = this.bodies.filter((body) => !body.merging && !body.sleeping &&
      body.radius >= SMALL_CONTACT_RADIUS * 1.5);
    if (largeBalls.length < 2) return;
    for (const large of largeBalls) {
      large.updateCenter();
      large.updateBounds();
    }
    for (const ball of this.bodies) {
      if (ball.merging || ball.sleeping || ball.radius > SMALL_CONTACT_RADIUS) continue;
      ball.updateCenter();
      ball.updateBounds();
      const reach = ball.radius * 1.8;
      const nearby = largeBalls.filter((large) => isSqueezePair(ball, large) &&
        ball.centerX >= large.left - reach && ball.centerX <= large.right + reach &&
        ball.centerY >= large.top - reach && ball.centerY <= large.bottom + reach);
      gap: for (let i = 0; i < nearby.length; i++) {
        const a = nearby[i];
        for (let j = i + 1; j < nearby.length; j++) {
          const b = nearby[j];
          const distance = Math.hypot(b.centerX - a.centerX, b.centerY - a.centerY);
          if (distance < 1e-6) continue;
          const ux = (b.centerX - a.centerX) / distance;
          const uy = (b.centerY - a.centerY) / distance;
          const vx = -uy;
          const vy = ux;
          const along = (ball.centerX - a.centerX) * ux + (ball.centerY - a.centerY) * uy;
          if (along <= 0 || along >= distance) continue;
          const depth = (ball.centerX - a.centerX) * vx + (ball.centerY - a.centerY) * vy;
          if (Math.abs(depth) > reach) continue;
          const first = this.gapEdge(a, ux, uy);
          const second = distance - this.gapEdge(b, -ux, -uy);
          const width = second - first;
          if (!Number.isFinite(width) || width >= ball.radius * 1.6 || width < -ball.radius * 0.5 ||
              along < first - ball.radius * 0.2 || along > second + ball.radius * 0.2) continue;
          const previousDepth = (ball.prevCenterX - a.prevCenterX) * vx + (ball.prevCenterY - a.prevCenterY) * vy;
          const side = Math.sign(previousDepth) || Math.sign(depth) || 1;
          const clearance = ball.radius * 0.6;
          const correction = clearance - depth * side;
          if (correction <= 0) continue;
          const nx = vx * side;
          const ny = vy * side;
          const travel = this.wallTravel(ball, nx, ny);
          if (travel <= 0) continue;
          ball.translateBodyContact(nx * Math.min(correction, travel), ny * Math.min(correction, travel));
          this.blockedGapNormals.set(ball, { x: nx, y: ny });
          this.squeezedBodies.add(ball);
          break gap;
        }
      }
    }
  }

  // Intersect the centre-to-centre ray with the live membrane.
  private gapEdge(body: SoftBody, ux: number, uy: number): number {
    let nearest = Infinity;
    for (let i = 0; i < body.n; i++) {
      const j = (i + 1) % body.n;
      const ax = body.px[i] - body.centerX;
      const ay = body.py[i] - body.centerY;
      const bx = body.px[j] - body.centerX;
      const by = body.py[j] - body.centerY;
      const a = ux * ay - uy * ax;
      const b = ux * by - uy * bx;
      if ((a > 0) === (b > 0)) continue;
      const t = a / (a - b);
      const depth = (ax + (bx - ax) * t) * ux + (ay + (by - ay) * t) * uy;
      if (depth >= 0) nearest = Math.min(nearest, depth);
    }
    return nearest;
  }

  private findRecoveryPairs(): void {
    const seen = new Set<number>();
    const { contactMargin } = this.tuning;
    const deepDepth = Math.max(0.13, contactMargin * 2.5);
    for (let a = 0; a < this.bodies.length; a++) {
      const first = this.bodies[a];
      if (first.merging || first.sleeping) continue;
      for (let b = a + 1; b < this.bodies.length; b++) {
        const second = this.bodies[b];
        if (second.merging || second.sleeping) continue;
        if (first.right + contactMargin < second.left || second.right + contactMargin < first.left ||
            first.bottom + contactMargin < second.top || second.bottom + contactMargin < first.top) continue;
        const key = this.pairKey(first, second);

        let pair = this.recoveryPairs.get(key);
        if (!pair) {
          // A pair needs deep recovery when a centre is contained or a vertex
          // is meaningfully inside the other membrane. Shallow rim overlaps
          // stay with the ordinary contact solver; treating every graze as a
          // deep overlap made crowded piles fight themselves.
          let overlaps = containsPoint(first, second.centerX, second.centerY) ||
            containsPoint(second, first.centerX, first.centerY);
          if (!overlaps) {
            overlaps = this.hasDeepNode(first, second, deepDepth) ||
              this.hasDeepNode(second, first, deepDepth);
          }
          if (!overlaps) continue;
          const dx = second.centerX - first.centerX;
          const dy = second.centerY - first.centerY;
          pair = { a: first, b: second, nx: 0, ny: 1 };
          this.chooseLargeRecoveryAxis(pair, dx, dy, Math.hypot(dx, dy));
          this.recoveryPairs.set(key, pair);
        }
        seen.add(key);
      }
    }
    for (const key of this.recoveryPairs.keys()) {
      if (!seen.has(key)) this.recoveryPairs.delete(key);
    }
  }

  private hasDeepNode(a: SoftBody, b: SoftBody, depth: number): boolean {
    node: for (let i = 0; i < a.n; i++) {
      const x = a.px[i];
      const y = a.py[i];
      if (x - b.left <= depth || b.right - x <= depth || y - b.top <= depth || b.bottom - y <= depth ||
          !containsPoint(b, x, y)) continue;
      for (let j = 0; j < b.n; j++) {
        const k = (j + 1) % b.n;
        closestOnSegment(x, y, b.px[j], b.py[j], b.px[k], b.py[k], this.contactScratch);
        if (this.contactScratch.dist <= depth) continue node;
      }
      return true;
    }
    return false;
  }

  /** Maximum rigid travel before worsening penetration against a container plane. */
  private wallTravel(body: SoftBody, dx: number, dy: number,
    extents?: { minDiff: number; maxSum: number }): number {
    const { left, right, floor, ceiling, chamfer = 0 } = this.bounds;
    const margin = this.tuning.wallMargin;
    const entry = this.sideEntries.get(body);
    let travel = Infinity;
    const range = this.verticalCenterRange?.(body);
    if (range && Math.abs(dy) > 1e-8) {
      body.updateCenter();
      travel = dy > 0 ? (range.max - body.centerY) / dy : (range.min - body.centerY) / dy;
    }
    if (dx > 1e-8 && entry !== 'right') travel = Math.min(travel, (right - margin - body.right) / dx);
    if (dx < -1e-8 && entry !== 'left') travel = Math.min(travel, (body.left - left - margin) / -dx);
    if (dy > 1e-8) travel = Math.min(travel, (floor - margin - body.bottom) / dy);
    if (dy < -1e-8 && ceiling !== undefined) travel = Math.min(travel, (body.top - ceiling - margin) / -dy);
    if (chamfer > 0 && (dy - dx > 1e-8 || dy + dx > 1e-8)) {
      let minDiff = extents?.minDiff;
      let maxSum = extents?.maxSum;
      if (minDiff === undefined || maxSum === undefined) {
        minDiff = Infinity;
        maxSum = -Infinity;
        for (let i = 0; i < body.n; i++) {
          const diff = body.px[i] - body.py[i];
          const sum = body.px[i] + body.py[i];
          if (diff < minDiff) minDiff = diff;
          if (sum > maxSum) maxSum = sum;
        }
      }
      if (dy - dx > 1e-8) travel = Math.min(travel, (minDiff - left - chamfer + floor) / (dy - dx));
      if (dy + dx > 1e-8) travel = Math.min(travel, (right - chamfer + floor - maxSum) / (dy + dx));
    }
    return Math.max(0, travel);
  }

  /** Returns true once the hulls have a contact-safe gap and the pair can retire. */
  private chooseLargeRecoveryAxis(pair: RecoveryPair, dx: number, dy: number, distance: number): boolean {
    let best = Infinity;
    const { a, b } = pair;
    const hullA = convexHullIndices(a);
    const hullB = convexHullIndices(b);
    const margin = this.tuning.contactMargin;
    const separationSlack = 0.03;
    const extents = (body: SoftBody): { minDiff: number; maxSum: number } => {
      let minDiff = Infinity;
      let maxSum = -Infinity;
      for (let i = 0; i < body.n; i++) {
        const diff = body.px[i] - body.py[i];
        const sum = body.px[i] + body.py[i];
        if (diff < minDiff) minDiff = diff;
        if (sum > maxSum) maxSum = sum;
      }
      return { minDiff, maxSum };
    };
    const extA = extents(a);
    const extB = extents(b);
    let separated = false;
    const consider = (nx: number, ny: number): void => {
      if (separated) return;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const i of hullA) {
        const p = a.px[i] * nx + a.py[i] * ny;
        if (p < minA) minA = p;
        if (p > maxA) maxA = p;
      }
      for (const i of hullB) {
        const p = b.px[i] * nx + b.py[i] * ny;
        if (p < minB) minB = p;
        if (p > maxB) maxB = p;
      }
      const depthAB = maxA - minB + margin;
      const depthBA = maxB - minA + margin;
      // Either direction showing a contact-safe gap means the hulls no longer
      // overlap. Retire only after that clearance so ordinary node contacts do
      // not immediately re-deform the membranes on the following substep.
      if (depthAB <= -separationSlack || depthBA <= -separationSlack) {
        separated = true;
        return;
      }
      if (depthAB > 1e-5) {
        const available = this.wallTravel(a, -nx, -ny, extA) + this.wallTravel(b, nx, ny, extB);
        if (available > 1e-6) {
          const score = depthAB + 6 * Math.max(0, depthAB - available);
          if (score < best - 1e-5) {
            best = score;
            pair.nx = nx;
            pair.ny = ny;
          }
        }
      }
      if (depthBA > 1e-5) {
        const available = this.wallTravel(a, nx, ny, extA) + this.wallTravel(b, -nx, -ny, extB);
        if (available > 1e-6) {
          const score = depthBA + 6 * Math.max(0, depthBA - available);
          if (score < best - 1e-5) {
            best = score;
            pair.nx = -nx;
            pair.ny = -ny;
          }
        }
      }
    };

    for (const [body, hull] of [[a, hullA], [b, hullB]] as const) {
      for (let i = 0; i < hull.length; i += 2) {
        const j = (i + 1) % hull.length;
        const ex = body.px[hull[j]] - body.px[hull[i]];
        const ey = body.py[hull[j]] - body.py[hull[i]];
        const length = Math.hypot(ex, ey);
        if (length > 1e-8) {
          consider(ey / length, -ex / length);
          if (separated) return true;
        }
      }
    }
    if (distance > 1e-5) {
      consider(dx / distance, dy / distance);
      if (separated) return true;
    }
    if (best === Infinity) {
      if (distance > 1e-5) {
        pair.nx = dx / distance;
        pair.ny = dy / distance;
      } else {
        pair.nx = 1;
        pair.ny = 0;
      }
    }
    return separated;
  }

  private solveLargeBodyRecovery(refreshAxes = true): void {
    for (const [key, pair] of this.recoveryPairs) {
      const { a, b } = pair;
      // Do not let a deeply overlapping pair fall asleep before its hulls
      // have cleared; sleeping would freeze the unresolved penetration.
      a.sleeping = false;
      b.sleeping = false;
      a.sleepTimer = 0;
      b.sleepTimer = 0;
      if ((refreshAxes || pair.active === false) &&
          this.chooseLargeRecoveryAxis(pair, b.centerX - a.centerX, b.centerY - a.centerY,
            Math.hypot(b.centerX - a.centerX, b.centerY - a.centerY))) {
        this.recoveryPairs.delete(key);
        continue;
      }
      const { nx, ny } = pair;
      const depth = projectionDepth(a, b, nx, ny);
      const margin = this.tuning.contactMargin;
      // Retire only once the hulls have a small clearance. The extra gap
      // prevents ordinary node contacts from re-deforming the pair immediately.
      if (depth <= -(margin + 0.03)) {
        this.recoveryPairs.delete(key);
        continue;
      }
      // Separation is a position projection: ppx moves with px so recovery
      // does not inject velocity. A cap keeps each pass bounded and smooth.
      const cap = squeezeSkin(a, b) > 0 ? 0.035 : Math.max(0.045, Math.min(MAX_LARGE_RECOVERY_PASS, Math.min(a.radius, b.radius) * 0.28));
      const travelA = this.wallTravel(a, -nx, -ny);
      const travelB = this.wallTravel(b, nx, ny);
      const correction = Math.min(cap, depth + margin, travelA + travelB);
      pair.active = correction > 1e-5;
      if (pair.active) {
        const weightA = Math.max(1 / (1 + MAX_CONTACT_MASS_RATIO), Math.min(
          MAX_CONTACT_MASS_RATIO / (1 + MAX_CONTACT_MASS_RATIO), a.inverseMass / (a.inverseMass + b.inverseMass),
        ));
        const moveA = Math.min(travelA, Math.max(correction * weightA, correction - travelB));
        const moveB = correction - moveA;
        a.translateBodyContact(-nx * moveA, -ny * moveA);
        b.translateBodyContact(nx * moveB, ny * moveB);
      }
      this.markSqueeze(a, b);
      a.touched = true;
      b.touched = true;
      this.touchingPairs.add(key);
    }
  }

  private buildBroadphaseAndContacts(): void {
    this.edgeHash.clear();
    this.contactCount = 0;
    const count = this.bodies.length;

    for (let b = 0; b < count; b++) {
      const body = this.bodies[b];
      if (body.merging || body.sleeping) continue;
      const n = body.n;
      for (let e = 0; e < n; e++) {
        const j = (e + 1) % n;
        this.edgeHash.insert(
          body.px[e],
          body.py[e],
          body.px[j],
          body.py[j],
          b * 64 + e,
          this.tuning.contactMargin + SQUEEZE_CONTACT_SKIN + 0.07,
        );
      }
    }

    const contactMargin = this.tuning.contactMargin;
    const detectionMargin = contactMargin + 0.035;
    const captureDepth = Math.max(0.11, detectionMargin + SQUEEZE_CONTACT_SKIN);
    let queryPairs = 0;
    let maxCellEdges = 0;
    // Dense piles get a lighter collision sample (every second membrane node).
    // Keep every node on the small bodies most likely to slip through gaps.
    for (let b = 0; b < count; b++) {
      const body = this.bodies[b];
      if (body.merging || body.sleeping) continue;
      const nodeStride = count >= 20 && body.radius > SMALL_CONTACT_RADIUS ? 2 : 1;
      for (let i = 0; i < body.n; i += nodeStride) {
        const list = this.edgeHash.query(body.px[i], body.py[i]);
        if (!list || list.length === 0) continue;
        queryPairs += list.length;
        if (list.length > maxCellEdges) maxCellEdges = list.length;
        this.nearestDistance.length = count;
        this.nearestDistance.fill(Infinity);
        for (let k = 0; k < list.length; k++) {
          const packed = list[k];
          const eb = packed >> 6;
          if (eb === b) continue;
          const other = this.bodies[eb];
          if (!other || other.merging || other.sleeping) continue;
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
          if (dist > captureDepth || dist >= this.nearestDistance[eb]) continue;
          this.nearestDistance[eb] = dist;
          this.nearestEdge[eb] = edge;
        }
        for (let eb = 0; eb < count; eb++) {
          if (this.nearestDistance[eb] > captureDepth) continue;
          const other = this.bodies[eb];
          const key = this.pairKey(body, other);
          const recovery = this.recoveryPairs.get(key);
          if (recovery?.active) continue;
          const edge = this.nearestEdge[eb];
          const signed = this.readBodyContact(body, i, other, edge);
          if (signed > detectionMargin + squeezeSkin(body, other)) continue;
          if (this.contactCount < CONTACT_BUDGET) {
            this.nodeBody[this.contactCount] = b;
            this.nodeIndex[this.contactCount] = i;
            this.edgeBody[this.contactCount] = eb;
            this.edgeIndex[this.contactCount] = edge;
            this.contactCount++;
          }
          if (signed < contactMargin * 1.7) {
            this.touchingPairs.add(key);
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
      if (body.merging || body.sleeping) continue;
      for (let i = 0; i < body.n; i++) {
        let pen = 0;
        let side = false;
        let floorTouch = false;
        if (this.bounds.ceiling !== undefined && body.py[i] < this.bounds.ceiling + margin) {
          pen = this.bounds.ceiling + margin - body.py[i];
          body.py[i] = this.bounds.ceiling + margin;
        }
        if (this.sideEntries.get(body) !== 'left' && body.px[i] < left + margin) {
          pen = Math.max(pen, left + margin - body.px[i]);
          body.px[i] = left + margin;
          side = true;
        } else if (this.sideEntries.get(body) !== 'right' && body.px[i] > right - margin) {
          pen = Math.max(pen, body.px[i] - (right - margin));
          body.px[i] = right - margin;
          side = true;
        }
        if (body.py[i] > floor - margin) {
          const dy = body.py[i] - (floor - margin);
          body.py[i] = floor - margin;
          if (dy > pen) pen = dy;
          floorTouch = true;
        }
        const chamfer = this.bounds.chamfer ?? 0;
        if (chamfer > 0) {
          const fromFloor = floor - body.py[i];
          if (fromFloor < chamfer) {
            const leftLimit = left + chamfer - fromFloor;
            if (body.px[i] < leftLimit) {
              const dx = leftLimit - body.px[i];
              body.px[i] = leftLimit;
              if (dx > pen) pen = dx;
              floorTouch = true;
            }
            const rightLimit = right - chamfer + fromFloor;
            if (body.px[i] > rightLimit) {
              const dx = body.px[i] - rightLimit;
              body.px[i] = rightLimit;
              if (dx > pen) pen = dx;
              floorTouch = true;
            }
          }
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
        if (this.bounds.ceiling !== undefined && body.py[i] < this.bounds.ceiling + wallMargin) {
          pen = this.bounds.ceiling + wallMargin - body.py[i];
        }
        if (this.sideEntries.get(body) !== 'left' && body.px[i] < left + wallMargin) pen = Math.max(pen, left + wallMargin - body.px[i]);
        else if (this.sideEntries.get(body) !== 'right' && body.px[i] > right - wallMargin) pen = Math.max(pen, body.px[i] - (right - wallMargin));
        if (body.py[i] > floor - wallMargin) {
          const floorPen = body.py[i] - (floor - wallMargin);
          if (floorPen > pen) pen = floorPen;
        }
        if (pen > maxPen) maxPen = pen;
      }
    }
    for (let ci = 0; ci < this.contactCount; ci++) {
      const a = this.bodies[this.nodeBody[ci]];
      const b = this.bodies[this.edgeBody[ci]];
      const signed = this.readBodyContact(a, this.nodeIndex[ci], b, this.edgeIndex[ci]);
      maxPen = Math.max(maxPen, this.tuning.contactMargin - signed);
    }
    this.stepPenetration = maxPen;
  }

  private solveBumpers(): void {
    const sides: BumperState[] = [this.bumpers.left, this.bumpers.right];
    for (let s = 0; s < 2; s++) {
      const bumper = sides[s];
      if (!bumper.enabled) continue;
      const centerX = bumper.side === 'left'
        ? this.bounds.left - bumper.progress * bumper.radius
        : this.bounds.right + bumper.progress * bumper.radius;
      const reach = bumper.radius + this.tuning.wallMargin;
      let maxInward = 0;
      for (let b = 0; b < this.bodies.length; b++) {
        const body = this.bodies[b];
        if (body.merging) continue;
        // Test the whole membrane segment, including its interior. On large
        // water balls the wall contact can lie between widely spaced nodes.
        for (let i = 0; i < body.n; i++) {
          const j = (i + 1) % body.n;
          closestOnSegment(centerX, bumper.y, body.px[i], body.py[i],
            body.px[j], body.py[j], this.contactScratch);
          if (this.contactScratch.dist > reach + 0.012) continue;
          this.bumperContactSides.add(bumper.side);
          const t = this.contactScratch.t;
          const vx = body.vx[i] * (1 - t) + body.vx[j] * t;
          const inward = bumper.side === 'left' ? -vx : vx;
          if (inward > maxInward) maxInward = inward;
        }
      }
      this.bumperContactSpeeds[bumper.side] = Math.max(
        this.bumperContactSpeeds[bumper.side],
        maxInward,
      );
    }
  }
  private updateBumperProgress(dt: number): void {
    const recovery = 2.0 * dt;
    for (const bumper of [this.bumpers.left, this.bumpers.right]) {
      if (!bumper.enabled) continue;
      // No artificial cap: a fast body can ram the plate in immediately. The
      // plate is a pressure sensor, so these contacts never move the body.
      const compression = 0.35 + Math.max(0, this.bumperContactSpeeds[bumper.side]) * 1.6;
      bumper.progress = this.bumperContactSides.has(bumper.side)
        ? Math.min(1, bumper.progress + compression * dt)
        : Math.max(0, bumper.progress - recovery);
    }
  }

  private readBodyContact(a: SoftBody, ai: number, b: SoftBody, bi: number): number {
    const bj = (bi + 1) % b.n;
    const scratch = this.contactScratch;
    closestOnSegment(a.px[ai], a.py[ai], b.px[bi], b.py[bi], b.px[bj], b.py[bj], scratch);
    const ex = b.px[bj] - b.px[bi];
    const ey = b.py[bj] - b.py[bi];
    const len = Math.hypot(ex, ey);
    if (len < 1e-8) return Infinity;
    scratch.nx = ey / len;
    scratch.ny = -ex / len;
    const dx = a.px[ai] - scratch.x;
    const dy = a.py[ai] - scratch.y;
    if (scratch.t > 0 && scratch.t < 1) return dx * scratch.nx + dy * scratch.ny;
    // A clamped segment is a vertex feature. Its actual distance matters,
    // and applying along the point-to-vertex line avoids an artificial couple.
    const inside = containsPoint(b, a.px[ai], a.py[ai]);
    const signed = inside ? -scratch.dist : scratch.dist;
    if (scratch.dist > 1e-8) {
      scratch.nx = dx / signed;
      scratch.ny = dy / signed;
    }
    return signed;
  }

  private solveBodyContacts(): void {
    const margin = this.tuning.contactMargin;
    for (let ci = 0; ci < this.contactCount; ci++) {
      const a = this.bodies[this.nodeBody[ci]];
      const b = this.bodies[this.edgeBody[ci]];
      const ai = this.nodeIndex[ci];
      const bi = this.edgeIndex[ci];
      const bj = (bi + 1) % b.n;
      const signed = this.readBodyContact(a, ai, b, bi);
      const { nx, ny, t, dist } = this.contactScratch;
      const penetration = Math.min(MAX_RECOVERY_PER_PASS, margin + squeezeSkin(a, b) - signed);
      if (penetration <= 0 || dist > Math.max(0.14, margin * 2)) continue;
      const w = 1 - t;
      let invA = a.inverseMass;
      let invB = b.inverseMass;
      if (invA > invB * MAX_CONTACT_MASS_RATIO) invA = invB * MAX_CONTACT_MASS_RATIO;
      else if (invB > invA * MAX_CONTACT_MASS_RATIO) invB = invA * MAX_CONTACT_MASS_RATIO;
      const correction = penetration / (invA + invB * (w * w + t * t));
      a.correctBodyContact(ai, nx * correction * invA, ny * correction * invA);
      b.correctBodyContact(bi, -nx * correction * invB * w, -ny * correction * invB * w);
      b.correctBodyContact(bj, -nx * correction * invB * t, -ny * correction * invB * t);
      a.touched = true;
      b.touched = true;
      this.touchingPairs.add(this.pairKey(a, b));
    }
  }

  private solveBodyContactVelocities(): void {
    // Stop the bulk closing motion of deeply intersecting pairs while leaving
    // tangential motion and each body's deformation velocity intact.
    for (const { a, b, nx, ny, active } of this.recoveryPairs.values()) {
      if (!active) continue;
      let speedA = 0;
      let speedB = 0;
      for (let i = 0; i < a.n; i++) speedA += a.vx[i] * nx + a.vy[i] * ny;
      for (let i = 0; i < b.n; i++) speedB += b.vx[i] * nx + b.vy[i] * ny;
      const closing = speedA / a.n - speedB / b.n;
      if (closing <= 0) continue;
      // A bulk impulse with the actual masses conserves momentum and cannot
      // add kinetic energy.
      const invA = a.inverseMass;
      const invB = b.inverseMass;
      const invSum = invA + invB;
      const shiftA = closing * invA / invSum;
      const shiftB = closing * invB / invSum;
      for (let i = 0; i < a.n; i++) {
        a.vx[i] -= shiftA * nx;
        a.vy[i] -= shiftA * ny;
      }
      for (let i = 0; i < b.n; i++) {
        b.vx[i] += shiftB * nx;
        b.vy[i] += shiftB * ny;
      }
    }
    const margin = this.tuning.contactMargin + 0.008;
    // Inelastic normal response plus load-limited tangential friction.
    // Neither impulse reverses relative velocity on its axis.
    for (let ci = 0; ci < this.contactCount; ci++) {
      const a = this.bodies[this.nodeBody[ci]];
      const b = this.bodies[this.edgeBody[ci]];
      const ai = this.nodeIndex[ci];
      const bi = this.edgeIndex[ci];
      const bj = (bi + 1) % b.n;
      const signed = this.readBodyContact(a, ai, b, bi);
      const { nx, ny, t, dist } = this.contactScratch;
      if (signed > margin + squeezeSkin(a, b) || dist > Math.max(0.14, margin * 2)) continue;
      this.markSqueeze(a, b);
      const w = 1 - t;
      const relativeX = a.vx[ai] - w * b.vx[bi] - t * b.vx[bj];
      const relativeY = a.vy[ai] - w * b.vy[bi] - t * b.vy[bj];
      const normalVelocity = relativeX * nx + relativeY * ny;
      if (normalVelocity >= 0) continue;
      let invA = a.inverseMass;
      let invB = b.inverseMass;
      if (invA > invB * MAX_CONTACT_MASS_RATIO) invA = invB * MAX_CONTACT_MASS_RATIO;
      else if (invB > invA * MAX_CONTACT_MASS_RATIO) invB = invA * MAX_CONTACT_MASS_RATIO;
      const effectiveInvMass = invA + invB * (w * w + t * t);
      const impulse = -normalVelocity / effectiveInvMass;
      const slideVelocity = -relativeX * ny + relativeY * nx;
      // Give settled contacts more grip than sharp impacts. This avoids
      // converting a fast glancing hit into a large rotational kick.
      const settling = 1 / (1 + Math.hypot(relativeX, relativeY));
      const frictionLimit = this.tuning.bodyFriction * settling * impulse;
      const friction = Math.max(-frictionLimit, Math.min(frictionLimit, -slideVelocity / effectiveInvMass));
      const ix = nx * impulse - ny * friction;
      const iy = ny * impulse + nx * friction;
      a.vx[ai] += ix * invA;
      a.vy[ai] += iy * invA;
      b.vx[bi] -= ix * invB * w;
      b.vy[bi] -= iy * invB * w;
      b.vx[bj] -= ix * invB * t;
      b.vy[bj] -= iy * invB * t;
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
