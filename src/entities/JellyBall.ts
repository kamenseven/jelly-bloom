import {
  Group,
  Mesh,
  Quaternion,
  Sprite,
  Vector3,
} from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { JellyLevel } from '../config/levels';
import { GAME_CONFIG, LEVELS } from '../config/levels';
import type { JellyAssetLibrary } from '../rendering/JellyMaterial';
import { clamp, easeOutBack } from '../utils/colors';
import { UP } from '../utils/math';

const LABEL_DIRECTION = new Vector3(0, Math.sin(GAME_CONFIG.camera.pitch), Math.cos(GAME_CONFIG.camera.pitch)).normalize();
const TMP_DV = new Vector3();
const TMP_AXIS = new Vector3();
const TMP_QUAT = new Quaternion();
const SPRING_K = 168;
const SPRING_C = 11.2;

export type BallState = 'alive' | 'merging' | 'dead';

export interface ImpactInfo {
  ball: JellyBall;
  strength: number;
  worldPosition: Vector3;
  axis: Vector3;
}

/**
 * One jelly in the jar.
 *
 * Rapier owns the rigid body. Everything below owns the *soft* theatrical
 * layer: the squish spring, wobble, candy label, bubble-pop spawn and the
 * slightly irregular hand-pressed silhouette. Visuals can never influence
 * the simulation; they only listen to it.
 */
export class JellyBall {
  root = new Group();
  private deform = new Group();
  private mesh: Mesh;
  private label: Sprite;
  private assets: JellyAssetLibrary;
  private level!: JellyLevel;
  private labelBaseScale = 1;

  body: RAPIER.RigidBody | null = null;
  collider: RAPIER.Collider | null = null;
  state: BallState = 'dead';
  id = -1;
  age = 0;
  bornAt = 0;
  mergeReadyAt = 0;
  /** A unique chain tag lets the merge system award cascade multipliers. */
  cascade = 0;
  isResting = false;
  landed = false;
  private lastVelocity = new Vector3();
  private squash = 0;
  private squashVelocity = 0;
  private squashAxis = new Vector3(0, 1, 0);
  private wobblePhase = 0;
  private popT = 0;
  private popDuration = 0.62;
  private popStartScale = 0.18;
  private popDelay = 0;
  private popping = false;
  variant = 0;
  private impactCooldown = 0;
  private wasAboveDanger = false;
  private visualDepthOffset = 0;
  onImpact: ((info: ImpactInfo) => void) | null = null;
  private readonly worldPos = new Vector3();
  private readonly rigidRotation = new Quaternion();

  constructor(assets: JellyAssetLibrary, scene: Group) {
    this.assets = assets;
    const placeholder = LEVELS[0];
    this.mesh = new Mesh(assets.geometries.pick(0), assets.getMaterial(placeholder));
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
    this.deform.add(this.mesh);
    this.root.add(this.deform);
    this.label = new Sprite(assets.getLabelMaterial(placeholder));
    this.label.renderOrder = 5;
    this.root.add(this.label);
    this.label.visible = false;
    this.root.visible = false;
    this.root.name = 'jelly';
    scene.add(this.root);
  }

  configure(level: JellyLevel, id: number, variant: number): void {
    this.level = level;
    this.id = id;
    this.variant = variant;
    // Puzzle physics lives in a clean, readable presentation plane; a tiny
    // visual-only depth offset gives the pile a richer, layered 3D silhouette.
    this.visualDepthOffset = (Math.sin(id * 91.73 + level.value * 0.37) * 0.5) * 0.24;
    this.wobblePhase = (id * 2.399 + level.value * 0.618) % (Math.PI * 2);
    this.mesh.geometry = this.assets.geometries.pick(variant);
    this.mesh.material = this.assets.getMaterial(level);
    this.label.material = this.assets.getLabelMaterial(level);
    this.labelBaseScale = level.radius * 1.55;
    this.label.scale.setScalar(this.labelBaseScale);
    this.label.visible = true;
    this.state = 'alive';
    this.age = 0;
    this.landed = false;
    this.isResting = false;
    this.cascade = 0;
    this.squash = 0;
    this.squashVelocity = 0;
    this.lastVelocity.set(0, 0, 0);
    this.impactCooldown = 0;
    this.root.visible = true;
    this.root.rotation.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.deform.quaternion.identity();
    this.deform.scale.setScalar(1);
    this.mesh.scale.setScalar(level.radius);
    this.mesh.quaternion.identity();
    this.label.position.copy(LABEL_DIRECTION).multiplyScalar(level.radius * 1.02);
    this.label.center.set(0.5, 0.5);
    this.popping = false;
    this.popT = 0;
    this.popDelay = 0;
    this.mergeReadyAt = 0;
    this.wasAboveDanger = false;
    this.onImpact = null;
    // A tiny seed wobble makes every new arrival feel alive.
    this.squash = 0.035;
    this.squashVelocity = 0.3;
  }

  bindBody(body: RAPIER.RigidBody, collider: RAPIER.Collider, now: number): void {
    this.body = body;
    this.collider = collider;
    this.bornAt = now;
    this.age = 0;
    this.mergeReadyAt = now + 0.34;
    this.lastVelocity.set(0, 0, 0);
    this.popStartScale = 1;
    this.popDelay = 0;
    this.popping = false;
    this.syncFromPhysics();
  }

  spawnPop(now: number, delay = 0): void {
    this.popping = true;
    this.popT = 0;
    this.popDelay = delay;
    this.bornAt = now;
    this.popStartScale = 0.2;
    this.popDuration = 0.62;
    this.state = 'alive';
    this.label.visible = false;
    if (delay > 0) {
      this.root.visible = false;
    }
  }

  refreshAfterMerge(now: number): void {
    this.mergeReadyAt = now + 0.26;
    this.cascade = this.cascade + 1;
    this.spawnPop(now, 0.145);
    this.mesh.scale.setScalar(this.level.radius);
  }

  getLevel(): JellyLevel {
    return this.level;
  }

  getRadius(): number {
    return this.level.radius;
  }

  getMass(): number {
    return this.level.mass;
  }

  get position(): Vector3 {
    return this.worldPos;
  }

  syncFromPhysics(): void {
    if (!this.body) return;
    const t = this.body.translation();
    this.root.position.set(t.x, t.y, t.z + this.visualDepthOffset);
    const r = this.body.rotation();
    this.rigidRotation.set(r.x, r.y, r.z, r.w);
    this.mesh.quaternion.copy(this.rigidRotation);
    this.worldPos.set(t.x, t.y, t.z);
  }

  /** Called after every fixed physics step. */
  afterPhysicsStep(now: number, dt: number): void {
    if (!this.body || this.state !== 'alive') return;
    this.age += dt;
    this.impactCooldown = Math.max(0, this.impactCooldown - dt);

    const v = this.body.linvel();
    if (this.age > 0.14) {
      TMP_DV.set(v.x - this.lastVelocity.x, v.y - this.lastVelocity.y, v.z - this.lastVelocity.z);
      const strength = TMP_DV.length();
      if (strength > 1.55 && this.impactCooldown <= 0) {
        this.impactCooldown = 0.085;
        TMP_AXIS.copy(TMP_DV).normalize();
        if (TMP_AXIS.lengthSq() < 0.01) TMP_AXIS.set(0, 1, 0);
        const impulse = clamp((strength - 1.2) * 0.18, 0.04, 1.1);
        this.squash = Math.min(0.48, this.squash + impulse * 0.34);
        this.squashVelocity = Math.min(10.5, this.squashVelocity + impulse * 2.6);
        this.squashAxis.copy(TMP_AXIS);
        this.landed = true;
        if (this.onImpact) {
          // Effect listeners are synchronous and never retain these vectors.
          this.onImpact({
            ball: this,
            strength,
            worldPosition: this.worldPos,
            axis: this.squashAxis,
          });
        }
      }
    }
    this.lastVelocity.set(v.x, v.y, v.z);
    const speed = this.lastVelocity.length();
    this.isResting = speed < 0.08 && this.age > 0.65;
  }

  updateVisual(dt: number, elapsed: number): void {
    if (!this.body || this.state === 'dead') return;
    this.syncFromPhysics();

    // A merged jelly stays invisible for a beat while the two ghost jellies
    // kiss in the centre, then pops into existence.
    if (this.popping && this.popDelay > 0) {
      this.popDelay -= dt;
      if (this.popDelay > 0) {
        this.root.visible = false;
        return;
      }
      this.root.visible = true;
    }

    // Directional jelly spring: impacted axis compresses, perpendicular axes bulge.
    this.squashVelocity += (-SPRING_K * this.squash - SPRING_C * this.squashVelocity) * dt;
    this.squash += this.squashVelocity * dt;
    if (this.squash < -0.18) {
      this.squash = -0.18;
      this.squashVelocity *= -0.35;
    } else if (this.squash > 0.6) {
      this.squash = 0.6;
      this.squashVelocity *= -0.4;
    }

    const breath = 1 + Math.sin(elapsed * 2.2 + this.wobblePhase) * 0.0065;
    let pop = 1;
    if (this.popping) {
      this.popT += dt;
      const t = clamp(this.popT / this.popDuration, 0, 1);
      pop = this.popStartScale + (1 - this.popStartScale) * easeOutBack(t, 2.9);
      if (t < 0.45) {
        // A tiny flurry of wobble as the new jelly inflates.
        this.squash += Math.sin(t * 24) * 0.012;
      }
      if (t >= 1) {
        this.popping = false;
        pop = 1;
      }
      const labelAlpha = clamp((t - 0.06) / 0.38, 0, 1);
      this.label.visible = labelAlpha > 0.22;
      this.label.scale.setScalar(this.labelBaseScale * Math.max(0.2, pop));
    } else {
      this.label.visible = true;
      this.label.scale.setScalar(this.labelBaseScale);
    }

    const squash = this.squash;
    const s = clamp(squash, -0.16, 0.48);
    const along = Math.max(0.5, (1 - s) * breath * pop);
    const perp = Math.max(0.5, (1 + s * 0.42) * breath * pop);
    this.deform.quaternion.copy(TMP_QUAT.setFromUnitVectors(UP, this.squashAxis));
    this.deform.scale.set(perp, along, perp);
    this.label.position
      .copy(LABEL_DIRECTION)
      .multiplyScalar(this.level.radius * (1.0 + s * 0.03) * (0.55 + 0.45 * pop));
    this.label.position.y += this.level.radius * 0.01;
  }

  dispose(): void {
    this.body = null;
    this.collider = null;
    this.state = 'dead';
    this.root.removeFromParent();
    this.onImpact = null;
  }
}
