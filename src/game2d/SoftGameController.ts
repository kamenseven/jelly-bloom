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

const GAME_RADIUS_SCALE = 0.85;
const SUPPLY_Y = 1.24;
const BUMPER_HOLD_SECONDS = 5;
const SUPPLY_X = [-1.65, -0.55, 0.55, 1.65];
const CHAIN_WINDOW = 0.75;
const MERGE_READY_DELAY = 0.12;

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
  private dropCooldown = 0;
  private shakeCharges = 3;
  private swapCharges = 3;
  private chain = 0;
  private lastMergeAt = -10;
  private over = false;
  private active = false;
  private refillAt = [0, 0, 0, 0];
  private bumperWarned = false;
  private bumperHold = 0;
  private entrySide: 'left' | 'right' = 'left';
  private nextEntryAt = 0;
  private readonly floatingAcceleration = { x: 0, y: 0 };

  constructor(deps: SoftControllerDeps) {
    this.deps = deps;
    this.tuning = { ...DEFAULT_TUNING };
    this.world = new SoftBodyWorld(
      {
        left: -WATER_GAME.container.innerWidth / 2,
        right: WATER_GAME.container.innerWidth / 2,
        floor: WATER_GAME.container.floorY,
        ceiling: WATER_GAME.container.topY,
      },
      this.tuning,
    );
    this.world.bodyAcceleration = (body) => this.supplyAcceleration(body);
    this.world.constrainBody = (body) => this.alignSupply(body);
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
    this.entrySide = 'left';
    this.nextEntryAt = 0;
    for (let i = 0; i < this.supply.length; i++) {
      this.refillAt[i] = i * 0.18;
    }
    this.refillSupply();
    this.currentLevel = this.supply[0]?.level ?? getLevel(2);
    this.nextLevel = this.currentLevel;
    this.syncHud();
    this.deps.hud.setDanger(0);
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
    this.deps.score.update(dt);
  }

  private makeBall(level: JellyLevel, x: number, y: number, vx: number, vy: number): SoftBody {
    return new SoftBody({
      id: ++this.bodySequence,
      level, x, y, vx, vy,
      radius: level.radius * GAME_RADIUS_SCALE,
      nodeCount: this.tuning.nodes,
    }, this.tuning);
  }

  private refillSupply(): void {
    if (this.time < this.nextEntryAt) return;
    const slot = this.supply.findIndex((body, i) => body === null && this.time >= this.refillAt[i]);
    if (slot < 0) return;
    const side = this.entrySide;
    const direction = side === 'left' ? 1 : -1;
    const wall = side === 'left' ? this.world.bounds.left : this.world.bounds.right;
    const level = this.pickSpawn();
    const radius = level.radius * GAME_RADIUS_SCALE;
    const body = this.makeBall(level, wall - direction * (radius + 0.03),
      SUPPLY_Y, direction * 3.6, 0);
    // Waiting choices only become mergeable after they have settled into
    // their row slot; otherwise side entry can fuse two choices immediately.
    body.readyAt = Number.POSITIVE_INFINITY;
    this.supply[slot] = body;
    this.world.addSideEntry(body, side);
    this.entrySide = side === 'left' ? 'right' : 'left';
    this.nextEntryAt = this.time + 0.23;
  }

  private supplyAcceleration(body: SoftBody): { x: number; y: number } | undefined {
    const slot = this.supply.indexOf(body);
    if (slot < 0) return undefined;
    // A soft restoring force keeps the choices near the top. Collisions can
    // displace them, and the incoming balls travel across the same physics space.
    const phase = this.time * 2.2 + slot * Math.PI;
    const x = SUPPLY_X[slot] + Math.sin(phase) * 0.19;
    if (
      !Number.isFinite(body.readyAt) &&
      Math.abs(body.centerX - SUPPLY_X[slot]) < 0.28 &&
      Math.abs(body.centerVX) < 0.65 &&
      Math.abs(body.centerY - SUPPLY_Y) < 0.12
    ) {
      body.readyAt = this.time + 0.15;
    }

    this.floatingAcceleration.x = clamp((x - body.centerX) * 11 - body.centerVX * 2.9, -21, 21);
    this.floatingAcceleration.y = 0;
    return this.floatingAcceleration;
  }

  private alignSupply(body: SoftBody): void {
    if (!this.supply.includes(body)) return;
    const slot = this.supply.indexOf(body);
    if (slot < 0) return;
    body.updateCenter();
    const targetX = SUPPLY_X[slot] + Math.sin(this.time * 2.2 + slot * Math.PI) * 0.19;
    // A fresh ball keeps its side-entry velocity until it reaches the row;
    // settled choices are held much more firmly so the row stays level.
    const pin = Number.isFinite(body.readyAt) ? 0.26 : 0.07;
    const shiftX = (targetX - body.centerX) * pin;
    const shiftY = SUPPLY_Y - body.centerY;
    for (let i = 0; i < body.n; i++) body.correctBodyContact(i, shiftX, shiftY);
    body.centerX = targetX;
    body.centerY = SUPPLY_Y;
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

  private launchVelocity(body: SoftBody): { vx: number; vy: number } {
    const dx = this.aimX - body.centerX;
    const dy = this.aimY - body.centerY;
    const distance = Math.hypot(dx, dy);
    if (distance < 0.06) return { vx: 0, vy: 0 };
    const speed = clamp(distance * 3.7, 4.5, 15);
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
    body.readyAt = this.time;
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
        (Math.random() - 0.5) * 2.5,
        -0.8 - Math.random() * 1.4,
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
        // Do not fuse two supply choices while they are still flying in from
        // the side walls. Once they settle, same-tier waiting balls can still
        // merge (and either one can merge with a launched field ball).
        if (this.supply.includes(a) && this.supply.includes(b)) {
          if (Math.hypot(a.centerVX, a.centerVY) > 0.8 || Math.hypot(b.centerVX, b.centerVY) > 0.8) continue;
        }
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
      const newValue = Math.min(LEVELS[LEVELS.length - 1].value, a.level.value * 2);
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
      if (newValue === a.level.value) {
        if (floating && this.selectedSlot === keptSlot) this.selectedSlot = -1;
        // Already at the maximum tier (2048 x 2048): release the water instead
        // of spawning an invalid body.
        this.merges++;
        this.deps.renderer.spawnMerge(midX, midY, newLevel, 1);
        continue;
      }
      this.chain = this.time - this.lastMergeAt <= CHAIN_WINDOW ? this.chain + 1 : 1;
      this.lastMergeAt = this.time;
      const score = this.deps.score.addMerge(newLevel.value, this.chain);
      const body = new SoftBody(
        {
          id: ++this.bodySequence,
          level: newLevel,
          x: midX,
          y: midY - 0.03,
          radius: newLevel.radius * GAME_RADIUS_SCALE,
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
    this.deps.hud.setDanger(pressure);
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

  private spawnCap(): number {
    let maxLevel = 2;
    for (const body of this.world.bodies) maxLevel = Math.max(maxLevel, body.level.value);
    for (const body of this.supply) if (body) maxLevel = Math.max(maxLevel, body.level.value);
    let cap = 4;
    const allowed = Math.floor(maxLevel / 4);
    while (cap * 2 <= allowed && cap < 256) cap *= 2;
    return Math.min(256, Math.max(4, cap));
  }

  private pickSpawn(): JellyLevel {
    const cap = this.spawnCap();
    const eligible = LEVELS.filter((level) => level.value <= cap);
    // Geometric decay 0.62: 2 is most common, high tiers become rarer.
    const weights = eligible.map((_, index) => 0.62 ** index);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let ticket = Math.random() * total;
    for (let i = 0; i < eligible.length; i++) {
      ticket -= weights[i];
      if (ticket <= 0) return eligible[i];
    }
    return eligible[eligible.length - 1];
  }
}
