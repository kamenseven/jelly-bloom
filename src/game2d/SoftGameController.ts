import type { JellyLevel } from '../config/levels';
import { getLevel, LEVELS } from '../config/levels';
import type { AudioManager } from '../audio/AudioManager';
import type { HUD } from '../ui/HUD';
import type { ScoreManager } from '../gameplay/ScoreManager';
import { clamp } from '../utils/colors';
import { SoftBody } from '../softbody/SoftBody';
import {
  DEFAULT_TUNING,
  WATER_GAME,
  type SoftBodyTuning,
} from '../softbody/SoftBodyConfig';
import { SoftBodyWorld } from '../softbody/SoftBodyWorld';
import type { AimState, SupplyBallView, SoftGameRenderer } from './SoftGameRenderer';

export interface SoftControllerDeps {
  renderer: SoftGameRenderer;
  hud: HUD;
  audio: AudioManager;
  score: ScoreManager;
  haptics: (pattern: number | number[]) => void;
  onGameOver: () => void;
}

const SUPPLY_Y = 1.24;
const SUPPLY_Y_RANGE = { min: SUPPLY_Y, max: SUPPLY_Y };
const SUPPLY_ENTRY_SPEED = 2.4;
const SUPPLY_ENTRY_INTERVAL = 0.5;
const SUPPLY_CENTER_SPEED = 0.4;
const SUPPLY_CENTER_ACCEL_LIMIT = 2.4;
const SUPPLY_ENTRY_CLEARANCE = 0.025;
const SUPPLY_SIDE_INTERVAL = 1;
const BUMPER_HOLD_SECONDS = 5;
const SUPPLY_X = [-2.42, -0.81, 0.81, 2.42];
const CHAIN_WINDOW = 0.75;
const MERGE_READY_DELAY = 0.7;

export class SoftGameController {
  readonly world: SoftBodyWorld;
  tuning: SoftBodyTuning;
  currentLevel: JellyLevel;
  nextLevel: JellyLevel;
  private supply: Array<SoftBody | null> = [];
  selectedSlot = -1;
  aimX = 0;
  aimY = 0;
  dragging = false;
  danger = 0;
  merges = 0;
  time = 0;

  private deps: SoftControllerDeps;
  private bodySequence = 0;
  private randomState = 1;

  // Keep gameplay randomness replayable without making cosmetic effects deterministic.
  private random(): number {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }
  private dropCooldown = 0;
  private shakeCharges = 3;
  private swapCharges = 3;
  private chain = 0;
  private lastMergeAt = -10;
  private lastTraditional = -1;
  private over = false;
  private active = false;
  private refillAt = [0, 0, 0, 0];
  private bumperWarned = false;
  private bumperHold = 0;
  private entrySide: 'left' | 'right' = 'left';
  private nextEntryAt = 0;
  private readonly nextSideEntryAt = { left: 0, right: 0 };

  constructor(deps: SoftControllerDeps) {
    this.deps = deps;
    this.tuning = { ...DEFAULT_TUNING };
    this.world = new SoftBodyWorld(
      {
        left: -WATER_GAME.container.innerWidth / 2,
        right: WATER_GAME.container.innerWidth / 2,
        floor: WATER_GAME.container.floorY,
        ceiling: WATER_GAME.container.topY,
        chamfer: WATER_GAME.container.cornerChamfer,
      },
      this.tuning,
    );
    this.world.constrainBody = (body) => this.alignSupply(body);
    this.world.verticalCenterRange = (body) => this.supply.includes(body) ? SUPPLY_Y_RANGE : undefined;
    this.world.canSleep = (body) => !this.supply.includes(body);
    this.world.constrainVelocity = (body) => {
      if (!this.supply.includes(body)) return;
      body.cancelOutwardVerticalDrift(-1);
      body.cancelOutwardVerticalDrift(1);
    };
    const floatingAcceleration = { x: 0, y: 0 };
    this.world.bodyAcceleration = (body, dt, entering) => {
      if (!this.supply.includes(body)) return undefined;
      floatingAcceleration.x = 0;
      if (!entering) {
        const { left, right } = this.world.bounds;
        const distance = (left + right) / 2 - body.centerX;
        // Ease to a stop near the centre. A bounded drive lets collisions
        // push waiting balls apart without resetting their velocity each step.
        const target = clamp(distance * 4, -SUPPLY_CENTER_SPEED, SUPPLY_CENTER_SPEED);
        const dampedVX = body.centerVX * Math.exp(-this.world.tuning.airDamping * 120 * dt);
        floatingAcceleration.x = clamp((target - dampedVX) / dt,
          -SUPPLY_CENTER_ACCEL_LIMIT, SUPPLY_CENTER_ACCEL_LIMIT);
      }
      return floatingAcceleration;
    };
    this.currentLevel = getLevel(2);
    this.nextLevel = getLevel(2);
  }

  start(): void {
    this.world.clear();
    this.world.tuning = this.tuning;
    this.world.resetStats();
    this.world.enableBumpers(WATER_GAME.bumpers.y, WATER_GAME.bumpers.radius);
    this.time = 0;
    this.merges = 0;
    this.chain = 0;
    this.lastMergeAt = -10;
    this.lastTraditional = -1;
    this.dropCooldown = 0;
    this.shakeCharges = 3;
    this.swapCharges = 3;
    this.supply = Array.from({ length: WATER_GAME.supply.slots }, () => null);
    this.refillAt = [0, 0, 0, 0];
    this.selectedSlot = -1;
    this.aimX = 0;
    this.aimY = 1;
    this.dragging = false;
    this.danger = 0;
    this.bumperWarned = false;
    this.bumperHold = 0;
    this.over = false;
    this.active = true;
    this.bodySequence = 0;
    this.randomState = (Math.random() * 4294967296) >>> 0;
    this.entrySide = 'left';
    this.nextEntryAt = 0;
    this.nextSideEntryAt.left = this.nextSideEntryAt.right = 0;
    for (let i = 0; i < this.supply.length; i++) {
      this.refillAt[i] = i * SUPPLY_ENTRY_INTERVAL;
    }
    this.refillSupply();
    this.currentLevel = this.supply[0]?.level ?? getLevel(2);
    this.nextLevel = this.currentLevel;
    this.syncHud();
    this.deps.hud.setTraditional(0);
    this.deps.hud.setDanger(0, 0);
    this.deps.hud.setInteractionEnabled(true);
    this.deps.hud.setCaption('选一颗水球，拖动瞄准，松手发射');
  }

  get bumperState(): { left: number; right: number } {
    return {
      left: this.world.bumpers.left.progress,
      right: this.world.bumpers.right.progress,
    };
  }

  stop(): void {
    this.active = false;
    this.dragging = false;
    this.over = true;
  }

  setPaused(paused: boolean): void {
    this.active = !paused;
    if (paused) this.dragging = false;
  }

  update(dt: number): void {
    if (!this.active || this.over) return;
    this.time += dt;
    this.dropCooldown = Math.max(0, this.dropCooldown - dt);
    this.refillSupply();
    this.world.step(dt);

    for (let i = this.world.bodies.length - 1; i >= 0; i--) {
      const body = this.world.bodies[i];
      if (body.popPhase < 1) body.popPhase = Math.min(1, body.popPhase + dt * 2.8);
    }

    this.resolveMerges();
    this.updateBumpers(dt);
    this.syncTraditional();
    this.deps.score.update(dt);
  }

  captureRepro() {
    return {
      format: 'jelly-bloom-repro', version: 1,
      world: this.world.captureFrame(),
      tuning: { ...this.tuning },
      supply: this.supply.map(body => body?.id ?? null),
      refillAt: this.refillAt.map(time => Number.isFinite(time) ? time : null),
      nextSideEntryAt: { ...this.nextSideEntryAt },
      queue: { current: this.currentLevel.value, next: this.nextLevel.value },
      score: { score: this.deps.score.score, highestLevel: this.deps.score.highestLevel },
      state: {
        time: this.time, bodySequence: this.bodySequence, randomState: this.randomState,
        dropCooldown: this.dropCooldown, shakeCharges: this.shakeCharges, swapCharges: this.swapCharges,
        chain: this.chain, lastMergeAt: this.lastMergeAt, merges: this.merges,
        bumperHold: this.bumperHold, bumperWarned: this.bumperWarned, danger: this.danger,
        entrySide: this.entrySide, nextEntryAt: this.nextEntryAt, maxLaunchSpeed: this.maxLaunchSpeed,
        selectedSlot: this.selectedSlot, aimX: this.aimX, aimY: this.aimY, dragging: this.dragging,
      },
    } as const;
  }

  /** Local QA only: restore trusted data produced by captureRepro(). */
  restoreRepro(snapshot: ReturnType<SoftGameController['captureRepro']>): void {
    if (snapshot.format !== 'jelly-bloom-repro' || snapshot.version !== 1) throw new Error('Unsupported repro format');
    this.deps.score.markPractice();
    Object.assign(this.deps.score, { score: snapshot.score.score, highestLevel: snapshot.score.highestLevel });
    this.tuning = { ...snapshot.tuning };
    const bodies = snapshot.world.bodies.map(frame => {
      const body = new SoftBody({ id: frame.id, level: getLevel(frame.value), radius: frame.radius,
        x: frame.centerX, y: frame.centerY, nodeCount: frame.px.length, seed: frame.seed }, this.tuning);
      body.restoreFrame(frame);
      return body;
    });
    this.world.restoreFrame(snapshot.world, bodies);
    Object.assign(this, snapshot.state);
    Object.assign(this.nextSideEntryAt, snapshot.nextSideEntryAt);
    this.refillAt = snapshot.refillAt.map(time => time ?? Infinity);
    this.supply = snapshot.supply.map(id => bodies.find(body => body.id === id) ?? null);
    this.currentLevel = getLevel(snapshot.queue.current);
    this.nextLevel = getLevel(snapshot.queue.next);
    this.lastTraditional = -1;
    this.syncHud();
    this.syncTraditional();
    this.deps.hud.setDanger(this.world.bumpers.left.progress, this.world.bumpers.right.progress);
  }

  /** Add the whole test set without clearing or intersecting existing balls. */
  insertDeveloperSet(): boolean {
    if (!this.active || this.over) return false;
    const { left, right, floor, ceiling = 0 } = this.world.bounds;
    const margin = 0.07;
    const occupied = this.world.bodies.map((body) => ({
      x: body.centerX, y: body.centerY,
      radius: Math.max(body.radius, ...body.px.map((x, i) => Math.hypot(x - body.centerX, body.py[i] - body.centerY))),
    }));
    const placements: { level: JellyLevel; x: number; y: number }[] = [];
    const pool = [...LEVELS, getLevel(4096)];
    const levels = Array.from({ length: 5 }, () => pool.splice(Math.floor(this.random() * pool.length), 1)[0]);
    // Place the largest first to leave usable gaps for the smaller test balls.
    levels.sort((a, b) => b.radius - a.radius);
    for (const level of levels) {
      const r = level.radius * 1.02;
      const minX = left + r + margin;
      const maxX = right - r - margin;
      const minY = ceiling + r + margin;
      const maxY = floor - r - margin;
      let placement: { level: JellyLevel; x: number; y: number } | undefined;
      search: for (let row = 0; row <= 24; row++) {
        const y = maxY - (maxY - minY) * row / 24;
        for (let col = 0; col <= 24; col++) {
          const x = minX + (maxX - minX) * col / 24;
          const chamfer = this.world.bounds.chamfer ?? 0;
          if (Math.min(x - left, right - x) + floor - y < chamfer + (r + margin) * Math.SQRT2) continue;
          if (occupied.some((other) => Math.hypot(other.x - x, other.y - y) < other.radius + r + margin)) continue;
          placement = { level, x, y };
          occupied.push({ x, y, radius: r });
          break search;
        }
      }
      if (!placement) return false;
      placements.push(placement);
    }
    this.deps.score.markPractice();
    for (const { level, x, y } of placements) this.world.addBody(this.makeBall(level, x, y, 0, 0));
    this.deps.score.highestLevel = Math.max(this.deps.score.highestLevel, ...levels.map(level => level.value));
    this.deps.hud.setMaxLevel(getLevel(this.deps.score.highestLevel));
    this.syncTraditional();
    return true;
  }

  private makeBall(level: JellyLevel, x: number, y: number, vx: number, vy: number): SoftBody {
    return new SoftBody({
      id: ++this.bodySequence,
      level, x, y, vx, vy,
      radius: level.radius,
      nodeCount: this.tuning.nodes,
    }, this.tuning);
  }

  private refillSupply(): void {
    if (this.time < this.nextEntryAt) return;
    let slot = -1;
    for (let i = 0; i < this.supply.length; i++) {
      if (this.supply[i] !== null || this.refillAt[i] > this.time) continue;
      if (slot < 0 || this.refillAt[i] < this.refillAt[slot]) slot = i;
    }
    if (slot < 0) return;
    const { left, right } = this.world.bounds;
    let leftClearance = Infinity;
    let rightClearance = Infinity;
    for (const existing of this.supply) {
      if (!existing || existing.left < left || existing.right > right) continue;
      leftClearance = Math.min(leftClearance, Math.max(0, existing.left - left));
      rightClearance = Math.min(rightClearance, Math.max(0, right - existing.right));
    }
    const preferred = leftClearance === rightClearance ? this.entrySide : leftClearance > rightClearance ? 'left' : 'right';
    const other = preferred === 'left' ? 'right' : 'left';
    if (!this.trySupplyEntry(slot, preferred)) this.trySupplyEntry(slot, other);
  }

  private trySupplyEntry(slot: number, side: 'left' | 'right'): boolean {
    if (this.time + 1e-9 < this.nextSideEntryAt[side]) return false;
    const direction = side === 'left' ? 1 : -1;
    const wall = side === 'left' ? this.world.bounds.left : this.world.bounds.right;
    let neighborLevel: number | undefined;
    let neighborDistance = Infinity;
    for (const existing of this.supply) {
      if (!existing) continue;
      const distance = Math.abs(existing.centerX - wall);
      if (distance < neighborDistance) {
        neighborDistance = distance;
        neighborLevel = existing.level.value;
      }
    }
    const randomState = this.randomState;
    const level = this.pickSpawn(neighborLevel);
    // Allow for the organic outline and leave the entire new membrane outside.
    const radius = level.radius * 1.012;
    const x = wall - direction * (radius + SUPPLY_ENTRY_CLEARANCE);
    const entryReach = radius + SUPPLY_ENTRY_CLEARANCE + this.tuning.contactMargin;
    const approach = x + direction * 0.08;
    for (const existing of this.world.bodies) {
      if (existing.merging) continue;
      if (existing.right < Math.min(x, approach) - entryReach ||
          existing.left > Math.max(x, approach) + entryReach ||
          existing.bottom < SUPPLY_Y - entryReach || existing.top > SUPPLY_Y + entryReach) continue;
      this.randomState = randomState;
      return false;
    }
    const body = this.makeBall(level, x, SUPPLY_Y, direction * SUPPLY_ENTRY_SPEED, 0);
    this.supply[slot] = body;
    this.world.addSideEntry(body, side);
    this.nextSideEntryAt[side] = this.time + SUPPLY_SIDE_INTERVAL;
    this.entrySide = side === 'left' ? 'right' : 'left';
    this.nextEntryAt = this.time + SUPPLY_ENTRY_INTERVAL;
    return true;
  }

  private alignSupply(body: SoftBody): void {
    if (!this.supply.includes(body)) return;
    body.updateCenter();
    // Supply choices have no fixed horizontal slot: they keep their side-entry
    // velocity and any collision push. Only their height is constrained so the
    // waiting row stays readable while the balls remain fully physical in x.
    const clampedY = clamp(body.centerY, SUPPLY_Y_RANGE.min, SUPPLY_Y_RANGE.max);
    const shiftY = clampedY - body.centerY;
    if (!shiftY) return;
    for (let i = 0; i < body.n; i++) body.correctBodyContact(i, 0, shiftY);
    body.centerY = clampedY;
  }
  pickSupply(worldX: number, worldY: number): boolean {
    if (!this.active || this.over) return false;
    let nearest = 0.49 ** 2;
    let picked = -1;
    for (let i = 0; i < this.supply.length; i++) {
      const body = this.supply[i];
      if (!body) continue;
      const distance = (worldX - body.centerX) ** 2 + (worldY - body.centerY) ** 2;
      if (distance >= nearest) continue;
      nearest = distance;
      picked = i;
    }
    return picked >= 0 && this.selectSlot(picked);
  }

  selectSlot(index: number): boolean {
    if (!this.active || this.over) return false;
    const body = this.supply[index];
    if (!body || body.left < this.world.bounds.left || body.right > this.world.bounds.right) return false;
    this.selectedSlot = index;
    this.aimX = body.centerX;
    this.aimY = body.centerY + 1.4;
    this.dragging = false;
    return true;
  }

  hasSelection(): boolean {
    return Boolean(this.supply[this.selectedSlot]);
  }

  setAim(worldX: number, worldY: number, dragging = true): void {
    if (!this.active || this.over || !this.hasSelection()) return;
    this.aimX = worldX;
    this.aimY = worldY;
    this.dragging = dragging;
  }

  maxLaunchSpeed = 8.5;

  private launchVelocity(body: SoftBody): { vx: number; vy: number } {
    const dx = this.aimX - body.centerX;
    const dy = this.aimY - body.centerY;
    const distance = Math.hypot(dx, dy);
    if (distance < 0.06) return { vx: 0, vy: 0 };
    const speed = clamp(distance * 3.0, Math.min(4, this.maxLaunchSpeed), this.maxLaunchSpeed);
    return { vx: dx * speed / distance, vy: dy * speed / distance };
  }

  releaseLaunch(): boolean {
    const slot = this.selectedSlot;
    const body = this.supply[slot];
    this.dragging = false;
    if (!this.active || this.over || this.dropCooldown > 0 || !body) return false;
    if (this.world.bodies.length - this.supply.filter(Boolean).length >= WATER_GAME.gameplay.maxBodies) {
      this.deps.hud.showToast('场内水球较多，合成后可以继续发射');
      return false;
    }
    const velocity = this.launchVelocity(body);
    if (!velocity.vx && !velocity.vy) return false;
    body.applyImpulse(velocity.vx - body.centerVX, velocity.vy - body.centerVY);
    // Launching a merged supply ball must not bypass its merge cooldown.
    this.supply[slot] = null;
    this.refillAt[slot] = this.time + WATER_GAME.supply.refillSeconds;
    this.selectedSlot = -1;
    this.dropCooldown = WATER_GAME.gameplay.dropCooldown;
    this.deps.audio.drop();
    this.deps.haptics(7);
    this.deps.renderer.spawnToolPulse(body.centerX, body.centerY, body.level.pale);
    return true;
  }

  useShake(): boolean {
    if (!this.active || this.over || this.shakeCharges <= 0) return false;
    this.shakeCharges--;
    this.deps.hud.setToolCharges(this.shakeCharges, this.swapCharges);
    for (const body of this.world.bodies) {
      body.applyImpulse(
        (this.random() - 0.5) * 2.5,
        -0.8 - this.random() * 1.4,
      );
      body.wake();
      this.deps.renderer.spawnToolPulse(body.centerX, body.centerY, body.level.pale);
    }
    this.deps.audio.toolShake();
    this.deps.haptics([4, 35, 6]);
    this.deps.hud.showToast('轻摇一下，让水球动起来');
    return true;
  }

  useSwap(): boolean {
    if (!this.active || this.over || this.swapCharges <= 0) return false;
    this.swapCharges--;
    for (let i = 0; i < this.supply.length; i++) {
      const body = this.supply[i];
      if (body) this.world.removeBody(body);
      this.supply[i] = null;
      this.refillAt[i] = this.time + i * 0.18;
    }
    this.selectedSlot = -1;
    this.deps.hud.setToolCharges(this.shakeCharges, this.swapCharges);
    this.deps.audio.toolSwap();
    this.deps.haptics(5);
    this.deps.hud.showToast('换一批水球');
    return true;
  }

  get current(): JellyLevel {
    return this.supply[this.selectedSlot]?.level ?? this.supply.find((body) => body !== null)?.level ?? this.currentLevel;
  }

  get toolCharges(): { shake: number; swap: number } {
    return { shake: this.shakeCharges, swap: this.swapCharges };
  }

  get isActive(): boolean {
    return this.active && !this.over;
  }

  get isOver(): boolean {
    return this.over;
  }

  getAimState(): AimState {
    const body = this.supply[this.selectedSlot];
    const velocity = body && this.dragging ? this.launchVelocity(body) : { vx: 0, vy: 0 };
    return {
      x: this.aimX, y: this.aimY, ...velocity,
      dragging: this.dragging,
      visible: this.active && !this.over,
      selectedSlot: this.selectedSlot,
      supply: this.getSupplyState(),
    };
  }

  getSupplyState(): SupplyBallView[] {
    return this.supply.map((body, index) => ({
      index,
      id: body?.id,
      level: body?.level ?? null,
      x: body?.centerX ?? SUPPLY_X[index],
      y: body?.centerY ?? SUPPLY_Y,
      radius: body?.radius ?? 0,
      selected: index === this.selectedSlot,
    }));
  }

  private resolveMerges(): void {
    const bodies = this.world.bodies;
    if (bodies.length < 2) return;
    const consumed = new Set<SoftBody>();
    const candidates: Array<[SoftBody, SoftBody]> = [];
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      if (consumed.has(a) || a.merging) continue;
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        if (consumed.has(b) || b.merging) continue;
        if (a.level.value !== b.level.value) continue;
        const dx = a.centerX - b.centerX;
        const dy = a.centerY - b.centerY;
        const touching =
          this.world.isPairTouching(a, b) ||
          dx * dx + dy * dy < ((a.radius + b.radius) * 0.9) ** 2;
        if (!touching) continue;
        if (this.time < a.readyAt || this.time < b.readyAt) continue;
        consumed.add(a);
        consumed.add(b);
        candidates.push([a, b]);
        break;
      }
    }
    if (candidates.length === 0) return;

    for (const [a, b] of candidates) {
      const midX = (a.centerX + b.centerX) * 0.5;
      const midY = (a.centerY + b.centerY) * 0.5;
      const newValue = a.level.value * 2;
      const newLevel = getLevel(newValue);
      const slotA = this.supply.indexOf(a);
      const slotB = this.supply.indexOf(b);
      const floating = slotA >= 0 || slotB >= 0;
      let keptSlot = slotA >= 0 ? slotA : slotB;
      if (slotA >= 0 && slotB >= 0) {
        if (this.selectedSlot === slotB) keptSlot = slotB;
        else if (this.selectedSlot === slotA) keptSlot = slotA;
      }
      if (slotA >= 0) {
        this.supply[slotA] = null;
        this.refillAt[slotA] = this.time + WATER_GAME.supply.refillSeconds;
      }
      if (slotB >= 0) {
        this.supply[slotB] = null;
        this.refillAt[slotB] = this.time + WATER_GAME.supply.refillSeconds;
      }
      if (floating && (this.selectedSlot === slotA || this.selectedSlot === slotB)) {
        this.selectedSlot = keptSlot;
      }
      this.world.removeBody(a);
      this.world.removeBody(b);
      this.chain = this.time - this.lastMergeAt <= CHAIN_WINDOW ? this.chain + 1 : 1;
      this.lastMergeAt = this.time;
      const score = this.deps.score.addMerge(newLevel.value, this.chain);
      const body = new SoftBody(
        {
          id: ++this.bodySequence,
          level: newLevel,
          x: midX,
          y: midY - 0.03,
          radius: newLevel.radius,
          nodeCount: this.tuning.nodes,
          vx: (a.centerVX + b.centerVX) * 0.22,
          vy: floating ? 0 : -0.35,
          seed: this.bodySequence * 7.73 + newLevel.value * 0.31,
        },
        this.tuning,
      );
      body.popPhase = 1;
      body.readyAt = this.time + MERGE_READY_DELAY;
      if (floating) this.supply[keptSlot] = body;
      this.world.addBody(body);
      this.merges++;
      const screen = this.deps.renderer.worldToScreen(midX, midY);
      this.deps.hud.showFloatingScore(screen.x, screen.y, score.points, newLevel, this.chain);
      this.deps.hud.showCombo(this.chain);
      this.deps.hud.setScore(this.deps.score.score, this.deps.score.bestScore);
      this.deps.hud.setMaxLevel(getLevel(this.deps.score.highestLevel));
      this.deps.hud.setQueue(this.currentLevel, this.nextLevel);
      this.deps.audio.merge(newLevel, this.chain);
      this.deps.haptics(this.chain >= 3 ? [8, 20, 10] : 6);
      this.deps.renderer.spawnMerge(midX, midY, newLevel, this.chain);
      if (score.newLevelRecord) {
        this.deps.hud.showLevelUp(newLevel);
        this.deps.hud.showToast(`新的最高水球 · ${newLevel.value}`, 2200);
      }
    }
    this.deps.score.persist();
  }

  private updateBumpers(dt: number): void {
    const left = this.world.bumpers.left.progress;
    const right = this.world.bumpers.right.progress;
    const pressure = Math.max(left, right);
    this.danger = pressure;
    this.deps.hud.setDanger(left, right);
    const bothIn = left >= 0.999 && right >= 0.999;
    this.bumperHold = bothIn ? this.bumperHold + dt : 0;
    if (bothIn) {
      this.deps.hud.setCaption(`两侧受压 · ${Math.max(0, BUMPER_HOLD_SECONDS - this.bumperHold).toFixed(1)} 秒`);
    } else if (pressure > 0.72) {
      this.deps.hud.setCaption('两侧快失守了，别再撞向半圆挡板！');
    } else if (pressure > 0.28) {
      this.deps.hud.setCaption('半圆挡板正在被挤入侧壁');
    } else if (this.hasSelection()) {
      this.deps.hud.setCaption('拖动方向，松手以抛物线发射');
    } else {
      this.deps.hud.setCaption('选一颗水球，拖动瞄准');
    }
    if (pressure > 0.55 && !this.bumperWarned) {
      this.bumperWarned = true;
      this.deps.audio.warning();
      this.deps.hud.pulseDanger();
    } else if (pressure < 0.25) {
      this.bumperWarned = false;
    }
    if (this.bumperHold >= BUMPER_HOLD_SECONDS - 1e-8) this.triggerGameOver();

  }

  private triggerGameOver(): void {
    if (this.over) return;
    this.over = true;
    this.active = false;
    this.deps.score.persist();
    this.deps.hud.setInteractionEnabled(false);
    this.deps.onGameOver();
  }

  private syncHud(): void {
    this.deps.hud.setScore(this.deps.score.score, this.deps.score.bestScore);
    this.deps.hud.setQueue(this.currentLevel, this.nextLevel);
    this.deps.hud.setToolCharges(this.shakeCharges, this.swapCharges);
    this.deps.hud.setMaxLevel(getLevel(this.deps.score.highestLevel));
  }

  private syncTraditional(): void {
    let total = 0;
    for (const body of this.world.bodies) total += body.level.value;
    if (total === this.lastTraditional) return;
    this.lastTraditional = total;
    this.deps.hud.setTraditional(total);
  }
  private spawnCap(): number {
    let maxLevel = 2;
    for (const body of this.world.bodies) maxLevel = Math.max(maxLevel, body.level.value);
    for (const body of this.supply) if (body) maxLevel = Math.max(maxLevel, body.level.value);
    let cap = 4;
    const allowed = Math.floor(maxLevel / 4);
    while (cap * 2 <= allowed && cap < 128) cap *= 2;
    return Math.min(128, Math.max(4, cap));
  }

  private pickSpawn(excludeValue?: number): JellyLevel {
    const cap = this.spawnCap();
    const allEligible = LEVELS.filter((level) => level.value <= cap);
    // A fresh side-entry choice must differ from the waiting ball nearest that
    // wall; otherwise the player sees an immediately duplicated neighbour.
    const filtered = allEligible.filter((level) => level.value !== excludeValue);
    const eligible = filtered.length ? filtered : allEligible;
    // Geometric decay 0.62: 2 is most common, high tiers become rarer.
    const weights = eligible.map((_, index) => 0.62 ** index);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let ticket = this.random() * total;
    for (let i = 0; i < eligible.length; i++) {
      ticket -= weights[i];
      if (ticket <= 0) return eligible[i];
    }
    return eligible[eligible.length - 1];
  }
}
