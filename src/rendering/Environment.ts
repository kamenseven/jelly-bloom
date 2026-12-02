import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture,
  TorusGeometry,
  Vector3,
} from 'three';
import type { WebGLRenderer } from 'three';
import { GAME_CONFIG } from '../config/levels';

function radialCanvas(
  size: number,
  stops: Array<[number, string]>,
  rgb = true,
): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = rgb ? SRGBColorSpace : '';
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createBackdropTexture(): CanvasTexture {
  const w = 1024;
  const h = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#dcd7ff');
  sky.addColorStop(0.22, '#eee2ff');
  sky.addColorStop(0.48, '#ffe7f1');
  sky.addColorStop(0.72, '#ffeeda');
  sky.addColorStop(1, '#ffdfe2');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const blobs: Array<[number, number, number, string]> = [
    [0.18, 0.28, 0.38, 'rgba(156, 222, 255, 0.55)'],
    [0.83, 0.18, 0.34, 'rgba(255, 189, 224, 0.52)'],
    [0.72, 0.6, 0.42, 'rgba(255, 212, 158, 0.42)'],
    [0.12, 0.77, 0.34, 'rgba(197, 168, 255, 0.35)'],
    [0.5, 0.05, 0.5, 'rgba(255, 250, 255, 0.58)'],
    [0.54, 0.72, 0.3, 'rgba(255, 247, 220, 0.34)'],
  ];
  for (const [x, y, radius, color] of blobs) {
    const cx = w * x;
    const cy = h * y;
    const r = Math.max(w, h) * radius;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, color);
    grad.addColorStop(0.6, color.replace(/[\d.]+\)$/, '0.14)'));
    grad.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // A broad diagonal veil of light.
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const veil = ctx.createLinearGradient(0, h * 0.18, w, h * 0.02);
  veil.addColorStop(0, 'rgba(255,255,255,0)');
  veil.addColorStop(0.42, 'rgba(255,255,255,0.32)');
  veil.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  veil.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  // Fine grain to prevent gradient banding on OLED phones.
  const grain = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < grain.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 5;
    grain.data[i] += n;
    grain.data[i + 1] += n;
    grain.data[i + 2] += n;
  }
  ctx.putImageData(grain, 0, 0);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

interface Bokeh {
  sprite: Sprite;
  baseX: number;
  baseY: number;
  speed: number;
  phase: number;
  amplitude: number;
}

/**
 * The dreamy studio around the glass jar:
 * a pastel HDR environment for wet highlights, a hand-painted sky backdrop,
 * floating bokeh, soft stage glow and the key lighting rig.
 */
export class Environment {
  readonly group = new Group();
  private scene: Scene;
  private bokeh: Bokeh[] = [];
  private envTarget: { texture: Texture; dispose: () => void } | null = null;
  private backdrop: CanvasTexture | null = null;
  private floorGlow: Texture | null = null;
  private shadowTexture: Texture | null = null;
  private ring: Mesh | null = null;
  private lights: Array<HemisphereLight | DirectionalLight | PointLight> = [];
  private disposables: Array<{ dispose: () => void }> = [];
  private readonly tmp = new Vector3();

  constructor(scene: Scene, renderer: WebGLRenderer) {
    this.scene = scene;
    this.createBackdrop();
    this.createEnvironment(renderer);
    this.createLighting();
    this.createStage();
    this.createBokeh();
    scene.add(this.group);
  }

  private createBackdrop(): void {
    this.backdrop = createBackdropTexture();
    this.scene.background = this.backdrop;
    this.scene.backgroundIntensity = 1;
  }

  private createEnvironment(renderer: WebGLRenderer): void {
    const envScene = new Scene();
    envScene.background = new Color(0xa8a1c9);

    const addSoftbox = (
      color: string,
      intensity: number,
      width: number,
      height: number,
      position: [number, number, number],
      lookAt: [number, number, number] = [0, 0, 0],
    ) => {
      const material = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(intensity), side: DoubleSide });
      const mesh = new Mesh(new PlaneGeometry(width, height), material);
      mesh.position.set(...position);
      mesh.lookAt(new Vector3(...lookAt));
      envScene.add(mesh);
      this.disposables.push(material, mesh.geometry);
    };

    addSoftbox('#ffffff', 8.5, 8, 5, [0, 8, 1]);
    addSoftbox('#ffb7dc', 4.4, 3.4, 7.5, [-7, 1.5, 3]);
    addSoftbox('#8fe8ff', 3.6, 3.2, 7, [7, 0.5, 4]);
    addSoftbox('#fff7dd', 5.2, 6.5, 4.5, [0, 2, 9]);
    addSoftbox('#c3b2ff', 2.4, 8, 3, [0, -3, -6]);

    const orbMatA = new MeshBasicMaterial({ color: new Color('#ff9ad5').multiplyScalar(5) });
    const orbA = new Mesh(new SphereGeometry(0.7, 16, 12), orbMatA);
    orbA.position.set(-3.5, 4.2, 4.8);
    envScene.add(orbA);
    const orbMatB = new MeshBasicMaterial({ color: new Color('#91f6ff').multiplyScalar(4.5) });
    const orbB = new Mesh(new SphereGeometry(0.55, 16, 12), orbMatB);
    orbB.position.set(4.1, 3.6, 3.6);
    envScene.add(orbB);
    this.disposables.push(orbMatA, orbMatB, orbA.geometry, orbB.geometry);

    const pmrem = new PMREMGenerator(renderer);
    const target = pmrem.fromScene(envScene, 0.035, 0.1, 60);
    this.scene.environment = target.texture;
    this.scene.environmentIntensity = 0.72;
    this.envTarget = {
      texture: target.texture,
      dispose: () => target.dispose(),
    };
    pmrem.dispose();

    // The temporary studio scene can be disposed immediately: PMREM has baked it.
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
  }

  private createLighting(): void {
    const hemi = new HemisphereLight(0xfff8ff, 0xffcddb, 0.7);
    hemi.position.set(0, 8, 0);
    this.scene.add(hemi);
    this.lights.push(hemi);

    const key = new DirectionalLight(0xfff4e7, 2.15);
    key.position.set(4.5, 10.5, 6.5);
    key.target.position.set(0, 3.4, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 28;
    key.shadow.camera.left = -5.5;
    key.shadow.camera.right = 5.5;
    key.shadow.camera.top = 7;
    key.shadow.camera.bottom = -3;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.028;
    key.shadow.radius = 3.2;
    this.scene.add(key);
    this.scene.add(key.target);
    this.lights.push(key);

    const fill = new DirectionalLight(0x9ed8ff, 0.78);
    fill.position.set(-6, 3.5, 5);
    this.scene.add(fill);
    this.lights.push(fill);

    const rim = new DirectionalLight(0xffa8cf, 1.2);
    rim.position.set(1, 4, -7);
    this.scene.add(rim);
    this.lights.push(rim);

    const sideGlowL = new PointLight(0xffa7d4, 9, 11, 2);
    sideGlowL.position.set(-3.2, 2.5, 3.5);
    this.scene.add(sideGlowL);
    this.lights.push(sideGlowL);

    const sideGlowR = new PointLight(0x8eeeff, 7, 11, 2);
    sideGlowR.position.set(3.1, 1.8, 2.8);
    this.scene.add(sideGlowR);
    this.lights.push(sideGlowR);
  }

  private createStage(): void {
    this.floorGlow = radialCanvas(
      512,
      [
        [0, 'rgba(255,252,248,0.95)'],
        [0.35, 'rgba(255,237,247,0.68)'],
        [0.7, 'rgba(245,226,255,0.2)'],
        [1, 'rgba(245,226,255,0)'],
      ],
    );
    const glowMat = new MeshBasicMaterial({
      map: this.floorGlow,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      toneMapped: false,
    });
    const glow = new Mesh(new PlaneGeometry(9.2, 6.8), glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(0, -0.34, 0);
    glow.renderOrder = -2;
    this.group.add(glow);
    this.disposables.push(glowMat, glow.geometry, this.floorGlow);

    this.shadowTexture = radialCanvas(512, [
      [0, 'rgba(68,38,82,0.56)'],
      [0.42, 'rgba(78,42,90,0.28)'],
      [0.72, 'rgba(78,42,90,0.08)'],
      [1, 'rgba(78,42,90,0)'],
    ]);
    const shadowMat = new MeshBasicMaterial({
      map: this.shadowTexture,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      toneMapped: false,
    });
    const shadow = new Mesh(new PlaneGeometry(5.8, 4.1), shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, -0.28, 0.1);
    shadow.renderOrder = -1;
    this.group.add(shadow);
    this.disposables.push(shadowMat, shadow.geometry, this.shadowTexture);

    // A barely-there pearl halo around the base of the jar.
    const ringMat = new MeshBasicMaterial({
      color: 0xffe9f4,
      transparent: true,
      opacity: 0.45,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const ring = new Mesh(new TorusGeometry(3.05, 0.018, 6, 128), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.16;
    this.ring = ring;
    this.group.add(ring);
    this.disposables.push(ringMat, ring.geometry);

    // A distant, frosted pearl sun behind the jar.
    const halo = new Mesh(
      new SphereGeometry(1.25, 32, 20),
      new MeshPhysicalMaterial({
        color: 0xfff7fb,
        roughness: 0.25,
        metalness: 0,
        transparent: true,
        opacity: 0.38,
        emissive: 0xfff0fb,
        emissiveIntensity: 0.25,
        depthWrite: false,
      }),
    );
    halo.position.set(0.2, 6.4, -6);
    this.group.add(halo);
    this.disposables.push(halo.material as MeshPhysicalMaterial, halo.geometry);
  }

  private createBokeh(): void {
    const bokehTexture = this.createBokehTexture();
    const palette = [
      new Color('#ffc6e3'),
      new Color('#b9e8ff'),
      new Color('#fff1b7'),
      new Color('#d3c3ff'),
      new Color('#c6ffe6'),
    ];
    const positions = [
      [-3.9, 6.2, -3.2, 1.35, 0.24],
      [3.7, 7.1, -4.1, 0.95, 0.2],
      [-4.5, 2.8, -2.7, 0.55, 0.32],
      [4.3, 4.0, -3.8, 0.7, 0.26],
      [-2.9, 8.4, -5.2, 1.6, 0.13],
      [3.2, 1.5, -2.6, 0.5, 0.3],
      [0.0, 8.9, -6.2, 2.1, 0.12],
      [-4.9, 0.7, -4.6, 0.8, 0.18],
    ];
    for (let i = 0; i < positions.length; i++) {
      const [x, y, z, size, opacity] = positions[i];
      const material = new SpriteMaterial({
        map: bokehTexture,
        color: palette[i % palette.length],
        transparent: true,
        opacity,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
      });
      const sprite = new Sprite(material);
      sprite.position.set(x, y, z);
      sprite.scale.setScalar(size);
      this.group.add(sprite);
      this.bokeh.push({
        sprite,
        baseX: x,
        baseY: y,
        speed: 0.08 + Math.random() * 0.13,
        phase: Math.random() * Math.PI * 2,
        amplitude: 0.12 + Math.random() * 0.22,
      });
      this.disposables.push(material);
    }
    // Bokeh get their texture disposed with this extra registration.
    this.disposables.push({ dispose: () => bokehTexture.dispose() });
  }

  private createBokehTexture(): CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size * 0.5);
    grad.addColorStop(0, 'rgba(255,255,255,0.08)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.7)');
    grad.addColorStop(0.84, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  fitCamera(camera: PerspectiveCamera, aspect: number): void {
    const fov = (camera.fov * Math.PI) / 180;
    const tan = Math.tan(fov / 2);
    const pitch = GAME_CONFIG.camera.pitch;
    const targetY = GAME_CONFIG.camera.targetY;
    // Bounds include the glass rim, falling jellies and a little breathing room.
    const requiredHeight = 8.0;
    const requiredWidth = 6.35;
    const verticalDistance = requiredHeight / 2 / tan;
    const horizontalDistance = requiredWidth / 2 / (tan * Math.max(0.28, aspect));
    const distance = Math.max(verticalDistance, horizontalDistance);
    camera.position.set(0, targetY + Math.sin(pitch) * distance, Math.cos(pitch) * distance);
    camera.lookAt(0, targetY, 0);
    camera.updateProjectionMatrix();
  }

  update(_dt: number, elapsed: number): void {
    for (const item of this.bokeh) {
      item.sprite.position.y = item.baseY + Math.sin(elapsed * item.speed + item.phase) * item.amplitude;
      item.sprite.position.x = item.baseX + Math.cos(elapsed * item.speed * 0.7 + item.phase) * item.amplitude * 0.55;
    }
    if (this.ring) {
      const mat = this.ring.material as MeshBasicMaterial;
      mat.opacity = 0.32 + Math.sin(elapsed * 0.8) * 0.08;
    }
  }

  getShadowMapResolution(): number {
    const light = this.lights.find((l) => l instanceof DirectionalLight && l.castShadow) as
      | DirectionalLight
      | undefined;
    return light?.shadow.mapSize.x ?? 0;
  }

  setShadowMapResolution(size: number): void {
    const light = this.lights.find((l) => l instanceof DirectionalLight && l.castShadow) as
      | DirectionalLight
      | undefined;
    if (!light) return;
    if (light.shadow.mapSize.x !== size) {
      light.shadow.mapSize.set(size, size);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
  }

  setQualityShadowEnabled(enabled: boolean): void {
    const light = this.lights.find((l) => l instanceof DirectionalLight && l.castShadow) as
      | DirectionalLight
      | undefined;
    if (light) light.castShadow = enabled;
  }

  dispose(): void {
    for (const light of this.lights) {
      this.scene.remove(light);
      if (light instanceof DirectionalLight) this.scene.remove(light.target);
    }
    this.lights.length = 0;
    for (const b of this.bokeh) {
      this.group.remove(b.sprite);
      (b.sprite.material as SpriteMaterial).dispose();
    }
    this.bokeh.length = 0;
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.envTarget?.dispose();
    this.envTarget = null;
    this.backdrop?.dispose();
    this.scene.background = null;
    this.scene.remove(this.group);
  }
}
