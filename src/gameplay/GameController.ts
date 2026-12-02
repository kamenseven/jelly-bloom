import { PerspectiveCamera, Vector3 } from 'three';
import type { Group } from 'three';
import type { JellyLevel } from '../config/levels';
import { GAME_CONFIG, LEVELS, MAX_LEVEL, getLevel } from '../config/levels';
import type { JellyAssetLibrary } from '../rendering/JellyMaterial';
import type { EffectsManager } from '../rendering/EffectsManager';
import type { AimIndicator } from '../rendering/AimIndicator';
import type { PhysicsWorld, JellyBody } from '../physics/PhysicsWorld';
import type { AudioManager } from '../audio/AudioManager';
import type { HUD } from '../ui/HUD';
import { JellyBall } from '../entities/JellyBall';
import type { ScoreManager } from './ScoreManager';
import { clamp } from '../utils/colors';

interface MergeCandidate {
  a: JellyBall;
  b: JellyBall;
  distanceSq: number;
}

export interface GameOverInfo {
  score: number;
  best: number;
  bestLevel: number;
  merges: number;
  isNewRecord: boolean;
  reason: 'overflow' | 'capacity';
}

export interface GameControllerDeps {
  scene: Group;
  assets: JellyAssetLibrary;
  effects: EffectsManager;
  aim: AimIndicator;
  physics: PhysicsWorld;
  hud: HUD;
  audio: AudioManager;
  score: ScoreManager;
  camera: PerspectiveCamera;
  stage: HTMLElement;
  vibrate: (pattern: number | number[]) => void;
  onGameOver: (info: GameOverInfo) => void;
}

/**
 * The heart of the run: deterministic drops, anti-double merges, cascade
 * scoring, danger-line pacing and the theatrical feedback that ties it all
 * to the jelly bodies.
 */
export class GameController {
  private deps: GameControllerDeps;
  private balls: JellyBall[] = [];
  private pool: JellyBall[] = [];
  private currentLevel: JellyLevel = LEVELS[0];
  private nextLevel: JellyLevel = LEVELS[1];
  private aimX = 0;
  private aimActive = false;
  private interactive = false;
  private ended = false;
  private currentTime = 0;
  private cooldownUntil = 0;
  private pendingDrop: { x: number; expiresAt: number } | null = null;
  private chain = 0;
  private lastMergeAt = -999;
  private highestThisRun = 2;
  private merges = 0;
  private bestRunRecordAnnounced = false;
  private levelRecordAnnounced = new Set<number>();
  private dangerSince = 0;
  private dangerUi = 0;
  private warningActive = false;
  private dangerToastShown = false;
  private safeFor = 0;
  private shakeCharges = GAME_CONFIG.tools.shakeCharges;
  private swapCharges = GAME_CONFIG.tools.swapCharges;
  private lastShakeAt = -10;
  private lastSwapAt = -10;
  private lastDustAt = -1;
  private ballSequence = 0;
  private readonly floorY = GAME_CONFIG.container.bottomY;
  private readonly halfWidth = GAME_CONFIG.container.innerWidth / 2;
  private readonly halfDepth = GAME_CONFIG.container.innerDepth / 2;
  private readonly dangerY = GAME_CONFIG.container.dangerY;
  private readonly warningTop = GAME_CONFIG.danger.warningTop;
  private readonly tmpProject = new Vector3();
  private readonly tmpCenter = new Vector3();
  private hasStarted = false;
  private debugNoDanger = false;
  private debugNoMerge = false;

  constructor(deps: GameControllerDeps) {
    this.deps = deps;
  }

  get isInteractive(): boolean {
    return this.interactive;
  }

  get dangerLevel(): number {
    return this.dangerUi;
  }

  get count(): number {
    return this.balls.length;
  }

  get current(): JellyLevel {
    return this.currentLevel;
  }

  get next(): JellyLevel {
    return this.nextLevel;
  }

  get activeBalls(): readonly JellyBall[] {
    return this.balls;
  }

  get mergesCount(): number {
    return this.merges;
  }

  get aimLimit(): number {
    return Math.max(0.2, this.halfWidth - this.currentLevel.radius - 0.045);
  }

  beginRun(): void {
    this.deps.hud.resetTransient();
    this.clearBoard();
    this.hasStarted = true;
    this.ended = false;
    this.interactive = true;
    this.aimActive = false;
    this.currentLevel = LEVELS[0];
    this.nextLevel = this.pickSpawnLevel();
    this.aimX = 0;
    this.chain = 0;
    this.lastMergeAt = -999;
    this.highestThisRun = 2;
    this.merges = 0;
    this.bestRunRecordAnnounced = false;
    this.levelRecordAnnounced.clear();
    this.dangerSince = 0;
    this.dangerUi = 0;
    this.warningActive = false;
    this.dangerToastShown = false;
    this.safeFor = 0;
    this.cooldownUntil = 0;
    this.pendingDrop = null;
    this.shakeCharges = GAME_CONFIG.tools.shakeCharges;
    this.swapCharges = GAME_CONFIG.tools.swapCharges;
    this.lastShakeAt = -10;
    this.lastSwapAt = -10;
    this.lastDustAt = -1;
    this.ballSequence = 0;
    this.deps.score.reset();
    this.deps.effects.clear();
    this.deps.aim.setVisible(true);
    this.deps.aim.setAimX(0);
    this.deps.hud.setScore(0, this.deps.score.bestScore, false);
    this.deps.hud.setBestBaseline(this.deps.score.bestScore);
    this.deps.hud.setMaxLevel(getLevel(this.deps.score.bestLevel));
    this.deps.hud.setQueue(this.currentLevel, this.nextLevel, false);
    this.deps.hud.setToolCharges(this.shakeCharges, this.swapCharges);
    this.deps.hud.setInteractionEnabled(true);
    this.deps.hud.setDanger(0);
    this.deps.hud.setHintVisible(true);
    this.deps.hud.setCaption('轻轻放下，让相同果冻相遇');
  }

  setInteractive(interactive: boolean): void {
    this.interactive = interactive && !this.ended;
    this.deps.hud.setInteractionEnabled(this.interactive);
    this.deps.aim.setVisible(this.interactive);
    if (!this.interactive) this.aimActive = false;
  }

  getAimLimit(): number {
    return this.aimLimit;
  }

  setAim(x: number, active: boolean): void {
    this.aimX = clamp(x, -this.aimLimit, this.aimLimit);
    this.aimActive = active;
  }

  requestDrop(x: number): void {
    if (!this.interactive || this.ended) return;
    this.aimX = clamp(x, -this.aimLimit, this.aimLimit);
    const now = this.currentTime;
    const readyAt = this.cooldownUntil;
    if (now < readyAt - 0.14) {
      return;
    }
    if (now < readyAt) {
      this.pendingDrop = { x: this.aimX, expiresAt: readyAt + 0.16 };
      return;
    }
    this.drop();
  }

  private drop(): void {
    if (!this.interactive || this.ended) return;
    if (this.balls.length >= GAME_CONFIG.physics.maxBalls) {
      this.finishRun('capacity');
      return;
    }
    const level = this.currentLevel;
    const x = clamp(this.aimX, -this.halfWidth + level.radius + 0.02, this.halfWidth - level.radius - 0.02);
    const now = this.currentTime;
    this.acquireBall(level, x, GAME_CONFIG.spawn.y, 0, now, GAME_CONFIG.spawn.initialVy);
    this.cooldownUntil = now + GAME_CONFIG.spawn.cooldownMs / 1000;
    this.pendingDrop = null;
    this.deps.audio.drop();
    this.deps.vibrate(7);
    this.deps.aim.playDropPulse();
    this.deps.hud.setHintVisible(false);
    this.deps.hud.setCaption('让相同等级的果冻轻轻相撞');

    this.currentLevel = this.nextLevel;
    this.nextLevel = this.pickSpawnLevel();
    this.deps.hud.setQueue(this.currentLevel, this.nextLevel, true);
    // The aim range changes when the next candy is larger/smaller.
    this.aimX = clamp(this.aimX, -this.aimLimit, this.aimLimit);
  }

  fixedStep(dt: number, now: number): void {
    if (!this.interactive || this.ended) return;
    this.currentTime = now;
    this.deps.physics.step();
    const recycle: JellyBall[] = [];
    for (const ball of this.balls) {
      if (ball.state !== 'alive') continue;
      // Keep over-energetic merge rebounds inside the jar mouth without
      // touching the fall path of a freshly dropped jelly.
      if (ball.age > 0.4 && ball.body) {
        const pos = ball.body.translation();
        if (pos.y > GAME_CONFIG.container.rimY + 0.25) {
          const v = ball.body.linvel();
          if (v.y > 0) {
            ball.body.setLinvel({ x: v.x, y: 0, z: v.z }, true);
          }
        }
      }
      ball.syncFromPhysics();
      ball.afterPhysicsStep(now, dt);
      if (!Number.isFinite(ball.position.x) || ball.position.y < -3) {
        recycle.push(ball);
      }
    }
    for (const ball of recycle) this.recycleBall(ball);
    this.balls = this.balls.filter((b) => b.state === 'alive');
    this.detectMerges(now);
    this.checkDanger(now, dt);
  }

  frame(dt: number, elapsed: number): void {
    this.currentTime = elapsed;
    for (const ball of this.balls) {
      ball.updateVisual(dt, elapsed);
    }
    this.deps.effects.update(dt, elapsed);

    const aimVisible = this.interactive && !this.ended;
    if (aimVisible) {
      this.deps.aim.update(dt, {
        visible: true,
        active: this.aimActive,
        level: this.currentLevel,
        aimX: this.aimX,
        elapsed,
        balls: this.balls,
        floorY: this.floorY,
      });
    } else {
      this.deps.aim.setVisible(false);
    }

    if (this.pendingDrop && this.currentTime >= this.cooldownUntil && this.currentTime <= this.pendingDrop.expiresAt) {
      const pendingX = this.pendingDrop.x;
      this.pendingDrop = null;
      this.aimX = pendingX;
      this.drop();
    } else if (this.pendingDrop && this.currentTime > this.pendingDrop.expiresAt) {
      this.pendingDrop = null;
    }

    this.deps.hud.setDanger(this.dangerUi);
    this.deps.hud.update(dt);
    this.deps.score.update(dt);
  }

  private detectMerges(now: number): void {
    if (this.debugNoMerge) return;
    const candidates: MergeCandidate[] = [];
    for (let i = 0; i < this.balls.length; i++) {
      const a = this.balls[i];
      if (a.state !== 'alive' || now < a.mergeReadyAt) continue;
      for (let j = i + 1; j < this.balls.length; j++) {
        const b = this.balls[j];
        if (b.state !== 'alive' || now < b.mergeReadyAt) continue;
        if (a.getLevel().value !== b.getLevel().value) continue;
        const sum = a.getRadius() + b.getRadius();
        const threshold = sum * 1.028 + 0.006;
        const dx = a.position.x - b.position.x;
        const dy = a.position.y - b.position.y;
        const dz = a.position.z - b.position.z;
        const distanceSq = dx * dx + dy * dy + dz * dz;
        if (distanceSq <= threshold * threshold) {
          candidates.push({ a, b, distanceSq });
        }
      }
    }
    if (!candidates.length) return;
    candidates.sort((x, y) => x.distanceSq - y.distanceSq);

    const reserved = new Set<JellyBall>();
    for (const candidate of candidates) {
      if (reserved.has(candidate.a) || reserved.has(candidate.b)) continue;
      if (candidate.a.state !== 'alive' || candidate.b.state !== 'alive') continue;
      if (now < candidate.a.mergeReadyAt || now < candidate.b.mergeReadyAt) continue;
      reserved.add(candidate.a);
      reserved.add(candidate.b);
      this.mergeBalls(candidate.a, candidate.b, now);
    }
  }

  private mergeBalls(a: JellyBall, b: JellyBall, now: number): void {
    const level = a.getLevel();
    const sourceA = {
      position: a.position.clone(),
      radius: a.getRadius(),
      level,
      variant: a.variant,
    };
    const sourceB = {
      position: b.position.clone(),
      radius: b.getRadius(),
      level,
      variant: b.variant,
    };

    a.state = 'merging';
    b.state = 'merging';

    const center = this.tmpCenter.copy(a.position).add(b.position).multiplyScalar(0.5);
    center.y += 0.035;
    const rawValue = level.value * 2;
    const newLevel = rawValue > MAX_LEVEL ? LEVELS[LEVELS.length - 1] : getLevel(rawValue);
    const newRadius = newLevel.radius;
    center.x = clamp(center.x, -this.halfWidth + newRadius + 0.02, this.halfWidth - newRadius - 0.02);
    center.z = clamp(center.z, -this.halfDepth + newRadius + 0.02, this.halfDepth - newRadius - 0.02);

    this.recycleBall(a);
    this.recycleBall(b);
    this.balls = this.balls.filter((ball) => ball.state === 'alive');
    this.merges++;

    // Global cascade clock: any merge soon after another is a chain.
    if (now - this.lastMergeAt <= GAME_CONFIG.scoring.chainWindowMs / 1000) {
      this.chain = Math.min(12, this.chain + 1);
    } else {
      this.chain = 1;
    }
    this.lastMergeAt = now;
    const chain = this.chain;

    const mergedBall = this.acquireBall(newLevel, center.x, center.y, center.z, now, 0);
    mergedBall.refreshAfterMerge(now);
    mergedBall.cascade = chain;

    this.nudgeNeighbours(center, newLevel.radius, chain);
    this.deps.effects.merge(sourceA, sourceB, sourceA.position.clone().add(sourceB.position).multiplyScalar(0.5), newLevel, chain);
    this.deps.audio.merge(newLevel, chain);
    this.deps.vibrate(chain >= 3 ? [8, 22, 12, 26, 18] : [10, 18, 10]);

    const previousRunHigh = this.highestThisRun;
    if (newLevel.value > this.highestThisRun) this.highestThisRun = newLevel.value;

    const result = this.deps.score.addMerge(newLevel.value, chain);
    this.deps.hud.setScore(this.deps.score.score, this.deps.score.bestScore);
    this.deps.hud.setMaxLevel(getLevel(this.deps.score.bestLevel));
    if (this.chain >= 2) this.deps.hud.showCombo(this.chain);

    const { x: screenX, y: screenY } = this.projectToStage(center);
    this.deps.hud.showFloatingScore(screenX, screenY, result.points, newLevel, chain);

    const didLevelUp = newLevel.value > previousRunHigh;
    if (didLevelUp) {
      this.deps.hud.showLevelUp(newLevel);
    } else if (result.newLevelRecord && !this.levelRecordAnnounced.has(newLevel.value)) {
      this.levelRecordAnnounced.add(newLevel.value);
      this.deps.hud.showLevelUp(newLevel);
    }

    if (result.newRecord && !this.bestRunRecordAnnounced) {
      this.bestRunRecordAnnounced = true;
      this.deps.audio.newRecord();
      // Keep the feedback choreography clean: the jelly-up ribbon is already
      // the star of this merge.
      if (!didLevelUp) this.deps.hud.showToast('新的最高分！继续保持这份柔软。', 2100);
    }
    this.deps.hud.setCaption(chain >= 3 ? `甜蜜连锁 ×${chain}！` : '让相同等级的果冻轻轻相撞');
  }

  /**
   * A very light outward nudge keeps a freshly merged, slightly-too-big
   * jelly from wedging itself explosively into its neighbours.
   */
  private nudgeNeighbours(center: Vector3, radius: number, chain: number): void {
    const power = 0.08 + Math.min(chain, 6) * 0.012;
    for (const ball of this.balls) {
      if (ball.state !== 'alive' || !ball.body) continue;
      const dx = ball.position.x - center.x;
      const dy = ball.position.y - center.y;
      const dz = ball.position.z - center.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (distance > radius + ball.getRadius() + 0.18 || distance < 0.0001) continue;
      const impulseScale = power / distance;
      ball.body.wakeUp();
      ball.body.applyImpulse(
        {
          x: dx * impulseScale * 0.35,
          y: Math.max(0.02, dy) * impulseScale * 0.22 + 0.018,
          z: dz * impulseScale * 0.35,
        },
        true,
      );
    }
  }

  private checkDanger(now: number, dt: number): void {
    if (this.ended) return;
    if (this.debugNoDanger) {
      this.dangerUi = 0;
      this.dangerSince = 0;
      this.warningActive = false;
      return;
    }
    let overLine = false;
    let highestTop: number = this.floorY;
    for (const ball of this.balls) {
      if (ball.state !== 'alive') continue;
      // Ignore fresh drops and brand-new merged jellies while they are still
      // in transit — the danger line is about a settled, overflowing pile.
      if (ball.age < 0.85) continue;
      const top = ball.position.y + ball.getRadius() * 0.9;
      if (top > highestTop) highestTop = top;
      if (top > this.dangerY) overLine = true;
    }

    const proximity = clamp((highestTop - this.warningTop) / (this.dangerY - this.warningTop), 0, 1);
    if (overLine) {
      this.safeFor = 0;
      if (this.dangerSince <= 0) this.dangerSince = now;
      const overFor = now - this.dangerSince;
      const grace = GAME_CONFIG.danger.graceSeconds;
      const build = GAME_CONFIG.danger.buildSeconds;
      const progress = clamp((overFor - grace) / build, 0, 1);
      this.dangerUi = Math.max(0.44, 0.44 + progress * 0.56);
      if (!this.warningActive) {
        this.warningActive = true;
        this.deps.audio.warning();
        this.deps.hud.pulseDanger();
      }
      if (!this.dangerToastShown && overFor > 0.6) {
        this.dangerToastShown = true;
        this.deps.hud.showToast('危险！果冻堆超过危险线了', 2400);
      }
      if (this.dangerUi > 0.65) {
        this.deps.audio.warning();
      }
      if (overFor >= grace + build) {
        this.finishRun('overflow');
      }
      return;
    }

    // A small safe margin absorbs one-frame bounces without forgiving a
    // genuinely overflowing pile.
    if (this.dangerSince > 0) {
      this.safeFor += dt;
      if (this.safeFor >= 0.28) {
        this.dangerSince = 0;
        this.dangerToastShown = false;
        this.safeFor = 0;
      }
    }
    const target = proximity * 0.72;
    this.dangerUi += (target - this.dangerUi) * Math.min(1, dt * 6);
    if (this.dangerUi < 0.004) this.dangerUi = 0;
    if (proximity > 0.76 && !this.warningActive) {
      this.warningActive = true;
      this.deps.audio.warning();
      this.deps.hud.pulseDanger();
    } else if (proximity < 0.5) {
      this.warningActive = false;
    }
  }

  private finishRun(reason: 'overflow' | 'capacity'): void {
    if (this.ended) return;
    this.ended = true;
    this.interactive = false;
    this.aimActive = false;
    this.pendingDrop = null;
    this.deps.aim.setVisible(false);
    this.deps.hud.setInteractionEnabled(false);
    this.deps.hud.setDanger(1);
    this.deps.score.persist(true);
    this.deps.onGameOver({
      score: this.deps.score.score,
      best: this.deps.score.bestScore,
      bestLevel: this.deps.score.bestLevel,
      merges: this.merges,
      isNewRecord: this.deps.score.newRecordThisRun,
      reason,
    });
  }

  useShake(): void {
    if (!this.interactive || this.ended) return;
    if (this.currentTime - this.lastShakeAt < 0.4) return;
    if (this.shakeCharges <= 0) return;
    this.lastShakeAt = this.currentTime;
    this.shakeCharges--;
    this.deps.hud.setToolCharges(this.shakeCharges, this.swapCharges);
    const bodies = this.balls
      .filter((b) => b.state === 'alive' && b.body)
      .map((b) => ({ body: b.body!, radius: b.getRadius() }));
    this.deps.physics.applyShakeImpulse(bodies);
    this.deps.effects.shakePuff();
    this.deps.audio.toolShake();
    this.deps.vibrate([10, 35, 12]);
    this.deps.hud.showToast('轻轻一摇，果冻们晃起来了', 1500);
  }

  useSwap(): void {
    if (!this.interactive || this.ended) return;
    if (this.currentTime - this.lastSwapAt < 0.25) return;
    if (this.swapCharges <= 0) return;
    this.lastSwapAt = this.currentTime;
    this.swapCharges--;
    const tmp = this.currentLevel;
    this.currentLevel = this.nextLevel;
    this.nextLevel = tmp;
    this.aimX = clamp(this.aimX, -this.aimLimit, this.aimLimit);
    this.deps.hud.setQueue(this.currentLevel, this.nextLevel, true);
    this.deps.hud.setToolCharges(this.shakeCharges, this.swapCharges);
    this.deps.audio.toolSwap();
    this.deps.vibrate(9);
    this.deps.hud.showToast(`换成了 Lv.${this.currentLevel.value} ${this.currentLevel.name}`, 1300);
  }

  private acquireBall(
    level: JellyLevel,
    x: number,
    y: number,
    z: number,
    now: number,
    vy = 0,
  ): JellyBall {
    let ball = this.pool.pop();
    if (!ball) {
      ball = new JellyBall(this.deps.assets, this.deps.scene);
    }
    const id = ++this.ballSequence;
    const variant = (id * 7 + 3) % this.deps.assets.geometries.geometries.length;
    ball.configure(level, id, variant);
    ball.onImpact = (info) => this.handleImpact(info);
    const body: JellyBody = this.deps.physics.createJelly(level.radius, level.mass, x, y, z, vy);
    ball.bindBody(body.body, body.collider, now);
    ball.syncFromPhysics();
    this.balls.push(ball);
    return ball;
  }

  private recycleBall(ball: JellyBall): void {
    if (ball.state === 'dead') return;
    ball.state = 'dead';
    if (ball.body) {
      this.deps.physics.removeJelly({ body: ball.body, collider: ball.collider! });
    }
    ball.body = null;
    ball.collider = null;
    ball.onImpact = null;
    ball.root.visible = false;
    const index = this.balls.indexOf(ball);
    if (index >= 0) this.balls.splice(index, 1);
    if (this.pool.length < GAME_CONFIG.physics.maxBalls + 12) {
      this.pool.push(ball);
    }
  }

  private handleImpact(info: { ball: JellyBall; strength: number; worldPosition: Vector3 }): void {
    if (!this.interactive) return;
    if (info.strength > 1.8) {
      this.deps.audio.land(info.strength, info.ball.getLevel());
    }
    if (info.strength > 3.4 && this.currentTime - this.lastDustAt > 0.075) {
      this.lastDustAt = this.currentTime;
      this.deps.effects.impactBurst(info.worldPosition, info.ball.getLevel(), info.strength);
    }
  }

  private pickSpawnLevel(): JellyLevel {
    const weights: Array<[number, number]> = [
      [2, 66],
      [4, 25],
    ];
    if (this.deps.score.highestLevel >= 8) weights.push([8, 12]);
    if (this.deps.score.highestLevel >= 32) weights.push([16, 5]);
    if (this.deps.score.highestLevel >= 96) weights.push([32, 2]);
    let total = 0;
    for (const [, weight] of weights) total += weight;
    let roll = Math.random() * total;
    for (const [value, weight] of weights) {
      roll -= weight;
      if (roll <= 0) return getLevel(value);
    }
    return LEVELS[0];
  }

  private projectToStage(position: Vector3): { x: number; y: number } {
    this.tmpProject.copy(position).project(this.deps.camera);
    const rect = this.deps.stage.getBoundingClientRect();
    const width = rect.width || 1;
    const height = rect.height || 1;
    return {
      x: clamp((this.tmpProject.x * 0.5 + 0.5) * width, 34, width - 34),
      y: clamp((-this.tmpProject.y * 0.5 + 0.5) * height, 72, height - 60),
    };
  }

  private clearBoard(): void {
    for (const ball of [...this.balls]) {
      this.recycleBall(ball);
    }
    this.balls.length = 0;
    this.deps.effects.clear();
    this.deps.aim.setVisible(false);
  }

  reset(): void {
    this.clearBoard();
    this.ended = false;
    this.interactive = false;
    this.hasStarted = false;
    this.deps.hud.setInteractionEnabled(false);
  }

  get hasRun(): boolean {
    return this.hasStarted;
  }

  // ── Development / QA helpers ────────────────────────────────────────────
  // Only exposed through window.__JELLY_DEBUG__ in dev builds.
  debugSetNoDanger(enabled: boolean): void {
    this.debugNoDanger = enabled;
  }

  debugSetNoMerge(enabled: boolean): void {
    this.debugNoMerge = enabled;
  }

  debugSpawnPair(value = 16, x = 0, y = 3.8): void {
    if (!this.hasStarted) return;
    const level = getLevel(value);
    const now = this.currentTime;
    const a = this.acquireBall(level, x, y, 0, now, 0);
    const b = this.acquireBall(level, x, y + level.radius * 2.02, 0, now, 0);
    a.mergeReadyAt = 0;
    b.mergeReadyAt = 0;
    a.state = 'alive';
    b.state = 'alive';
  }

  debugSpawn(value: number, x = 0, y = 4.5): void {
    if (!this.hasStarted) return;
    const level = getLevel(value);
    this.acquireBall(level, x, y, 0, this.currentTime, 0);
  }

  debugForceGameOver(): void {
    if (!this.ended) this.finishRun('overflow');
  }

  debugSnapshot(): {
    balls: Array<{ id: number; value: number; x: number; y: number; z: number }>;
    score: number;
    chain: number;
    danger: number;
    current: number;
    next: number;
    ended: boolean;
  } {
    return {
      balls: this.balls.map((b) => ({
        id: b.id,
        value: b.getLevel().value,
        x: b.position.x,
        y: b.position.y,
        z: b.position.z,
      })),
      score: this.deps.score.score,
      chain: this.chain,
      danger: this.dangerUi,
      current: this.currentLevel.value,
      next: this.nextLevel.value,
      ended: this.ended,
    };
  }
}
