import type { JellyLevel } from '../config/levels';
import type { SoftBody } from './SoftBody';
import { rgba } from '../utils/colors';

export interface WaterDrawOptions {
  showLabel?: boolean;
  showDebug?: boolean;
  alpha?: number;
  /** Visual scale multiplier around the smoothed centre. */
  scale?: number;
  /** Drop expensive internal caustics on dense stress/pile frames. */
  lite?: boolean;
}

const TAU = Math.PI * 2;

/** Smooth closed Catmull-Rom silhouette through all membrane nodes. */
export function traceWaterPath(ctx: CanvasRenderingContext2D, body: SoftBody): void {
  const n = body.n;
  const x = body.px;
  const y = body.py;
  ctx.beginPath();
  ctx.moveTo(x[0], y[0]);
  for (let i = 0; i < n; i++) {
    const p0 = i === 0 ? n - 1 : i - 1;
    const p1 = i;
    const p2 = (i + 1) % n;
    const p3 = (i + 2) % n;
    const cp1x = x[p1] + (x[p2] - x[p0]) / 6;
    const cp1y = y[p1] + (y[p2] - y[p0]) / 6;
    const cp2x = x[p2] - (x[p3] - x[p1]) / 6;
    const cp2y = y[p2] - (y[p3] - y[p1]) / 6;
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x[p2], y[p2]);
  }
  ctx.closePath();
}

function createBodyGradient(
  ctx: CanvasRenderingContext2D,
  body: SoftBody,
  level: JellyLevel,
): CanvasGradient {
  const { centerX: cx, centerY: cy, radius: r, liquidX, liquidY } = body;
  if (level.special === 'rainbow') {
    const conic = ctx.createConicGradient(-0.7, cx, cy);
    conic.addColorStop(0, 'rgba(255, 143, 197, 0.9)');
    conic.addColorStop(0.16, 'rgba(255, 225, 111, 0.9)');
    conic.addColorStop(0.32, 'rgba(113, 239, 185, 0.9)');
    conic.addColorStop(0.5, 'rgba(114, 213, 255, 0.9)');
    conic.addColorStop(0.67, 'rgba(168, 139, 255, 0.9)');
    conic.addColorStop(0.83, 'rgba(255, 183, 233, 0.9)');
    conic.addColorStop(1, 'rgba(255, 143, 197, 0.9)');
    return conic;
  }
  if (level.special === 'pearl' || level.special === 'cosmic') {
    const g = ctx.createLinearGradient(cx - r, cy - r, cx + r * 0.7, cy + r);
    g.addColorStop(0, 'rgba(255, 252, 247, 0.92)');
    g.addColorStop(0.3, 'rgba(255, 218, 232, 0.88)');
    g.addColorStop(0.6, 'rgba(211, 242, 255, 0.88)');
    g.addColorStop(1, 'rgba(255, 228, 194, 0.9)');
    return g;
  }
  const g = ctx.createLinearGradient(
    cx - r * 0.6 + liquidX * 0.35,
    cy - r * 0.9 + liquidY * 0.3,
    cx + r * 0.75,
    cy + r,
  );
  g.addColorStop(0, rgba(level.color, 0.84));
  g.addColorStop(0.12, rgba(level.color, 0.95));
  g.addColorStop(0.64, rgba(level.color, 0.98));
  g.addColorStop(1, rgba(level.deep, 0.98));
  return g;
}

/**
 * Draw one filled water balloon. The silhouette is always the simulation's
 * spline - no elliptical approximation. Highlights, internal liquid shift and
 * labels are clipped/anchored to that same deforming contour.
 */
export function drawWaterBalloon(
  ctx: CanvasRenderingContext2D,
  body: SoftBody,
  time: number,
  options: WaterDrawOptions = {},
): void {
  const level = body.level;
  const alpha = options.alpha ?? 1;
  const scale = physicalPop(body) * (options.scale ?? 1);
  const cx = body.centerX;
  const cy = body.centerY;

  ctx.save();
  ctx.globalAlpha = alpha;
  if (scale !== 1) {
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);
  }

  const r = body.radius;
  const lite = options.lite === true;
  // A soft contact/ambient shadow underneath the membrane.
  if (!lite) {
    const shadow = ctx.createRadialGradient(cx, cy + r * 0.52, 0, cx, cy + r * 0.52, r * 1.02);
    shadow.addColorStop(0, 'rgba(66, 42, 72, 0.18)');
    shadow.addColorStop(0.6, 'rgba(66, 42, 72, 0.07)');
    shadow.addColorStop(1, 'rgba(66, 42, 72, 0)');
    ctx.fillStyle = shadow;
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.62, r * 0.94, r * 0.43, 0, 0, TAU);
    ctx.fill();
  }

  // Transparent water body.
  traceWaterPath(ctx, body);
  ctx.fillStyle = createBodyGradient(ctx, body, level);
  ctx.fill();
  ctx.save();
  traceWaterPath(ctx, body);
  ctx.clip();

  if (!lite) {
    // Cooler/darker lower water depth, following the deformed contour.
    const depth = ctx.createLinearGradient(cx, cy - r * 0.3, cx, cy + r * 1.15);
    depth.addColorStop(0, 'rgba(255,255,255,0)');
    depth.addColorStop(0.58, rgba(level.deep, 0.04));
    depth.addColorStop(1, rgba(level.deep, 0.23));
    ctx.fillStyle = depth;
    ctx.fillRect(cx - r * 2, cy - r * 2, r * 4, r * 4);

    // Internal liquid lens: a warm, low-contrast core that trails the membrane.
    const qx = body.liquidX / Math.max(0.001, r);
    const qy = body.liquidY / Math.max(0.001, r);
    const coreX = cx + body.liquidX * 1.5;
    const coreY = cy + r * 0.13 + body.liquidY * 1.35;
    const core = ctx.createRadialGradient(coreX, coreY, r * 0.05, coreX, coreY, r * 0.94);
    core.addColorStop(0, rgba(level.glow, 0.2));
    core.addColorStop(0.42, rgba(level.glow, 0.06));
    core.addColorStop(1, rgba(level.color, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.ellipse(coreX, coreY, r * 0.86, r * 0.76, qx * 0.22, 0, TAU);
    ctx.fill();

    // A couple of refracted caustic strokes, displaced by the liquid velocity.
    for (let i = 0; i < 2; i++) {
      const phase = time * (0.16 + i * 0.03) + body.id * 2.7 + i * 2.1;
      const bx = cx + Math.cos(phase) * r * (0.38 + i * 0.13) + body.liquidX * 1.2;
      const by = cy + Math.sin(phase * 0.8) * r * (0.3 + i * 0.1) + body.liquidY * 1.1;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.arc(bx, by, r * 0.06, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.lineWidth = r * 0.012;
      ctx.beginPath();
      ctx.arc(bx, by, r * 0.1, 0, TAU);
      ctx.stroke();
    }

    // Reflected cool light near the lower rim.
    const bounce = ctx.createRadialGradient(cx + r * 0.12, cy + r * 0.75, 0, cx + r * 0.12, cy + r * 0.75, r * 0.4);
    bounce.addColorStop(0, 'rgba(255,255,255,0.07)');
    bounce.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = bounce;
    ctx.fillRect(cx - r, cy + r * 0.35, r * 2, r * 0.85);
  }

  // Window reflection on the upper-left shoulder. Its clipping path is the
  // live simulation, so it bends and dissipates with the membrane.
  const glintX = cx - r * 0.4 + body.liquidX * 0.16;
  const glintY = cy - r * 0.52 + body.liquidY * 0.12;
  const glint = ctx.createRadialGradient(glintX, glintY, 0, glintX, glintY, r * 0.42);
  glint.addColorStop(0, 'rgba(255,255,255,0.58)');
  glint.addColorStop(0.28, 'rgba(255,255,255,0.2)');
  glint.addColorStop(0.7, 'rgba(255,255,255,0.02)');
  glint.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glint;
  ctx.beginPath();
  ctx.ellipse(glintX, glintY, r * 0.25, r * 0.1, -0.45, 0, TAU);
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.beginPath();
  ctx.arc(cx + r * 0.3, cy - r * 0.28, Math.max(0.02, r * 0.026), 0, TAU);
  ctx.fill();

  ctx.restore();

  // Wet membrane. A deep inner rim gives the thin film volume; the pale/white
  // line on the lit shoulder is the only strong specular edge.
  ctx.save();
  traceWaterPath(ctx, body);
  ctx.clip();
  traceWaterPath(ctx, body);
  ctx.lineWidth = Math.max(0.75, r * 0.13);
  ctx.strokeStyle = rgba(level.deep, 0.34);
  ctx.stroke();
  ctx.restore();
  traceWaterPath(ctx, body);
  ctx.lineWidth = Math.max(0.5, r * 0.042);
  ctx.strokeStyle = rgba(level.pale, 0.52);
  ctx.stroke();
  traceWaterPath(ctx, body);
  ctx.lineWidth = Math.max(0.25, r * 0.015);
  ctx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctx.stroke();

  // A partial cool meniscus on the lit upper-left shoulder.
  const rim = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  rim.addColorStop(0, 'rgba(255,255,255,0.95)');
  rim.addColorStop(0.3, 'rgba(255,255,255,0.24)');
  rim.addColorStop(0.62, 'rgba(255,255,255,0)');
  traceWaterPath(ctx, body);
  ctx.strokeStyle = rim;
  ctx.lineWidth = Math.max(0.4, r * 0.028);
  ctx.stroke();

  if (options.showLabel !== false) {
    drawNumber(ctx, body, level, r, cx, cy);
  }

  if (options.showDebug) {
    drawDebug(ctx, body, r);
  }
  ctx.restore();
}

function physicalPop(body: SoftBody): number {
  if (body.popPhase >= 1) return 1;
  const t = Math.min(1, Math.max(0, body.popPhase));
  // A small elastic overshoot as the merged balloon appears.
  return 0.32 + 0.68 * (1 + Math.sin(t * Math.PI * 1.2) * 0.13) * Math.min(1, t * 3.2);
}

function drawNumber(
  ctx: CanvasRenderingContext2D,
  body: SoftBody,
  level: JellyLevel,
  r: number,
  cx: number,
  cy: number,
): void {
  const text = String(level.value);
  const digits = text.length;
  const size = r * (digits <= 2 ? 0.88 : digits === 3 ? 0.75 : 0.58);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${size}px "Fredoka", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = rgba(level.deep, 0.78);
  ctx.lineWidth = Math.max(0.05, r * 0.12);
  ctx.strokeText(text, cx, cy + r * 0.03);
  const fill = ctx.createLinearGradient(0, cy - size * 0.5, 0, cy + size * 0.5);
  fill.addColorStop(0, '#fffdfa');
  fill.addColorStop(1, rgba(level.pale, 0.92));
  ctx.fillStyle = fill;
  ctx.fillText(text, cx, cy + r * 0.03);
  ctx.restore();
}

function drawDebug(ctx: CanvasRenderingContext2D, body: SoftBody, r: number): void {
  ctx.save();
  ctx.lineWidth = Math.max(0.25, r * 0.014);
  ctx.strokeStyle = 'rgba(45,255,192,0.54)';
  for (let i = 0; i < body.n; i++) {
    const j = (i + 1) % body.n;
    ctx.beginPath();
    ctx.moveTo(body.px[i], body.py[i]);
    ctx.lineTo(body.px[j], body.py[j]);
    ctx.stroke();
  }
  for (let i = 0; i < body.n; i++) {
    ctx.fillStyle = i % 4 === 0 ? '#ff4e8d' : 'rgba(255,255,255,0.84)';
    ctx.beginPath();
    ctx.arc(body.px[i], body.py[i], Math.max(0.5, r * 0.025), 0, TAU);
    ctx.fill();
  }
  // liquid offset
  ctx.strokeStyle = 'rgba(255,217,122,0.9)';
  ctx.lineWidth = Math.max(0.3, r * 0.026);
  ctx.beginPath();
  ctx.moveTo(body.centerX, body.centerY);
  ctx.lineTo(body.centerX + body.liquidX * 2.1, body.centerY + body.liquidY * 2.1);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,217,122,0.95)';
  ctx.beginPath();
  ctx.arc(body.centerX + body.liquidX * 2.1, body.centerY + body.liquidY * 2.1, Math.max(0.6, r * 0.04), 0, TAU);
  ctx.fill();
  ctx.restore();
}
