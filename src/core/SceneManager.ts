import {
  ACESFilmicToneMapping,
  Group,
  Mesh,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  WebGLRenderer,
  PCFShadowMap,
} from 'three';
import { GAME_CONFIG, LEVELS } from '../config/levels';
import { Container } from '../rendering/Container';
import { Environment } from '../rendering/Environment';
import { JellyAssetLibrary } from '../rendering/JellyMaterial';

export type QualityTier = 2 | 1 | 0;

/**
 * Renderer, camera, environment, glass jar and pre-warmed candy materials.
 * Nothing here knows about scores or merges.
 */
export class SceneManager {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(GAME_CONFIG.camera.fov, 0.7, 0.1, 60);
  readonly assets: JellyAssetLibrary;
  readonly environment: Environment;
  readonly container: Container;
  readonly world = new Group();

  private width = 1;
  private height = 1;
  private basePixelRatio = 1;
  private quality: QualityTier = 2;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: dpr <= 1.5,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.transmissionResolutionScale = 0.46;

    this.camera.position.set(0, 9, 15);
    this.camera.lookAt(0, 3.9, 0);

    this.assets = new JellyAssetLibrary(this.renderer.capabilities.getMaxAnisotropy());
    this.environment = new Environment(this.scene, this.renderer);
    this.container = new Container(this.assets);
    this.scene.add(this.container.group);
    this.world.name = 'game-world';
    this.scene.add(this.world);
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.applyQuality();
  }

  resize(width: number, height: number): void {
    if (this.disposed) return;
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    const dprCaps: Record<QualityTier, number> = { 2: 2, 1: 1.55, 0: 1.15 };
    const pixelRatio = Math.min(this.basePixelRatio, dprCaps[this.quality]);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.environment.fitCamera(this.camera, this.camera.aspect);
    this.camera.updateProjectionMatrix();
  }

  setQuality(tier: QualityTier): void {
    if (tier === this.quality) return;
    this.quality = tier;
    this.applyQuality();
    this.resize(this.width, this.height);
  }

  private applyQuality(): void {
    const isLow = this.quality === 0;
    const isMedium = this.quality === 1;
    this.renderer.shadowMap.enabled = !isLow;
    this.renderer.transmissionResolutionScale = isLow ? 0.22 : isMedium ? 0.32 : 0.46;
    this.environment.setShadowMapResolution(isLow ? 512 : isMedium ? 768 : 1024);
    this.environment.setQualityShadowEnabled(!isLow);
  }

  get currentQuality(): QualityTier {
    return this.quality;
  }

  setDanger(danger: number): void {
    this.container.setDanger(danger);
  }

  update(dt: number, elapsed: number, danger: number): void {
    this.assets.updateTime(elapsed);
    this.environment.update(dt, elapsed);
    this.container.update(dt, elapsed, danger);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Compile the heavyweight transmissive jelly shaders while the start screen
   * is still visible, avoiding a shader-compile hitch on the first throw.
   */
  async warmup(): Promise<void> {
    const group = new Group();
    for (let i = 0; i < LEVELS.length; i++) {
      const level = LEVELS[i];
      const mesh = new Mesh(this.assets.geometries.pick(i), this.assets.getMaterial(level));
      mesh.scale.setScalar(level.radius);
      mesh.position.set((i - 5) * 1.15, 2.8, -0.2);
      group.add(mesh);
      const sprite = new Sprite(this.assets.getLabelMaterial(level));
      sprite.scale.setScalar(level.radius * 1.8);
      sprite.position.set((i - 5) * 1.15, 2.8, 0.8);
      group.add(sprite);
    }
    // Include a representative sprite material for effects.
    const glowSprite = new Sprite(
      new SpriteMaterial({
        map: this.assets.getGlowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.4,
      }),
    );
    glowSprite.position.set(0, 4, 0);
    group.add(glowSprite);
    this.scene.add(group);
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch {
      // Compile failures surface on first render; degrade without blocking play.
    }
    this.scene.remove(group);
    glowSprite.material.dispose();
    // The geometry and jelly materials are shared assets and must stay alive.
  }

  get viewportScale(): number {
    return (this.height * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
  }

  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  dispose(): void {
    this.disposed = true;
    this.container.dispose();
    this.environment.dispose();
    this.assets.dispose();
    this.renderer.dispose();
  }
}
