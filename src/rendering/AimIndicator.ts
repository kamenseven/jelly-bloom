import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  Points,
  PointsMaterial,
  RingGeometry,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import type { JellyLevel } from '../config/levels';
import { GAME_CONFIG, LEVELS } from '../config/levels';
import type { JellyBall } from '../entities/JellyBall';
import type { JellyAssetLibrary } from './JellyMaterial';

interface BeamUniforms {
  [key: string]: { value: unknown };
  uColor: { value: Color };
  uTime: { value: number };
  uOpacity: { value: number };
}

export interface AimUpdate {
  visible: boolean;
  active: boolean;
  level: JellyLevel;
  aimX: number;
  elapsed: number;
  balls: JellyBall[];
  floorY: number;
}

/**
 * The aiming language of the game: a candy ghost above the jar, a dotted
 * gravity guide and a pearl landing halo that rests on top of the current pile.
 */
export class AimIndicator {
  readonly group = new Group();
  private scene: Group;
  private assets: JellyAssetLibrary;
  private ghost = new Group();
  private ghostMesh: Mesh;
  private ghostLabel: Sprite;
  private glow: Sprite;
  private arrow: Sprite;
  private beam: Mesh;
  private beamUniforms: BeamUniforms;
  private dots: Points;
  private dotGlow: Points;
  private dotPositions: Float32Array;
  private dotGeometry: BufferGeometry;
  private dotMaterial: PointsMaterial;
  private dotGlowMaterial: PointsMaterial;
  private landing = new Group();
  private landingRing: Mesh;
  private landingRingMaterial: MeshBasicMaterial;
  private landingOuter: Mesh;
  private landingOuterMaterial: MeshBasicMaterial;
  private landingGlow: Mesh;
  private landingGlowMaterial: MeshBasicMaterial;
  private landingCore: Mesh;
  private landingCoreMaterial: MeshBasicMaterial;
  private labelMaterials = new Map<number, SpriteMaterial>();
  private previewMaterial: MeshPhysicalMaterial | null = null;
  private currentLevel: JellyLevel | null = null;
  private targetX = 0;
  private smoothedX = 0;
  private targetLandingY = 0;
  private landingY = 0;
  private currentRadius = 0.3;
  private active = false;
  private visible = false;
  private levelChangedAt = 0;
  private baseSpawnY = GAME_CONFIG.spawn.y + 0.3;
  private introScale = 0;
  private beamMaterial: ShaderMaterial;
  private readonly tmp = new Vector3();

  constructor(scene: Group, assets: JellyAssetLibrary) {
    this.scene = scene;
    this.assets = assets;
    this.group.name = 'aim-indicator';
    scene.add(this.group);

    // Ghost candy
    const placeholder = LEVELS[0];
    this.ghost.name = 'aim-ghost';
    this.ghostMesh = new Mesh(assets.geometries.pick(1), assets.getPreviewMaterial(placeholder));
    this.ghostLabel = new Sprite(this.labelMaterial(placeholder));
    this.ghostLabel.renderOrder = 13;
    this.ghost.add(this.ghostMesh);
    this.ghost.add(this.ghostLabel);
    this.group.add(this.ghost);

    const glowMat = new SpriteMaterial({
      map: assets.getGlowTexture(),
      color: 0xffb9dc,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      toneMapped: false,
    });
    this.glow = new Sprite(glowMat);
    this.glow.scale.setScalar(1.4);
    this.ghost.add(this.glow);

    const arrowMat = new SpriteMaterial({
      map: assets.getArrowTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    });
    this.arrow = new Sprite(arrowMat);
    this.arrow.scale.setScalar(0.28);
    this.group.add(this.arrow);

    // Soft vertical guide beam.
    this.beamUniforms = {
      uColor: { value: new Color('#ffc2df') },
      uTime: { value: 0 },
      uOpacity: { value: 0.22 },
    };
    this.beamMaterial = new ShaderMaterial({
      uniforms: this.beamUniforms,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uOpacity;
        void main() {
          float fade = smoothstep(0.0, 0.2, vUv.y) * smoothstep(1.0, 0.62, vUv.y);
          float stripes = smoothstep(0.56, 1.0, sin(vUv.y * 58.0 - uTime * 3.2));
          float edge = pow(1.0 - abs(vUv.x - 0.5) * 2.0, 1.4);
          float alpha = (fade * 0.12 + stripes * 0.04) * edge * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      side: DoubleSide,
      toneMapped: false,
    });
    this.beam = new Mesh(new CylinderGeometry(1, 1, 1, 10, 1, true), this.beamMaterial);
    this.beam.renderOrder = 10;
    this.group.add(this.beam);

    // Dotted gravity line.
    this.dotPositions = new Float32Array(18 * 3);
    this.dotGeometry = new BufferGeometry();
    this.dotGeometry.setAttribute('position', new BufferAttribute(this.dotPositions, 3));
    this.dotMaterial = new PointsMaterial({
      map: assets.getGlowTexture(),
      color: 0x9d587b,
      size: 0.13,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      depthTest: false,
      sizeAttenuation: true,
      toneMapped: false,
    });
    this.dots = new Points(this.dotGeometry, this.dotMaterial);
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 25;
    this.group.add(this.dots);

    this.dotGlowMaterial = new PointsMaterial({
      map: assets.getGlowTexture(),
      color: 0xffd6e8,
      size: 0.26,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
      sizeAttenuation: true,
      toneMapped: false,
    });
    this.dotGlow = new Points(this.dotGeometry, this.dotGlowMaterial);
    this.dotGlow.frustumCulled = false;
    this.dotGlow.renderOrder = 24;
    this.group.add(this.dotGlow);

    // Landing halo.
    this.landingRingMaterial = new MeshBasicMaterial({
      color: 0xffd2e8,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
      toneMapped: false,
    });
    const ringGeom = new RingGeometry(0.76, 0.92, 64);
    this.landingRing = new Mesh(ringGeom, this.landingRingMaterial);
    this.landingRing.rotation.x = -Math.PI / 2;
    this.landingRing.renderOrder = 25;
    this.landing.add(this.landingRing);

    this.landingOuterMaterial = new MeshBasicMaterial({
      color: 0x8c5070,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    });
    this.landingOuter = new Mesh(new RingGeometry(0.93, 0.99, 64), this.landingOuterMaterial);
    this.landingOuter.rotation.x = -Math.PI / 2;
    this.landingOuter.renderOrder = 25;
    this.landing.add(this.landingOuter);

    this.landingGlowMaterial = new MeshBasicMaterial({
      map: assets.getGlowTexture(),
      color: 0xffc6e6,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
      toneMapped: false,
    });
    this.landingGlow = new Mesh(new CircleGeometry(1.45, 40), this.landingGlowMaterial);
    this.landingGlow.rotation.x = -Math.PI / 2;
    this.landingGlow.renderOrder = 23;
    this.landing.add(this.landingGlow);

    this.landingCoreMaterial = new MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
      toneMapped: false,
    });
    this.landingCore = new Mesh(new CircleGeometry(0.17, 24), this.landingCoreMaterial);
    this.landingCore.rotation.x = -Math.PI / 2;
    this.landingCore.renderOrder = 26;
    this.landing.add(this.landingCore);

    this.landing.visible = false;
    this.group.add(this.landing);
    this.group.visible = false;

    this.applyLevel(placeholder, 0);
  }

  private labelMaterial(level: JellyLevel): SpriteMaterial {
    const existing = this.labelMaterials.get(level.value);
    if (existing) return existing;
    const material = new SpriteMaterial({
      map: this.assets.getLabelTexture(level),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
      alphaTest: 0.02,
    });
    this.labelMaterials.set(level.value, material);
    return material;
  }

  private applyLevel(level: JellyLevel, elapsed: number): void {
    this.currentLevel = level;
    this.currentRadius = level.radius;
    this.previewMaterial = this.assets.getPreviewMaterial(level);
    this.ghostMesh.material = this.previewMaterial;
    this.ghostMesh.geometry = this.assets.geometries.pick(level.value + 1);
    this.ghostMesh.scale.setScalar(level.radius);
    this.ghostLabel.material = this.labelMaterial(level);
    this.ghostLabel.scale.setScalar(level.radius * 1.55);
    this.ghostLabel.position.set(0, level.radius * 0.34, level.radius * 1.02);
    this.glow.material.color.set(level.glow);
    this.glow.scale.setScalar(level.radius * 2.7);
    this.beamUniforms.uColor.value.set(level.glow);
    this.landingRingMaterial.color.set(level.glow);
    this.landingOuterMaterial.color.set(level.deep);
    this.landingGlowMaterial.color.set(level.pale);
    this.landingCoreMaterial.color.set(level.pale);
    this.dotMaterial.color.set(level.deep);
    this.dotGlowMaterial.color.set(level.glow);
    this.levelChangedAt = elapsed;
    this.introScale = 0;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.group.visible = visible;
    if (!visible) {
      this.landing.visible = false;
      this.active = false;
    }
  }

  setAimX(x: number): void {
    this.targetX = x;
  }

  setActive(active: boolean): void {
    this.active = active;
  }

  playDropPulse(): void {
    this.introScale = -0.6;
  }

  update(dt: number, data: AimUpdate): void {
    if (!data.visible) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    if (!this.currentLevel || this.currentLevel.value !== data.level.value) {
      this.applyLevel(data.level, data.elapsed);
    }
    this.active = data.active;
    this.targetX = data.aimX;

    const damping = this.active ? 16 : 9;
    this.smoothedX += (this.targetX - this.smoothedX) * Math.min(1, damping * dt);
    this.introScale = Math.max(0, this.introScale + dt * 3.6);
    const intro = Math.min(1, this.introScale);

    const bob = Math.sin(data.elapsed * 2.4) * 0.045;
    const pulse = 1 + Math.sin(data.elapsed * 3.3) * 0.014;
    this.ghost.position.set(this.smoothedX, this.baseSpawnY + bob, 0);
    this.ghost.scale.setScalar(intro * pulse);
    this.ghost.rotation.z = Math.sin(data.elapsed * 1.4) * 0.02 - (this.targetX - this.smoothedX) * 0.08;
    this.ghost.rotation.y = Math.sin(data.elapsed * 0.9) * 0.045;

    const R = data.level.radius;
    let landingContact = data.floorY;
    for (const ball of data.balls) {
      if (ball.state !== 'alive') continue;
      const bpx = ball.position.x;
      const bpz = ball.position.z;
      const dx = bpx - this.smoothedX;
      const dz = bpz;
      const hd = Math.hypot(dx, dz);
      const sum = R + ball.getRadius();
      if (hd < sum - 0.002) {
        const centerY = ball.position.y + Math.sqrt(Math.max(0, sum * sum - hd * hd));
        const contact = centerY - R;
        if (contact > landingContact) landingContact = contact;
      }
    }
    this.targetLandingY = landingContact;
    if (!this.active) this.landingY += (this.targetLandingY - this.landingY) * Math.min(1, dt * 8);
    else this.landingY += (this.targetLandingY - this.landingY) * Math.min(1, dt * 15);

    const ghostBottom = this.baseSpawnY + bob - R;
    const beamHeight = Math.max(0.4, ghostBottom - this.landingY - R * 0.2);
    const beamCenterY = this.landingY + R * 0.2 + beamHeight / 2;
    this.beam.visible = this.active && intro > 0.5;
    this.beam.position.set(this.smoothedX, beamCenterY, 0);
    this.beam.scale.set(R * 0.95, beamHeight, R * 0.95);
    this.beamUniforms.uTime.value = data.elapsed;
    this.beamUniforms.uOpacity.value = 1.25 * intro;

    this.arrow.position.set(this.smoothedX, this.baseSpawnY + bob - R - 0.35, 0);
    this.arrow.material.opacity = (this.active ? 0.72 : 0.46) * intro;
    this.arrow.scale.setScalar(0.28 + Math.sin(data.elapsed * 3.1) * 0.012);

    // Dotted guide points, from just below the ghost down to the halo.
    const pointCount = 18;
    const lineTop = this.baseSpawnY + bob - R * 1.15;
    const lineBottom = this.landingY + 0.08;
    for (let i = 0; i < pointCount; i++) {
      const t = i / (pointCount - 1);
      const y = lineTop + (lineBottom - lineTop) * t;
      this.dotPositions[i * 3] = this.smoothedX;
      this.dotPositions[i * 3 + 1] = y;
      this.dotPositions[i * 3 + 2] = 0;
    }
    this.dotGeometry.getAttribute('position').needsUpdate = true;
    this.dots.visible = this.active;
    this.dotGlow.visible = this.active;
    this.dotMaterial.opacity = 0.92 * intro;
    this.dotMaterial.size = 0.13;
    this.dotGlowMaterial.opacity = 0.28 * intro;
    this.dotGlowMaterial.size = 0.3;

    this.landing.position.set(this.smoothedX, this.landingY + 0.02, 0);
    this.landing.visible = this.active && intro > 0.35;
    const landingScale = R * (1.35 + Math.sin(data.elapsed * 3.6) * 0.04);
    this.landingRing.scale.setScalar(landingScale);
    this.landingOuter.scale.setScalar(landingScale * 1.06);
    this.landingGlow.scale.setScalar(R * 2.0);
    this.landingRingMaterial.opacity = 0.98 * intro;
    this.landingOuterMaterial.opacity = 0.5 * intro;
    this.landingGlowMaterial.opacity = 0.38 * intro;
    this.landingCoreMaterial.opacity = 0.58 * intro;
    this.landingCore.scale.setScalar(1 + Math.sin(data.elapsed * 4.2) * 0.12);
    this.landing.rotation.y = data.elapsed * 0.4;

    // Gently fade the guide in when first shown.
    this.glow.material.opacity = (this.active ? 0.34 : 0.18) * intro;
    if (this.previewMaterial) {
      this.previewMaterial.opacity = (this.active ? 0.78 : 0.6) * Math.max(0.25, intro);
    }
  }
}
