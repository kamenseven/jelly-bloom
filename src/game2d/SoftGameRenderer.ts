import type { JellyLevel } from '../config/levels';
import type { SoftBody } from '../softbody/SoftBody';
import { drawWaterBalloon } from '../softbody/WaterVisuals';
import type { SoftBodyWorld } from '../softbody/SoftBodyWorld';
import { rgba } from '../utils/colors';

const TAU = Math.PI * 2;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
  color: string;
  gravity: number;
}

interface Ring {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  radius: number;
  width: number;
  color: string;
}

interface Flash {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  radius: number;
  color: string;
}

export interface SupplyBallView {
  index: number;
  id?: number;
  level: JellyLevel | null;
  x: number;
  y: number;
  radius: number;
  selected: boolean;
}

export interface AimState {
  visible: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  dragging: boolean;
  selectedSlot: number;
  supply: SupplyBallView[];
}

/**
 * Canvas 2D presentation for the water-balloon game. Physics and rendering are
 * intentionally separate: the renderer only reads the simulation arrays and
 * draws a smoothed spline for each closed membrane.
 */
export class SoftGameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private bgCtx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private scale = 1;
  private originX = 0;
  private originY = 0;
  private readonly viewLeft = -3.2;
  private readonly viewRight = 3.2;
  private readonly glassLeft = -3.16;
  private readonly glassRight = 3.16;
  private readonly glassTop = 0.02;
  private readonly glassFloor = 7.2;
  private readonly glassRadius = 0.52;
  private readonly glassChamfer = 0.58;
  private readonly viewTop = -1.35;
  private readonly viewBottom = 7.45;

  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private flashes: Flash[] = [];
  private resizeObserver: ResizeObserver;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.bg = document.createElement('canvas');
    const bgCtx = this.bg.getContext('2d');
    if (!bgCtx) throw new Error('Canvas 2D unavailable');
    this.bgCtx = bgCtx;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  dispose(): void {
    this.resizeObserver.disconnect();
  }

  get canvasWidth(): number {
    return this.width;
  }

  get canvasHeight(): number {
    return this.height;
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const rect = parent ? parent.getBoundingClientRect() : this.canvas.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    // 1.5x is the mobile sweet spot: crisp enough for the film highlights,
    // materially cheaper than full DPR 2 while twenty balloons are on screen.
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    const worldW = this.viewRight - this.viewLeft;
    const worldH = this.viewBottom - this.viewTop;
    this.scale = Math.min(this.width / worldW, this.height / worldH) * 0.975;
    this.originX = this.width / 2 - ((this.viewLeft + this.viewRight) / 2) * this.scale;
    this.originY = this.height / 2 - ((this.viewTop + this.viewBottom) / 2) * this.scale;
    this.rebuildBackground();
  }

  worldToScreen(x: number, y: number): { x: number; y: number } {
    return {
      x: this.originX + x * this.scale,
      y: this.originY + y * this.scale,
    };
  }

  screenToWorldX(clientX: number): number {
    const rect = this.canvas.getBoundingClientRect();
    return (clientX - rect.left - this.originX) / this.scale;
  }

  screenToWorldY(clientY: number): number {
    const rect = this.canvas.getBoundingClientRect();
    return (clientY - rect.top - this.originY) / this.scale;
  }

  render(
    world: SoftBodyWorld,
    aim: AimState,
    danger: number,
    time: number,
    dt: number,
  ): void {
    this.updateEffects(dt);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(this.bg, 0, 0, this.width, this.height);

    this.setWorldTransform();
    this.drawBumpers(ctx, world);

    const bodies = world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      drawWaterBalloon(ctx, bodies[i], time);
    }
    this.drawEffects(ctx);
    this.drawFrontGlass(ctx, time, danger);
    this.drawArenaBoundary(ctx, world);
    this.drawAimLine(ctx, world, aim, time);
    const selected = aim.supply[aim.selectedSlot];
    if (aim.visible && selected?.id !== undefined) {
      const body = bodies.find((candidate) => candidate.id === selected.id);
      if (body) {
        ctx.fillStyle = '#654784';
        ctx.beginPath();
        ctx.arc(body.centerX, body.top - 0.11, 0.035, 0, TAU);
        ctx.fill();
      }
    }

  }

  spawnMerge(x: number, y: number, level: JellyLevel, chain: number): void {
    const count = Math.min(26, 12 + chain * 3);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * TAU + Math.random() * 0.55;
      const speed = 1.2 + Math.random() * 2.6;
      const life = 0.5 + Math.random() * 0.55;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.8,
        r: 0.025 + Math.random() * 0.06,
        life,
        maxLife: life,
        color: i % 3 === 0 ? level.pale : i % 3 === 1 ? level.glow : level.color,
        gravity: 5.2,
      });
    }
    if (this.particles.length > 180) this.particles.splice(0, this.particles.length - 180);
    this.rings.push({ x, y, life: 0.46, maxLife: 0.46, radius: 0.18, width: 0.055, color: level.pale });
    this.rings.push({ x, y, life: 0.7, maxLife: 0.7, radius: 0.28, width: 0.02, color: level.glow });
    const flashLife = 0.26 + Math.min(0.2, chain * 0.025);
    this.flashes.push({ x, y, life: flashLife, maxLife: flashLife, radius: 0.75, color: level.glow });
    if (this.flashes.length > 8) this.flashes.shift();
  }

  spawnLand(x: number, y: number, level: JellyLevel): void {
    this.rings.push({ x, y, life: 0.32, maxLife: 0.32, radius: 0.12, width: 0.035, color: level.pale });
    for (let i = 0; i < 5; i++) {
      const angle = Math.PI + (i / 4) * Math.PI + (Math.random() - 0.5) * 0.4;
      const life = 0.25 + Math.random() * 0.2;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * 0.9,
        vy: Math.sin(angle) * 0.3,
        r: 0.02 + Math.random() * 0.025,
        life,
        maxLife: life,
        color: level.pale,
        gravity: 2.5,
      });
    }
  }

  spawnToolPulse(x: number, y: number, color = '#ffffff'): void {
    this.rings.push({ x, y, life: 0.45, maxLife: 0.45, radius: 0.18, width: 0.03, color });
  }

  private updateEffects(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.vx *= 0.996;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].life -= dt;
      if (this.rings[i].life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      this.flashes[i].life -= dt;
      if (this.flashes[i].life <= 0) this.flashes.splice(i, 1);
    }
  }

  private drawEffects(ctx: CanvasRenderingContext2D): void {
    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i];
      const t = f.life / f.maxLife;
      const alpha = Math.pow(t, 1.3) * 0.55;
      const r = f.radius * (1.25 - t * 0.4);
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
      g.addColorStop(0, rgba(f.color, alpha));
      g.addColorStop(0.25, rgba(f.color, alpha * 0.55));
      g.addColorStop(1, rgba(f.color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(f.x, f.y, r, 0, TAU);
      ctx.fill();
    }
    for (let i = 0; i < this.rings.length; i++) {
      const ring = this.rings[i];
      const t = 1 - ring.life / ring.maxLife;
      const r = ring.radius + t * (0.75 + ring.radius);
      ctx.strokeStyle = rgba(ring.color, (1 - t) * 0.65);
      ctx.lineWidth = ring.width * (1 - t * 0.55);
      ctx.beginPath();
      ctx.ellipse(ring.x, ring.y, r, r * 0.82, 0, 0, TAU);
      ctx.stroke();
    }
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const alpha = Math.min(1, p.life / p.maxLife) * 0.86;
      ctx.fillStyle = rgba(p.color, alpha);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.65 + alpha * 0.7), 0, TAU);
      ctx.fill();
    }
  }

  private setWorldTransform(): void {
    this.ctx.setTransform(
      this.dpr * this.scale,
      0,
      0,
      this.dpr * this.scale,
      this.dpr * this.originX,
      this.dpr * this.originY,
    );
  }

  private rebuildBackground(): void {
    this.bg.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.bg.height = Math.max(1, Math.floor(this.height * this.dpr));
    const ctx = this.bgCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    // Dreamy studio backdrop.
    const sky = ctx.createLinearGradient(0, 0, this.width, this.height);
    sky.addColorStop(0, '#e9d9ff');
    sky.addColorStop(0.34, '#ffdce9');
    sky.addColorStop(0.7, '#ffe5d1');
    sky.addColorStop(1, '#d6f4ff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, this.width, this.height);

    const glowA = ctx.createRadialGradient(
      this.width * 0.16,
      this.height * 0.18,
      0,
      this.width * 0.16,
      this.height * 0.18,
      this.width * 0.55,
    );
    glowA.addColorStop(0, 'rgba(255,255,255,0.55)');
    glowA.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glowA;
    ctx.fillRect(0, 0, this.width, this.height);

    const glowB = ctx.createRadialGradient(
      this.width * 0.84,
      this.height * 0.1,
      0,
      this.width * 0.84,
      this.height * 0.1,
      this.width * 0.45,
    );
    glowB.addColorStop(0, 'rgba(255,186,222,0.28)');
    glowB.addColorStop(1, 'rgba(255,186,222,0)');
    ctx.fillStyle = glowB;
    ctx.fillRect(0, 0, this.width, this.height);

    this.setBgWorldTransform(ctx);
    // Soft out-of-focus bokeh behind the glass.
    const bubbles: Array<[number, number, number, string]> = [
      [-2.75, 1.3, 0.58, 'rgba(255,255,255,0.24)'],
      [2.65, 2.35, 0.4, 'rgba(255,201,227,0.22)'],
      [2.35, 5.8, 0.22, 'rgba(169,233,255,0.22)'],
      [-2.5, 6.4, 0.3, 'rgba(255,255,255,0.24)'],
      [1.8, 0.55, 0.16, 'rgba(255,255,255,0.25)'],
    ];
    for (const [x, y, r, color] of bubbles) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
    }

    this.drawGlassBack(ctx);
    this.setBgWorldTransform(ctx);
    // A faint horizon glow at the jar base.
    const baseGlow = ctx.createRadialGradient(0, 7.45, 0, 0, 7.45, 3.65);
    baseGlow.addColorStop(0, 'rgba(255,255,255,0.5)');
    baseGlow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = baseGlow;
    ctx.beginPath();
    ctx.ellipse(0, 7.5, 3.45, 0.45, 0, 0, TAU);
    ctx.fill();
    // Darken the painted studio/glass only; live water balloons are drawn
    // afterwards so they keep their saturated colour and contrast.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = 'rgba(38, 23, 58, 0.42)';
    ctx.fillRect(0, 0, this.width, this.height);
  }

  private setBgWorldTransform(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(
      this.dpr * this.scale,
      0,
      0,
      this.dpr * this.scale,
      this.dpr * this.originX,
      this.dpr * this.originY,
    );
  }

  private drawGlassBack(ctx: CanvasRenderingContext2D): void {
    const left = this.glassLeft;
    const right = this.glassRight;
    const top = this.glassTop;
    const floor = this.glassFloor;
    const radius = this.glassRadius;
    // Slight outer bloom.
    ctx.save();
    ctx.shadowColor = 'rgba(167, 115, 183, 0.12)';
    ctx.shadowBlur = 22;
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    this.arenaPath(ctx, left - 0.05, right + 0.05, top - 0.03, floor + 0.02, radius + 0.05, this.glassChamfer + 0.05);
    ctx.fill();
    ctx.restore();

    const back = ctx.createLinearGradient(0, top, 0, floor);
    back.addColorStop(0, 'rgba(193, 232, 255, 0.2)');
    back.addColorStop(0.28, 'rgba(255, 239, 250, 0.16)');
    back.addColorStop(0.63, 'rgba(208, 236, 255, 0.17)');
    back.addColorStop(0.86, 'rgba(255, 216, 236, 0.25)');
    back.addColorStop(1, 'rgba(255, 245, 250, 0.4)');
    ctx.fillStyle = back;
    this.arenaPath(ctx, left, right, top, floor, radius, this.glassChamfer);
    ctx.fill();

    // Frosted inner wall and subtle wet caustics.
    ctx.save();
    this.arenaPath(ctx, left, right, top, floor, radius, this.glassChamfer);
    ctx.clip();
    const inner = ctx.createRadialGradient(0, 4.4, 0.1, 0, 4.4, 3.4);
    inner.addColorStop(0, 'rgba(154, 224, 255, 0.13)');
    inner.addColorStop(0.55, 'rgba(255, 226, 244, 0.12)');
    inner.addColorStop(1, 'rgba(255, 174, 208, 0.18)');
    ctx.fillStyle = inner;
    ctx.fillRect(left, top, right - left, floor - top);

    // A soft water-like luminance behind the pile, plus in-glass bubbles.
    const water = ctx.createRadialGradient(0, 6.9, 0.1, 0, 6.9, 3.3);
    water.addColorStop(0, 'rgba(172, 239, 255, 0.24)');
    water.addColorStop(0.55, 'rgba(255, 215, 237, 0.1)');
    water.addColorStop(1, 'rgba(255, 215, 237, 0)');
    ctx.fillStyle = water;
    ctx.beginPath();
    ctx.ellipse(0, 6.9, (right - left) * 0.48, 1.05, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 0.02;
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.ellipse(left + 0.8 + i * 0.95, 6.95, 0.5 + i * 0.06, 0.09, 0, 0, TAU);
      ctx.stroke();
    }
    for (let i = 0; i < 9; i++) {
      const x = left + 0.35 + ((i * 1.71) % (right - left - 0.7));
      const y = 1.2 + ((i * 2.37) % 4.7);
      ctx.strokeStyle = `rgba(255,255,255,${0.08 + (i % 3) * 0.025})`;
      ctx.lineWidth = 0.011;
      ctx.beginPath();
      ctx.arc(x, y, 0.035 + (i % 4) * 0.018, 0, TAU);
      ctx.stroke();
    }
    // back-wall vertical highlights
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 0.028;
    for (const x of [left + 0.3, right - 0.3]) {
      ctx.beginPath();
      ctx.moveTo(x, 0.65);
      ctx.lineTo(x, 6.45);
      ctx.stroke();
    }
    ctx.restore();

    // Base slab.
    const base = ctx.createLinearGradient(0, 7.05, 0, 7.52);
    base.addColorStop(0, 'rgba(249,246,255,0.78)');
    base.addColorStop(0.45, 'rgba(255,226,237,0.7)');
    base.addColorStop(1, 'rgba(210,183,231,0.7)');
    ctx.fillStyle = base;
    this.roundRectPath(ctx, left - 0.15, 7.22, right - left + 0.3, 0.22, 0.11);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.76)';
    ctx.lineWidth = 0.018;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    this.roundRectPath(ctx, left - 0.24, 7.41, right - left + 0.48, 0.12, 0.06);
    ctx.fill();

    // Top rim and lip.
    ctx.strokeStyle = 'rgba(255,255,255,0.96)';
    ctx.lineWidth = 0.055;
    ctx.beginPath();
    ctx.moveTo(left - 0.03, top + 0.2);
    ctx.lineTo(left - 0.03, top);
    ctx.quadraticCurveTo(left - 0.03, top - 0.06, left + 0.12, top - 0.06);
    ctx.lineTo(right - 0.12, top - 0.06);
    ctx.quadraticCurveTo(right + 0.03, top - 0.06, right + 0.03, top + 0.2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(167, 142, 190, 0.18)';
    ctx.lineWidth = 0.018;
    ctx.beginPath();
    ctx.moveTo(left + 0.07, 0.2);
    ctx.lineTo(left + 0.07, 6.75);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(right - 0.07, 0.2);
    ctx.lineTo(right - 0.07, 6.75);
    ctx.stroke();

    // Side glass bloom.
    const side = ctx.createLinearGradient(left, 0, left + 0.38, 0);
    side.addColorStop(0, 'rgba(255,255,255,0.28)');
    side.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = side;
    ctx.fillRect(left, top, 0.38, floor - top);
  }

  private drawBumpers(ctx: CanvasRenderingContext2D, world: SoftBodyWorld): void {
    const leftWall = world.bounds.left;
    const rightWall = world.bounds.right;
    ctx.save();
    ctx.beginPath();
    ctx.rect(leftWall, -0.2, rightWall - leftWall, 7.5);
    ctx.clip();
    for (const side of [world.bumpers.left, world.bumpers.right]) {
      if (!side.enabled) continue;
      const wall = side.side === 'left' ? leftWall : rightWall;
      const centerX = side.side === 'left'
        ? wall - side.progress * side.radius
        : wall + side.progress * side.radius;
      ctx.fillStyle = 'rgba(87, 92, 111, 0.94)';
      ctx.strokeStyle = 'rgba(255,255,255,0.42)';
      ctx.lineWidth = 0.028;
      ctx.beginPath();
      ctx.arc(centerX, side.y, side.radius, 0, TAU);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.84)';
      ctx.beginPath();
      ctx.arc(wall, side.y, 0.045, 0, TAU);
      ctx.fill();
      const glow = ctx.createRadialGradient(wall, side.y, 0, wall, side.y, side.radius * 1.3);
      glow.addColorStop(0, `rgba(255,255,255,${0.08 + side.progress * 0.12})`);
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(wall, side.y, side.radius * 1.3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawAimLine(
    ctx: CanvasRenderingContext2D,
    world: SoftBodyWorld,
    aim: AimState,
    time: number,
  ): void {
    if (!aim.visible || aim.selectedSlot < 0) return;
    const selected = aim.supply[aim.selectedSlot];
    if (!selected || !selected.level) return;
    const originX = selected.x;
    const originY = selected.y;
    const vx = aim.vx;
    const vy = aim.vy;
    if (Math.abs(vx) + Math.abs(vy) < 0.1) return;
    const dt = world.tuning.fixedStep / world.tuning.substeps;
    const damping = Math.exp(-world.tuning.airDamping * 120 * dt);
    const margin = selected.radius + world.tuning.wallMargin;
    const xmin = world.bounds.left + margin;
    const xmax = world.bounds.right - margin;
    const ymin = (world.bounds.ceiling ?? -Infinity) + margin;
    const ymax = world.bounds.floor - margin;
    let x = originX, y = originY;
    let dx = vx, dy = vy;
    ctx.save();
    ctx.beginPath();
    let outsideBall = false;
    for (let i = 0; i < Math.ceil(1.5 / dt); i++) {
      dx *= damping;
      dy = dy * damping + world.tuning.gravity * dt;
      const nx = x + dx * dt, ny = y + dy * dt;
      const fraction = Math.max(0, Math.min(1,
        dx < 0 ? (xmin - x) / (dx * dt) : dx > 0 ? (xmax - x) / (dx * dt) : 1,
        dy < 0 ? (ymin - y) / (dy * dt) : dy > 0 ? (ymax - y) / (dy * dt) : 1));
      x += (nx - x) * fraction;
      y += (ny - y) * fraction;
      if (outsideBall) ctx.lineTo(x, y);
      else if (Math.hypot(x - originX, y - originY) >= selected.radius * 0.9 || fraction < 1) {
        ctx.moveTo(x, y);
        outsideBall = true;
      }
      if (fraction < 1) break;
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(69,46,94,0.84)';
    ctx.lineWidth = 0.077;
    ctx.stroke();
    ctx.strokeStyle = '#fff9ff';
    ctx.lineWidth = 0.039;
    ctx.setLineDash([0.085, 0.09]);
    ctx.lineDashOffset = -time * 0.38;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(x, y, 0.067, 0, TAU);
    ctx.fillStyle = '#fff9ff';
    ctx.fill();
    ctx.lineWidth = 0.031;
    ctx.strokeStyle = '#573e72';
    ctx.stroke();
    ctx.restore();
  }

  private drawArenaBoundary(ctx: CanvasRenderingContext2D, world: SoftBodyWorld): void {
    const { left, right, floor, ceiling } = world.bounds;
    const top = ceiling ?? 0;
    const chamfer = world.bounds.chamfer ?? 0;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(left, top);
    ctx.lineTo(right, top);
    ctx.lineTo(right, floor - chamfer);
    ctx.lineTo(right - chamfer, floor);
    ctx.lineTo(left + chamfer, floor);
    ctx.lineTo(left, floor - chamfer);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.052;
    ctx.strokeStyle = 'rgba(255,248,255,0.82)';
    ctx.stroke();
    ctx.lineWidth = 0.016;
    ctx.strokeStyle = 'rgba(76,50,101,0.62)';
    ctx.stroke();
    // Top corner brackets stay light so the limits read on darker glass.
    ctx.strokeStyle = 'rgba(255,248,255,0.92)';
    ctx.lineWidth = 0.035;
    ctx.lineCap = 'square';
    const arm = 0.28;
    ctx.beginPath();
    ctx.moveTo(left, top + arm); ctx.lineTo(left, top); ctx.lineTo(left + arm, top);
    ctx.moveTo(right - arm, top); ctx.lineTo(right, top); ctx.lineTo(right, top + arm);
    ctx.stroke();
    ctx.restore();
  }

  private drawFrontGlass(ctx: CanvasRenderingContext2D, time: number, danger: number): void {
    const left = this.glassLeft;
    const right = this.glassRight;
    const top = this.glassTop;
    const floor = this.glassFloor;
    const radius = this.glassRadius;
    ctx.save();
    // Front pane outline and a wet inner edge.
    this.arenaPath(ctx, left, right, top, floor, radius, this.glassChamfer);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 0.035;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(160, 126, 188, 0.24)';
    ctx.lineWidth = 0.085;
    ctx.stroke();
    this.arenaPath(ctx, left, right, top, floor, radius, this.glassChamfer);
    ctx.clip();
    // Diagonal sheen.
    const sheen = ctx.createLinearGradient(left + 0.9, 0, 0.3, this.glassFloor);
    sheen.addColorStop(0, 'rgba(255,255,255,0.16)');
    sheen.addColorStop(0.34, 'rgba(255,255,255,0.03)');
    sheen.addColorStop(0.55, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(255,255,255,0.06)');
    ctx.fillStyle = sheen;
    ctx.fillRect(left, top, right - left, floor - top);
    // Left and right rim sweeps.
    const leftSweep = ctx.createLinearGradient(left, 0, left + 0.52, 0);
    leftSweep.addColorStop(0, 'rgba(255,255,255,0.32)');
    leftSweep.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = leftSweep;
    ctx.fillRect(left, top, 0.52, floor - top);
    const rightSweep = ctx.createLinearGradient(right - 0.3, 0, right, 0);
    rightSweep.addColorStop(0, 'rgba(255,255,255,0)');
    rightSweep.addColorStop(1, 'rgba(255,255,255,0.22)');
    ctx.fillStyle = rightSweep;
    ctx.fillRect(right - 0.3, top, 0.3, floor - top);
    // Glass sparkle on the upper-left shoulder.
    const star = ctx.createRadialGradient(left + 0.85, 0.55, 0, left + 0.85, 0.55, 0.24);
    star.addColorStop(0, `rgba(255,255,255,${0.8 - danger * 0.3})`);
    star.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = star;
    ctx.beginPath();
    ctx.arc(left + 0.85, 0.55, 0.24, 0, TAU);
    ctx.fill();
    // Light streak drifting on the glass.
    const sx = left + 0.95 + ((time * 0.06) % (right - left - 1.4));
    const streak = ctx.createLinearGradient(sx, 1.1, sx + 0.26, 5.7);
    streak.addColorStop(0, 'rgba(255,255,255,0)');
    streak.addColorStop(0.45, 'rgba(255,255,255,0.12)');
    streak.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = streak;
    ctx.fillRect(sx, 1.1, 0.2, 4.6);
    ctx.restore();
    // Top lip highlight, in front of the candy but behind the UI.
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 0.028;
    ctx.beginPath();
    ctx.moveTo(left + 0.01, this.glassTop);
    ctx.quadraticCurveTo(0, -0.11, right - 0.01, this.glassTop);
    ctx.stroke();
  }

  private findLandingY(bodies: SoftBody[], x: number): number {
    let landing = 7.15;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (x > b.left - 0.08 && x < b.right + 0.08) {
        if (b.top < landing) landing = b.top;
      }
    }
    return Math.max(-0.25, landing - 0.03);
  }

  private arenaPath(
    ctx: CanvasRenderingContext2D,
    left: number,
    right: number,
    top: number,
    floor: number,
    radius: number,
    chamfer: number,
  ): void {
    const r = Math.min(radius, (right - left) / 2, (floor - top) / 2);
    ctx.beginPath();
    ctx.moveTo(left + r, top);
    ctx.lineTo(right - r, top);
    ctx.quadraticCurveTo(right, top, right, top + r);
    ctx.lineTo(right, floor - chamfer);
    ctx.lineTo(right - chamfer, floor);
    ctx.lineTo(left + chamfer, floor);
    ctx.lineTo(left, floor - chamfer);
    ctx.lineTo(left, top + r);
    ctx.quadraticCurveTo(left, top, left + r, top);
    ctx.closePath();
  }
  private roundRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }
}
