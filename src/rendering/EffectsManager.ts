import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  Points,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { LEVELS } from '../config/levels';
import type { JellyLevel } from '../config/levels';
import type { JellyAssetLibrary } from './JellyMaterial';

const MAX_PARTICLES = 420;
const MAX_GHOSTS = 16;
const MAX_SPRITES = 18;
const TAU = Math.PI * 2;

interface Particle {
  active: boolean;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  gravity: number;
  drag: number;
  r: number;
  g: number;
  b: number;
  fadeIn: number;
}

interface GhostSlot {
  group: Group;
  mesh: Mesh;
  sprite: Sprite;
  active: boolean;
  t: number;
  duration: number;
  from: Vector3;
  to: Vector3;
  fromScale: number;
  wobble: number;
}

interface SpriteFx {
  sprite: Sprite;
  material: SpriteMaterial;
  active: boolean;
  t: number;
  duration: number;
  fromScale: number;
  toScale: number;
  fromOpacity: number;
  rotationSpeed: number;
}

export interface MergeGhostSource {
  position: Vector3;
  radius: number;
  level: JellyLevel;
  variant: number;
}

export class EffectsManager {
  private scene: Group;
  private assets: JellyAssetLibrary;
  private particles: Particle[] = [];
  private positions: Float32Array;
  private colors: Float32Array;
  private sizes: Float32Array;
  private opacities: Float32Array;
  private points: Points;
  private particleMaterial: ShaderMaterial;
  private particleGeometry: BufferGeometry;
  private particleCursor = 0;
  private ghosts: GhostSlot[] = [];
  private flashes: SpriteFx[] = [];
  private rings: SpriteFx[] = [];
  private group = new Group();
  private readonly tmpColor = new Color();

  constructor(scene: Group, assets: JellyAssetLibrary) {
    this.scene = scene;
    this.assets = assets;
    this.group.name = 'jelly-effects';
    scene.add(this.group);
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.colors = new Float32Array(MAX_PARTICLES * 3);
    this.sizes = new Float32Array(MAX_PARTICLES);
    this.opacities = new Float32Array(MAX_PARTICLES);

    this.particleGeometry = new BufferGeometry();
    this.particleGeometry.setAttribute('position', new BufferAttribute(this.positions, 3));
    this.particleGeometry.setAttribute('aColor', new BufferAttribute(this.colors, 3));
    this.particleGeometry.setAttribute('aSize', new BufferAttribute(this.sizes, 1));
    this.particleGeometry.setAttribute('aOpacity', new BufferAttribute(this.opacities, 1));
    this.particleGeometry.setDrawRange(0, 0);

    this.particleMaterial = new ShaderMaterial({
      uniforms: {
        uMap: { value: assets.getParticleTexture() },
        uViewScale: { value: 800 },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aOpacity;
        uniform float uViewScale;
        varying vec3 vColor;
        varying float vOpacity;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = max(1.0, aSize * uViewScale / max(0.1, -mvPosition.z));
          vColor = aColor;
          vOpacity = aOpacity;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vOpacity;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float alpha = tex.a * vOpacity;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(vColor * (1.15 + tex.a * 0.4), alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      toneMapped: false,
    });
    this.points = new Points(this.particleGeometry, this.particleMaterial);
    this.points.frustumCulled = false;
    this.points.renderOrder = 12;
    this.group.add(this.points);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        px: 0,
        py: 0,
        pz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 0.05,
        gravity: -5,
        drag: 1.2,
        r: 1,
        g: 1,
        b: 1,
        fadeIn: 0,
      });
    }

    const placeholder = LEVELS[0];
    for (let i = 0; i < MAX_GHOSTS; i++) {
      const group = new Group();
      const mesh = new Mesh(assets.geometries.pick(i), assets.getMaterial(placeholder));
      const sprite = new Sprite(assets.getLabelMaterial(placeholder));
      mesh.castShadow = false;
      sprite.renderOrder = 7;
      group.add(mesh);
      group.add(sprite);
      group.visible = false;
      this.group.add(group);
      this.ghosts.push({
        group,
        mesh,
        sprite,
        active: false,
        t: 0,
        duration: 0.16,
        from: new Vector3(),
        to: new Vector3(),
        fromScale: 0.3,
        wobble: 0,
      });
    }

    const flashTexture = assets.getGlowTexture();
    const ringTexture = assets.getRingTexture();
    for (let i = 0; i < MAX_SPRITES; i++) {
      this.flashes.push(this.createSpriteFx(flashTexture, 8));
      this.rings.push(this.createSpriteFx(ringTexture, 9));
    }
  }

  private createSpriteFx(texture: ReturnType<JellyAssetLibrary['getGlowTexture']>, renderOrder: number): SpriteFx {
    const material = new SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      opacity: 0,
      toneMapped: false,
    });
    const sprite = new Sprite(material);
    sprite.visible = false;
    sprite.renderOrder = renderOrder;
    this.group.add(sprite);
    return {
      sprite,
      material,
      active: false,
      t: 0,
      duration: 0.3,
      fromScale: 1,
      toScale: 2,
      fromOpacity: 0.8,
      rotationSpeed: 0,
    };
  }

  setViewScale(viewScale: number): void {
    this.particleMaterial.uniforms.uViewScale.value = viewScale;
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: Color,
    size: number,
    life: number,
    gravity = -5.5,
    drag = 1.6,
  ): void {
    let particle: Particle | undefined;
    for (let i = 0; i < this.particles.length; i++) {
      const candidate = this.particles[(this.particleCursor + i) % this.particles.length];
      if (!candidate.active) {
        particle = candidate;
        this.particleCursor = (this.particleCursor + i + 1) % this.particles.length;
        break;
      }
    }
    if (!particle) {
      particle = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % this.particles.length;
    }
    particle.active = true;
    particle.px = x;
    particle.py = y;
    particle.pz = z;
    particle.vx = vx;
    particle.vy = vy;
    particle.vz = vz;
    particle.life = life;
    particle.maxLife = life;
    particle.size = size;
    particle.gravity = gravity;
    particle.drag = drag;
    particle.r = color.r;
    particle.g = color.g;
    particle.b = color.b;
    particle.fadeIn = Math.random() * 0.04;
  }

  /**
   * The signature merge moment: glossy gossamer bubbles, two ghost jellies
   * kissing at the centre, and a clean shockwave.
   */
  merge(
    a: MergeGhostSource,
    b: MergeGhostSource,
    center: Vector3,
    resultLevel: JellyLevel,
    chain: number,
  ): void {
    const maxChain = Math.min(chain, 6);
    const count = Math.min(26, 6 + Math.floor(Math.log2(resultLevel.value)) * 2 + maxChain * 2);
    const palette = [resultLevel.pale, resultLevel.glow, '#ffffff'];

    for (let i = 0; i < count; i++) {
      const dir = this.randomDirection();
      const speed = 1.0 + Math.random() * (2.0 + maxChain * 0.35);
      const scale = resultLevel.radius;
      const color = this.tmpColor.set(palette[i % palette.length]);
      this.spawnParticle(
        center.x + dir.x * scale * 0.4,
        center.y + dir.y * scale * 0.4,
        center.z + dir.z * scale * 0.28,
        dir.x * speed,
        dir.y * speed * 0.8 + (0.8 + maxChain * 0.12),
        dir.z * speed * 0.55,
        color,
        0.035 + Math.random() * (0.045 + maxChain * 0.006),
        0.5 + Math.random() * 0.55,
        -4.6,
        1.7,
      );
    }

    // A few tiny white candy sparkles.
    for (let i = 0; i < 4 + maxChain; i++) {
      const dir = this.randomDirection();
      this.spawnParticle(
        center.x,
        center.y,
        center.z,
        dir.x * (1.6 + Math.random() * 2.2),
        dir.y * (1.2 + Math.random()) + 1.2,
        dir.z * 1.1,
        this.tmpColor.set('#ffffff'),
        0.02 + Math.random() * 0.025,
        0.3 + Math.random() * 0.35,
        -3.2,
        2.2,
      );
    }

    this.spawnGhost(a, center, chain);
    this.spawnGhost(b, center, chain);
    this.flash(center, resultLevel, 1 + maxChain * 0.08);
    this.ring(center, resultLevel, 0.42 + maxChain * 0.035);
    if (chain >= 3) {
      this.ring(center, resultLevel, 0.62 + maxChain * 0.05, 0.16);
    }
  }

  private spawnGhost(source: MergeGhostSource, center: Vector3, chain: number): void {
    const slot = this.ghosts.find((g) => !g.active);
    if (!slot) return;
    slot.active = true;
    slot.t = 0;
    slot.duration = 0.15 + Math.min(0.06, chain * 0.008);
    slot.from.copy(source.position);
    slot.to.copy(center);
    slot.fromScale = source.radius;
    slot.wobble = Math.random() * TAU;
    slot.group.visible = true;
    slot.group.position.copy(source.position);
    slot.group.scale.setScalar(source.radius);
    slot.mesh.geometry = this.assets.geometries.pick(source.variant);
    slot.mesh.material = this.assets.getMaterial(source.level);
    slot.mesh.scale.setScalar(1);
    slot.sprite.material = this.assets.getLabelMaterial(source.level);
    slot.sprite.scale.setScalar(1.55);
    slot.sprite.position.set(0, 0.38, 1.0);
  }

  private flash(position: Vector3, level: JellyLevel, strength: number): void {
    const slot = this.flashes.find((f) => !f.active) ?? this.flashes[0];
    slot.active = true;
    slot.t = 0;
    slot.duration = 0.32;
    slot.fromScale = level.radius * 2.1;
    slot.toScale = level.radius * (4.2 + strength * 0.6);
    slot.fromOpacity = 0.72;
    slot.sprite.visible = true;
    slot.sprite.position.copy(position);
    slot.sprite.scale.setScalar(slot.fromScale);
    slot.material.color.set(level.pale);
    slot.material.opacity = slot.fromOpacity;
    slot.material.rotation = Math.random() * TAU;
  }

  private ring(position: Vector3, level: JellyLevel, delay: number, strength = 0): void {
    const slot = this.rings.find((f) => !f.active) ?? this.rings[0];
    slot.active = true;
    slot.t = -delay;
    slot.duration = 0.55 + strength;
    slot.fromScale = level.radius * 2.2;
    slot.toScale = level.radius * (5.5 + strength * 2);
    slot.fromOpacity = 0.55;
    slot.rotationSpeed = (Math.random() > 0.5 ? 1 : -1) * (0.4 + Math.random() * 0.5);
    slot.sprite.visible = false;
    slot.sprite.position.copy(position);
    slot.sprite.scale.setScalar(slot.fromScale);
    slot.material.color.set(level.glow);
    slot.material.opacity = 0;
    slot.material.rotation = Math.random() * TAU;
  }

  impactBurst(position: Vector3, level: JellyLevel, strength: number): void {
    if (strength < 2.6) return;
    const count = Math.min(7, Math.max(2, Math.floor(strength * 0.55)));
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 0.4 + Math.random() * 1.1;
      this.spawnParticle(
        position.x + Math.cos(angle) * level.radius * 0.55,
        position.y - level.radius * 0.62,
        position.z + Math.sin(angle) * level.radius * 0.4,
        Math.cos(angle) * speed,
        0.6 + Math.random() * 1.0,
        Math.sin(angle) * speed * 0.5,
        this.tmpColor.set(level.pale),
        0.02 + Math.random() * 0.03,
        0.28 + Math.random() * 0.3,
        -5,
        2.1,
      );
    }
  }

  levelUp(position: Vector3, level: JellyLevel): void {
    for (let i = 0; i < 20; i++) {
      const dir = this.randomDirection();
      this.spawnParticle(
        position.x,
        position.y,
        position.z,
        dir.x * (1 + Math.random() * 2.4),
        dir.y * (1 + Math.random() * 2.6) + 1.4,
        dir.z * (0.8 + Math.random() * 1.6),
        this.tmpColor.set(i % 3 === 0 ? '#ffffff' : level.glow),
        0.035 + Math.random() * 0.045,
        0.7 + Math.random() * 0.7,
        -3,
        1.0,
      );
    }
    const flash = this.flashes.find((f) => !f.active) ?? this.flashes[0];
    flash.active = true;
    flash.t = 0;
    flash.duration = 0.55;
    flash.fromScale = level.radius * 2;
    flash.toScale = level.radius * 7;
    flash.fromOpacity = 0.55;
    flash.sprite.visible = true;
    flash.sprite.position.copy(position);
    flash.sprite.scale.setScalar(flash.fromScale);
    flash.material.color.set(level.pale);
    flash.material.opacity = 0.55;
  }

  shakePuff(): void {
    for (let i = 0; i < 12; i++) {
      this.spawnParticle(
        (Math.random() - 0.5) * 4.0,
        0.6 + Math.random() * 4.2,
        (Math.random() - 0.5) * 1.4,
        (Math.random() - 0.5) * 0.6,
        0.4 + Math.random() * 1.1,
        (Math.random() - 0.5) * 0.4,
        this.tmpColor.set(i % 2 ? '#ffe5f7' : '#d8f7ff'),
        0.02 + Math.random() * 0.03,
        0.4 + Math.random() * 0.4,
        -1.2,
        1.8,
      );
    }
  }

  private readonly randomScratch = new Vector3();

  private randomDirection(): Vector3 {
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * TAU;
    const s = Math.sqrt(1 - u * u);
    return this.randomScratch.set(s * Math.cos(theta), u, s * Math.sin(theta));
  }

  update(dt: number, elapsed: number): void {
    this.particleMaterial.uniforms.uTime.value = elapsed;
    let count = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vy += p.gravity * dt;
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy *= drag;
      p.vz *= drag;
      p.px += p.vx * dt;
      p.py += p.vy * dt;
      p.pz += p.vz * dt;

      const t = 1 - p.life / p.maxLife;
      const fade = Math.min(1, t / 0.1) * (1 - t * t);
      const offset = count * 3;
      this.positions[offset] = p.px;
      this.positions[offset + 1] = p.py;
      this.positions[offset + 2] = p.pz;
      this.colors[offset] = p.r;
      this.colors[offset + 1] = p.g;
      this.colors[offset + 2] = p.b;
      this.sizes[count] = p.size;
      this.opacities[count] = Math.max(0, fade);
      count++;
    }
    this.particleGeometry.setDrawRange(0, count);
    this.particleGeometry.getAttribute('position').needsUpdate = true;
    this.particleGeometry.getAttribute('aColor').needsUpdate = true;
    this.particleGeometry.getAttribute('aSize').needsUpdate = true;
    this.particleGeometry.getAttribute('aOpacity').needsUpdate = true;
    if (count === 0) this.particleCursor = 0;

    for (const ghost of this.ghosts) {
      if (!ghost.active) continue;
      ghost.t += dt;
      const t = Math.min(1, ghost.t / ghost.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      ghost.group.position.lerpVectors(ghost.from, ghost.to, ease);
      ghost.group.position.y += Math.sin(t * Math.PI) * ghost.fromScale * 0.18;
      const scale = ghost.fromScale * (1 - ease * 0.72) * (1 + Math.sin(t * Math.PI) * 0.07);
      ghost.group.scale.setScalar(Math.max(0.01, scale));
      ghost.group.rotation.z = Math.sin(ghost.wobble + t * 9) * 0.1;
      if (t >= 1) {
        ghost.active = false;
        ghost.group.visible = false;
      }
    }

    for (const list of [this.flashes, this.rings]) {
      for (const fx of list) {
        if (!fx.active) continue;
        fx.t += dt;
        if (fx.t < 0) continue;
        const t = Math.min(1, fx.t / fx.duration);
        const ease = 1 - Math.pow(1 - t, 3);
        const scale = fx.fromScale + (fx.toScale - fx.fromScale) * ease;
        fx.sprite.visible = true;
        fx.sprite.scale.setScalar(scale);
        fx.material.opacity = fx.fromOpacity * (1 - t) * (1 - t);
        fx.material.rotation += fx.rotationSpeed * dt;
        if (t >= 1) {
          fx.active = false;
          fx.sprite.visible = false;
        }
      }
    }
  }

  clear(): void {
    for (const p of this.particles) p.active = false;
    this.particleCursor = 0;
    this.particleGeometry.setDrawRange(0, 0);
    for (const ghost of this.ghosts) {
      ghost.active = false;
      ghost.group.visible = false;
    }
    for (const fx of [...this.flashes, ...this.rings]) {
      fx.active = false;
      fx.sprite.visible = false;
    }
  }

  dispose(): void {
    this.clear();
    this.scene.remove(this.group);
    this.particleGeometry.dispose();
    this.particleMaterial.dispose();
    for (const ghost of this.ghosts) {
      // Geometry and materials are owned by the asset library.
      ghost.group.clear();
    }
    this.ghosts.length = 0;
    for (const fx of [...this.flashes, ...this.rings]) {
      fx.material.dispose();
    }
    this.flashes.length = 0;
    this.rings.length = 0;
    this.group.clear();
  }
}
