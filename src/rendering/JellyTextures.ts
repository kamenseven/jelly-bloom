import {
  CanvasTexture,
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from 'three';
import type { JellyLevel } from '../config/levels';
import { darken, mixHex, rgba } from '../utils/colors';
import { seededRandom } from '../utils/math';

function makeCanvas(width: number, height = width): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function toTexture(canvas: HTMLCanvasElement, srgb = true, repeat = false): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = srgb ? SRGBColorSpace : '';
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = repeat ? RepeatWrapping : ClampToEdgeWrapping;
  texture.wrapT = repeat ? RepeatWrapping : ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Small wrap-safe value noise used by the procedural normal map. */
function valueNoise(seed: number, gridSize: number): (x: number, y: number) => number {
  const rand = seededRandom(seed);
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  const at = (x: number, y: number) => grid[(y % gridSize) * gridSize + (x % gridSize)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const xf = x * gridSize;
    const yf = y * gridSize;
    const x0 = Math.floor(xf);
    const y0 = Math.floor(yf);
    const tx = smooth(xf - x0);
    const ty = smooth(yf - y0);
    const a = at(x0, y0);
    const b = at(x0 + 1, y0);
    const c = at(x0, y0 + 1);
    const d = at(x0 + 1, y0 + 1);
    const top = a + (b - a) * tx;
    const bottom = c + (d - c) * tx;
    return top + (bottom - top) * ty;
  };
}

export class JellyTextures {
  readonly labelTextures = new Map<number, CanvasTexture>();
  readonly labelMeta = new Map<number, { aspect: number }>();
  readonly surfaceTextures = new Map<number, CanvasTexture>();
  private normalTexture: CanvasTexture | null = null;
  private roughnessTexture: CanvasTexture | null = null;
  private particleTexture: CanvasTexture | null = null;
  private glowTexture: CanvasTexture | null = null;
  private ringTexture: CanvasTexture | null = null;
  private bokehTexture: CanvasTexture | null = null;
  private dangerTexture: CanvasTexture | null = null;
  private arrowTexture: CanvasTexture | null = null;
  private sparkleTexture: CanvasTexture | null = null;
  private maxAnisotropy = 1;

  constructor(maxAnisotropy = 1) {
    this.maxAnisotropy = maxAnisotropy;
  }

  private finish(texture: CanvasTexture): CanvasTexture {
    texture.anisotropy = this.maxAnisotropy;
    return texture;
  }

  getLabel(level: JellyLevel): CanvasTexture {
    const existing = this.labelTextures.get(level.value);
    if (existing) return existing;

    const size = 512;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const text = String(level.value);
    const digits = text.length;
    const fontSize = digits <= 2 ? 306 : digits === 3 ? 246 : 198;
    ctx.clearRect(0, 0, size, size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${fontSize}px "Fredoka", "Arial Rounded MT Bold", "PingFang SC", sans-serif`;
    ctx.letterSpacing = '-8px';

    const cx = size / 2;
    const cy = size / 2 + 9;

    // Soft coloured halo gives the numeral a place to rest on a bright jelly.
    const halo = ctx.createRadialGradient(cx, cy, 12, cx, cy, 218);
    halo.addColorStop(0, rgba(level.deep, 0.24));
    halo.addColorStop(0.5, rgba(level.deep, 0.09));
    halo.addColorStop(1, rgba(level.deep, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, size, size);

    // Extruded/bevelled shadow — works like a tiny 3D candy letter.
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba(level.deep, 0.72);
    ctx.lineWidth = 29;
    ctx.shadowColor = rgba(level.deep, 0.36);
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 13;
    ctx.strokeText(text, cx, cy + 10);
    ctx.restore();

    for (let depth = 18; depth >= 2; depth -= 2) {
      ctx.fillStyle = rgba(level.deep, 0.14 + (depth / 18) * 0.35);
      ctx.fillText(text, cx, cy + depth);
    }

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba(level.deep, 0.95);
    ctx.lineWidth = 14;
    ctx.strokeText(text, cx, cy);
    ctx.restore();

    // Main cream-to-pastel fill.
    const fill = ctx.createLinearGradient(0, cy - fontSize * 0.48, 0, cy + fontSize * 0.58);
    fill.addColorStop(0, '#ffffff');
    fill.addColorStop(0.52, level.special ? '#ffffff' : '#fffaf0');
    fill.addColorStop(0.76, level.special ? level.pale : '#fff0d2');
    fill.addColorStop(1, rgba(level.pale, 0.96));
    ctx.fillStyle = fill;
    ctx.fillText(text, cx, cy);

    // Inner bevel + top glint.
    ctx.strokeStyle = 'rgba(255,255,255,0.86)';
    ctx.lineWidth = 5;
    ctx.strokeText(text, cx, cy - 1);
    ctx.globalAlpha = 0.46;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, cx - 1.5, cy - 6);

    // A few tiny sugar glints around the number.
    const rand = seededRandom(level.value * 7 + 3);
    for (let i = 0; i < 10; i++) {
      const angle = rand() * Math.PI * 2;
      const dist = 170 + rand() * 56;
      const px = cx + Math.cos(angle) * dist;
      const py = cy + Math.sin(angle) * dist * 0.55;
      const r = 1.4 + rand() * 3.1;
      ctx.globalAlpha = 0.2 + rand() * 0.5;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const texture = this.finish(toTexture(canvas, true));
    this.labelTextures.set(level.value, texture);
    this.labelMeta.set(level.value, { aspect: 1 });
    return texture;
  }

  getSurface(level: JellyLevel): CanvasTexture {
    const existing = this.surfaceTextures.get(level.value);
    if (existing) return existing;

    const size = 320;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const rand = seededRandom(level.value * 19 + 17);
    const baseColor = mixHex(level.color, level.deep, 0.11);
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, size, size);

    if (level.special === 'rainbow') {
      this.paintRainbow(ctx, size, rand);
    } else if (level.special === 'pearl' || level.special === 'cosmic') {
      this.paintPearl(ctx, size, rand, level);
    } else {
      const light = level.pale;
      const dark = darken(level.deep, 0.05);
      ctx.globalCompositeOperation = 'source-over';
      // Richer juice pockets in the heart of the candy.
      const heart = ctx.createRadialGradient(size * 0.54, size * 0.58, 4, size * 0.52, size * 0.56, size * 0.72);
      heart.addColorStop(0, rgba(level.color, 0.38));
      heart.addColorStop(0.55, rgba(level.color, 0.08));
      heart.addColorStop(1, rgba(level.color, 0));
      ctx.fillStyle = heart;
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 18; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const radius = 35 + rand() * 140;
        const grad = ctx.createRadialGradient(x, y, 2, x, y, radius);
        const useLight = rand() > 0.4;
        grad.addColorStop(0, rgba(useLight ? light : dark, 0.18 + rand() * 0.25));
        grad.addColorStop(0.55, rgba(useLight ? light : dark, 0.08));
        grad.addColorStop(1, rgba(useLight ? light : dark, 0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      // Sugar-streak highlights.
      ctx.globalCompositeOperation = 'screen';
      ctx.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        ctx.strokeStyle = rgba('#ffffff', 0.07 + rand() * 0.08);
        ctx.lineWidth = 7 + rand() * 22;
        ctx.beginPath();
        const y = rand() * size;
        ctx.moveTo(-30, y);
        ctx.bezierCurveTo(size * 0.32, y - 60 + rand() * 80, size * 0.6, y + 30 + rand() * 90, size + 30, y - 20);
        ctx.stroke();
      }
    }

    // Very fine sugar grain.
    ctx.globalCompositeOperation = 'soft-light';
    const grain = ctx.getImageData(0, 0, size, size);
    for (let i = 0; i < grain.data.length; i += 4) {
      const n = (rand() - 0.5) * 25;
      grain.data[i] += n;
      grain.data[i + 1] += n;
      grain.data[i + 2] += n;
    }
    ctx.putImageData(grain, 0, 0);
    ctx.globalCompositeOperation = 'source-over';

    const texture = this.finish(toTexture(canvas, true, true));
    this.surfaceTextures.set(level.value, texture);
    return texture;
  }

  private paintRainbow(ctx: CanvasRenderingContext2D, size: number, rand: () => number): void {
    const gradient = ctx.createLinearGradient(0, 0, size, size);
    gradient.addColorStop(0, '#ff8fc5');
    gradient.addColorStop(0.18, '#ffe06e');
    gradient.addColorStop(0.38, '#72efb9');
    gradient.addColorStop(0.58, '#72d5ff');
    gradient.addColorStop(0.78, '#a88bff');
    gradient.addColorStop(1, '#ff8fc5');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 9; i++) {
      const grad = ctx.createRadialGradient(rand() * size, rand() * size, 2, rand() * size, rand() * size, 40 + rand() * 100);
      grad.addColorStop(0, `rgba(255,255,255,${0.14 + rand() * 0.2})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    ctx.globalCompositeOperation = 'soft-light';
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 22 + rand() * 30;
      ctx.beginPath();
      ctx.moveTo(-40, rand() * size);
      ctx.bezierCurveTo(size * 0.3, -30, size * 0.65, size + 40, size + 40, rand() * size);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private paintPearl(
    ctx: CanvasRenderingContext2D,
    size: number,
    rand: () => number,
    level: JellyLevel,
  ): void {
    const gradient = ctx.createLinearGradient(0, 0, size, size);
    if (level.special === 'cosmic') {
      gradient.addColorStop(0, '#fff3dd');
      gradient.addColorStop(0.35, '#ffc9e8');
      gradient.addColorStop(0.65, '#c9f2ff');
      gradient.addColorStop(1, '#ffe0a8');
    } else {
      gradient.addColorStop(0, '#fff3de');
      gradient.addColorStop(0.35, '#ffcde2');
      gradient.addColorStop(0.62, '#beeeff');
      gradient.addColorStop(0.82, '#e4d4ff');
      gradient.addColorStop(1, '#ffe9c8');
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    // A soft mother-of-pearl spiral.
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.translate(size * 0.52, size * 0.5);
    for (let i = 0; i < 5; i++) {
      ctx.rotate(1.15 + i * 0.23);
      const g = ctx.createLinearGradient(-size * 0.4, 0, size * 0.4, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, `rgba(255,255,255,${0.08 + i * 0.015})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 24 + i * 14;
      ctx.beginPath();
      ctx.ellipse(0, 0, size * (0.42 - i * 0.045), size * (0.2 + i * 0.03), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    ctx.globalCompositeOperation = 'source-over';
    const colours = ['#ff9dd6', '#78dfff', '#ffe78a', '#b9a1ff'];
    for (let i = 0; i < 8; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const radius = 60 + rand() * 150;
      const grad = ctx.createRadialGradient(x, y, 1, x, y, radius);
      grad.addColorStop(0, rgba(colours[i % colours.length], 0.34));
      grad.addColorStop(0.6, rgba(colours[(i + 1) % colours.length], 0.16));
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  getNormalMap(): Texture {
    if (this.normalTexture) return this.normalTexture;
    const size = 256;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(size, size);
    const noiseA = valueNoise(1221, 16);
    const noiseB = valueNoise(883, 32);
    const noiseC = valueNoise(913, 64);
    const height = (x: number, y: number) =>
      noiseA(x / size, y / size) * 0.6 + noiseB(x / size, y / size) * 0.28 + noiseC(x / size, y / size) * 0.12;
    const strength = 2.6;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const hx = height((x + 1) % size, y) - height((x - 1 + size) % size, y);
        const hy = height(x, (y + 1) % size) - height(x, (y - 1 + size) % size);
        const nx = -hx * strength;
        const ny = -hy * strength;
        const nz = 1;
        const len = Math.hypot(nx, ny, nz);
        const i = (y * size + x) * 4;
        image.data[i] = Math.floor(((nx / len) * 0.5 + 0.5) * 255);
        image.data[i + 1] = Math.floor(((ny / len) * 0.5 + 0.5) * 255);
        image.data[i + 2] = Math.floor(((nz / len) * 0.5 + 0.5) * 255);
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    const tex = this.finish(toTexture(canvas, false, true));
    this.normalTexture = tex;
    return tex;
  }

  getRoughnessMap(): Texture {
    if (this.roughnessTexture) return this.roughnessTexture;
    const size = 256;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const rand = seededRandom(5512);
    ctx.fillStyle = '#e7e7e7';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 150; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 4 + rand() * 26;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.45)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = this.finish(toTexture(canvas, false, true));
    tex.anisotropy = this.maxAnisotropy;
    this.roughnessTexture = tex;
    return tex;
  }

  getParticleTexture(): Texture {
    if (this.particleTexture) return this.particleTexture;
    const size = 128;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.92)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.3)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    // Small specular pearl in the middle of the particle.
    ctx.globalCompositeOperation = 'lighter';
    const spot = ctx.createRadialGradient(size / 2 - 8, size / 2 - 10, 0, size / 2 - 8, size / 2 - 10, 26);
    spot.addColorStop(0, 'rgba(255,255,255,1)');
    spot.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, size, size);
    this.particleTexture = this.finish(toTexture(canvas, true));
    return this.particleTexture;
  }

  getGlowTexture(): Texture {
    if (this.glowTexture) return this.glowTexture;
    const size = 256;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.18, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.14)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    this.glowTexture = this.finish(toTexture(canvas, true));
    return this.glowTexture;
  }

  getRingTexture(): Texture {
    if (this.ringTexture) return this.ringTexture;
    const size = 256;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const center = size / 2;
    ctx.strokeStyle = 'rgba(255,255,255,1)';
    ctx.lineWidth = 7;
    ctx.shadowColor = 'rgba(255,255,255,0.9)';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(center, center, 86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(center, center, 101, 0, Math.PI * 2);
    ctx.stroke();
    this.ringTexture = this.finish(toTexture(canvas, true));
    return this.ringTexture;
  }

  getBokehTexture(): Texture {
    if (this.bokehTexture) return this.bokehTexture;
    const size = 128;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size * 0.5);
    grad.addColorStop(0, 'rgba(255,255,255,0.05)');
    grad.addColorStop(0.65, 'rgba(255,255,255,0.7)');
    grad.addColorStop(0.82, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    this.bokehTexture = this.finish(toTexture(canvas, true));
    return this.bokehTexture;
  }

  getSparkleTexture(): Texture {
    if (this.sparkleTexture) return this.sparkleTexture;
    const size = 128;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c * 0.42);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.8)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.16)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    // Four-point star flare.
    ctx.beginPath();
    ctx.moveTo(c, 7);
    ctx.quadraticCurveTo(c + 3, c - 20, c + 53, c);
    ctx.quadraticCurveTo(c + 3, c + 20, c, size - 7);
    ctx.quadraticCurveTo(c - 3, c + 20, c - 53, c);
    ctx.quadraticCurveTo(c - 3, c - 20, c, 7);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.arc(c, c, 9, 0, Math.PI * 2);
    ctx.fill();
    this.sparkleTexture = this.finish(toTexture(canvas, true));
    return this.sparkleTexture;
  }

  getDangerRibbon(): Texture {
    if (this.dangerTexture) return this.dangerTexture;
    const w = 1024;
    const h = 128;
    const canvas = makeCanvas(w, h);
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.07, 'rgba(255,255,255,0.42)');
    grad.addColorStop(0.5, 'rgba(255,255,255,1)');
    grad.addColorStop(0.93, 'rgba(255,255,255,0.42)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');

    // A soft warning halo under the crisp dashed line.
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = 15;
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(255,255,255,0.7)';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.moveTo(18, 72);
    ctx.lineTo(w - 18, 72);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = grad;
    ctx.lineWidth = 6;
    ctx.setLineDash([25, 16]);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(24, 72);
    ctx.lineTo(w - 24, 72);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(255,255,255,0.62)';
    ctx.beginPath();
    ctx.moveTo(26, 88);
    ctx.lineTo(w - 26, 88);
    ctx.stroke();

    // Tiny warning nibs at both ends.
    for (const x of [16, w - 16]) {
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.beginPath();
      ctx.arc(x, 72, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Small etched glass lettering; intentionally subtle, never clickable UI.
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 34px "Fredoka", "PingFang SC", sans-serif';
    ctx.letterSpacing = '9px';
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.shadowColor = 'rgba(255,255,255,0.7)';
    ctx.shadowBlur = 12;
    ctx.fillText('DANGER', w / 2, 29);
    ctx.restore();

    this.dangerTexture = this.finish(toTexture(canvas, true));
    return this.dangerTexture;
  }

  getArrowTexture(): Texture {
    if (this.arrowTexture) return this.arrowTexture;
    const size = 128;
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(255,255,255,0.8)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(size / 2, 22);
    ctx.lineTo(size / 2, 92);
    ctx.moveTo(38, 74);
    ctx.lineTo(size / 2, 100);
    ctx.lineTo(90, 74);
    ctx.stroke();
    this.arrowTexture = this.finish(toTexture(canvas, true));
    return this.arrowTexture;
  }

  dispose(): void {
    for (const t of this.labelTextures.values()) t.dispose();
    for (const t of this.surfaceTextures.values()) t.dispose();
    this.labelTextures.clear();
    this.surfaceTextures.clear();
    for (const t of [
      this.normalTexture,
      this.roughnessTexture,
      this.particleTexture,
      this.glowTexture,
      this.ringTexture,
      this.bokehTexture,
      this.dangerTexture,
      this.arrowTexture,
      this.sparkleTexture,
    ]) {
      t?.dispose();
    }
    this.normalTexture = null;
    this.roughnessTexture = null;
    this.particleTexture = null;
    this.glowTexture = null;
    this.ringTexture = null;
    this.bokehTexture = null;
    this.dangerTexture = null;
    this.arrowTexture = null;
    this.sparkleTexture = null;
  }
}
