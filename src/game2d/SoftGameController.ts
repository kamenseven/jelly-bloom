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
import type { SoftGameRenderer } from './SoftGameRenderer';

export interface SoftControllerDeps {
  renderer: SoftGameRenderer;
  hud: HUD;
  audio: AudioManager;
  score: ScoreManager;
  haptics: (pattern: number | number[]) => void;
  onGameOver: () => void;
}

const SPAWN_VALUES = [2, 2, 2, 2, 4, 4, 4, 8, 8, 16];
const GAME_RADIUS_SCALE = 1.28;
const CHAIN_WINDOW = 0.75;
const MERGE_READY_DELAY = 0.12;

export class SoftGameController {
  readonly world: SoftBodyWorld;
  tuning: SoftBodyTuning;
  currentLevel: JellyLevel;
  nextLevel: JellyLevel;
  aimX = 0;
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
  private dangerTimer = 0;
  private warningCooldown = 0;
  private over = false;
  private active = false;

  constructor(deps: SoftControllerDeps) {
    this.deps = deps;
    this.tuning = { ...DEFAULT_TUNING };
    this.world = new SoftBodyWorld(
      {
        left: -WATER_GAME.container.innerWidth / 2,
        right: WATER_GAME.container.innerWidth / 2,
        floor: WATER_GAME.container.floorY,
      },
      this.tuning,
    );
    this.currentLevel = getLevel(2);
    this.nextLevel = getLevel(2);
  }

  start(): void {
    this.world.clear();
    this.world.tuning = this.tuning;
    this.world.resetStats();
    this.time = 0;
    this.merges = 0;
    this.chain = 0;
    this.lastMergeAt = -10;
    this.dropCooldown = 0;
    this.shakeCharges = 3;
    this.swapCharges = 3;
    this.aimX = 0;
    this.dragging = false;
    this.danger = 0;
    this.dangerTimer = 0;
    this.warningCooldown = 0;
    this.over = false;
    this.active = true;
    this.bodySequence = 0;
    this.currentLevel = getLevel(2);
    this.nextLevel = this.pickSpawn();
    this.syncHud();
    this.deps.hud.setDanger(0);
    this.deps.hud.setInteractionEnabled(true);
    this.deps.hud.setCaption('拖动瞄准，松手投入玻璃缸');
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
    this.warningCooldown = Math.max(0, this.warningCooldown - dt);
    this.world.step(dt);

    for (let i = this.world.bodies.length - 1; i >= 0; i--) {
      const body = this.world.bodies[i];
      if (body.popPhase < 1) body.popPhase = Math.min(1, body.popPhase + dt * 2.8);
    }

    this.resolveMerges();
    this.updateDanger(dt);
    this.deps.score.update(dt);
  }

  /** Called by input with a world x. The caller controls release timing. */
  setAim(worldX: number, dragging: boolean): void {
    if (!this.active || this.over) return;
    const half = WATER_GAME.container.innerWidth / 2;
    const r = this.currentLevel.radius * GAME_RADIUS_SCALE;
    this.aimX = clamp(worldX, -half + r + 0.06, half - r - 0.06);
    this.dragging = dragging;
  }

  releaseDrop(): boolean {
    if (!this.active || this.over || this.dropCooldown > 0) return false;
    const max = WATER_GAME.gameplay.maxBodies;
    if (this.world.bodies.length >= max) {
      this.triggerGameOver();
      return false;
    }
    const level = this.currentLevel;
    const body = new SoftBody(
      {
        id: ++this.bodySequence,
        level,
        x: this.aimX,
        y: WATER_GAME.container.spawnY,
        radius: level.radius * GAME_RADIUS_SCALE,
        nodeCount: this.tuning.nodes,
        vx: 0,
        vy: 0.2,
        seed: this.bodySequence * 5.37 + level.value * 0.23,
      },
      this.tuning,
    );
    body.popPhase = 1;
    this.world.addBody(body);
    this.dropCooldown = WATER_GAME.gameplay.dropCooldown;
    this.deps.audio.drop();
    this.deps.haptics(7);
    this.currentLevel = this.nextLevel;
    this.nextLevel = this.pickSpawn();
    this.deps.hud.setQueue(this.currentLevel, this.nextLevel);
    this.deps.renderer.spawnToolPulse(this.aimX, -0.35, level.pale);
    this.dragging = false;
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
    const swap = this.currentLevel;
    this.currentLevel = this.nextLevel;
    this.nextLevel = swap;
    this.deps.hud.setToolCharges(this.shakeCharges, this.swapCharges);
    this.deps.hud.setQueue(this.currentLevel, this.nextLevel);
    this.deps.audio.toolSwap();
    this.deps.haptics(5);
    return true;
  }

  get current(): JellyLevel {
    return this.currentLevel;
  }

  get canDrop(): boolean {
    return this.active && !this.over && this.dropCooldown <= 0;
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

  getAimState(): { x: number; level: JellyLevel; radius: number; dragging: boolean; visible: boolean } {
    return {
      x: this.aimX,
      level: this.currentLevel,
      radius: this.currentLevel.radius * GAME_RADIUS_SCALE,
      dragging: this.dragging,
      visible: this.active && !this.over,
    };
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
      }
    }
    if (candidates.length === 0) return;

    for (const [a, b] of candidates) {
      const midX = (a.centerX + b.centerX) * 0.5;
      const midY = (a.centerY + b.centerY) * 0.5;
      const newValue = Math.min(LEVELS[LEVELS.length - 1].value, a.level.value * 2);
      const newLevel = getLevel(newValue);
      this.world.removeBody(a);
      this.world.removeBody(b);
      if (newValue === a.level.value) {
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
          vy: -0.35,
          seed: this.bodySequence * 7.73 + newLevel.value * 0.31,
        },
        this.tuning,
      );
      body.popPhase = 0;
      body.readyAt = this.time + MERGE_READY_DELAY;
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

  private updateDanger(dt: number): void {
    let highestTop = Infinity;
    for (const body of this.world.bodies) {
      if (body.merging) continue;
      // Falling balloons cross the danger line on their way down; only a
      // supported, settled body can actually pile above it. Falling bodies have
      // a large downward velocity, which the danger check ignores.
      if (body.age < 1.2) continue;
      if (body.centerY < 0.35) continue;
      if (body.centerVY > 2.6 || body.centerVY < -2.6) continue;
      if (body.top < highestTop) highestTop = body.top;
    }
    if (!Number.isFinite(highestTop)) {
      this.danger = Math.max(0, this.danger - dt * 2.4);
      this.deps.hud.setDanger(this.danger);
      return;
    }
    const line = WATER_GAME.container.dangerY;
    const warning = WATER_GAME.container.warningY;
    const severity = clamp((warning - highestTop) / (warning - line), 0, 1);
    this.danger = severity;
    this.deps.hud.setDanger(severity);

    if (severity > 0.52 && this.warningCooldown <= 0) {
      this.deps.audio.warning();
      this.deps.hud.pulseDanger();
      this.warningCooldown = 2.4;
    }

    if (highestTop < line) {
      this.dangerTimer += dt;
      if (this.dangerTimer > WATER_GAME.gameplay.dangerGrace) this.triggerGameOver();
    } else {
      this.dangerTimer = Math.max(0, this.dangerTimer - dt * 2.2);
    }
    if (this.world.bodies.length > WATER_GAME.gameplay.maxBodies) {
      this.triggerGameOver();
    }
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

  private pickSpawn(): JellyLevel {
    const value = SPAWN_VALUES[Math.floor(Math.random() * SPAWN_VALUES.length)];
    return getLevel(value);
  }
}
