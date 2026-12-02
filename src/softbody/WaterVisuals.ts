import type { JellyLevel } from '../config/levels';
import type { SoftBody } from './SoftBody';
import { rgba } from '../utils/colors';

export interface WaterDrawOptions {
  showLabel?: boolean;
  showDebug?: boolean;
  alpha?: number;
  /** Visual scale multiplier around the smoothed centre. */
  scale?: number;
  /** Kept for API compatibility; the flat film is already cheap. */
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

function physicalPop(body: SoftBody): number {
  if (body.popPhase >= 1) return 1;
  const t = Math.min(1, Math.max(0, body.popPhase));
  return 0.32 + 0.68 * (1 + Math.sin(t * Math.PI * 1.2) * 0.13) * Math.min(1, t * 3.2);
}

/**
 * A deliberately flat, high-contrast water balloon.
 *
 * The user's brief asked for a clear silhouette instead of layered concentric
 * gradients, so the body is one solid colour with a dark membrane outline.
 * Deformation still comes entirely from the live 28-node contour.
 */
export function drawWaterBalloon(
  ctx: CanvasRenderingContext2D,
  body: SoftBody,
  time: number,
  options: WaterDrawOptions = {},
): void {
  const level = body.level;
  const scale = physicalPop(body) * (options.scale ?? 1);
  const cx = body.centerX;
  const cy = body.centerY;
  const r = body.radius;

  ctx.save();
  ctx.globalAlpha = options.alpha ?? 1;
  if (scale !== 1) {
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);
  }

  traceWaterPath(ctx, body);
  ctx.fillStyle = rgba(level.color, 0.97);
  ctx.fill();

  // A single soft top-left window reflection, clipped to the exact contour.
  ctx.save();
  traceWaterPath(ctx, body);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.beginPath();
  ctx.ellipse(
    cx - r * 0.34,
    cy - r * 0.48,
    r * 0.25,
    r * 0.105,
    -0.5,
    0,
    TAU,
  );
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = Math.max(0.003, r * 0.012);
  ctx.beginPath();
  ctx.arc(cx - r * 0.34, cy - r * 0.48, r * 0.17, Math.PI * 0.95, Math.PI * 1.72);
  ctx.stroke();
  if (options.showLabel !== false) drawNumber(ctx, body);
  ctx.restore();

  if (options.showDebug) drawDebug(ctx, body, r);
  ctx.restore();
  void time;
}

/** Static supply / ghost balloon with the same flat film language. */
export function drawWaterBlob(
  ctx: CanvasRenderingContext2D,
  level: JellyLevel,
  x: number,
  y: number,
  radius: number,
  options: {
    alpha?: number;
    selected?: boolean;
    label?: boolean;
    squash?: number;
  } = {},
): void {
  const squash = options.squash ?? 1;
  ctx.save();
  ctx.globalAlpha = options.alpha ?? 1;
  ctx.translate(x, y);
  ctx.scale(1, squash);

  if (options.selected) {
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = Math.max(0.006, radius * 0.04);
    ctx.setLineDash([radius * 0.18, radius * 0.1]);
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.2, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.fillStyle = rgba(level.color, 0.98);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.fill();
  // Small reflection inside the fill.
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.3, -radius * 0.43, radius * 0.2, radius * 0.08, -0.5, 0, TAU);
  ctx.fill();

  if (options.label !== false) {
    const text = String(level.value);
    const digits = text.length;
    const size = radius * (digits <= 2 ? 0.96 : digits === 3 ? 0.78 : 0.6);
    ctx.font = `600 ${size}px "Fredoka", "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba(level.deep, 0.85);
    ctx.lineWidth = Math.max(0.006, radius * 0.035);
    ctx.strokeText(text, 0, radius * 0.03);
    ctx.fillStyle = '#fffdfa';
    ctx.fillText(text, 0, radius * 0.03);
  }
  ctx.restore();
}

function drawNumber(ctx: CanvasRenderingContext2D, body: SoftBody): void {
  const { level, radius: r, centerX: cx, centerY: cy } = body;
  const text = String(level.value);
  // Find a protected interior point when a compressed ring's mean is near its edge.
  let labelX = cx;
  let labelY = cy;
  let clearance = -Infinity;
  for (let sample = 0; sample < 7; sample++) {
    if (sample > 0 && clearance >= r * 0.68) break;
    const angle = (sample - 1) * TAU / 6;
    const x = sample === 0 ? cx : cx + Math.cos(angle) * r * 0.32;
    const y = sample === 0 ? cy : cy + Math.sin(angle) * r * 0.32;
    let inside = false;
    let nearestSq = Infinity;
    for (let i = 0, j = body.n - 1; i < body.n; j = i++) {
      const ax = body.px[j], ay = body.py[j];
      const dx = body.px[i] - ax, dy = body.py[i] - ay;
      if ((ay > y) !== (body.py[i] > y) && x < ax + dx * (y - ay) / dy) inside = !inside;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-8, dx * dx + dy * dy)));
      nearestSq = Math.min(nearestSq, (x - ax - dx * t) ** 2 + (y - ay - dy * t) ** 2);
    }
    const distance = Math.sqrt(nearestSq);
    if (inside && distance > clearance) {
      clearance = distance;
      labelX = x;
      labelY = y;
    }
  }
  if (clearance <= 0) return;
  const digits = text.length;
  const size = Math.min(r * (digits <= 2 ? 0.88 : digits === 3 ? 0.72 : 0.58), clearance * 2.05 / Math.hypot(digits * 0.61, 0.8));
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${size}px "Fredoka", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = rgba(level.deep, 0.88);
  ctx.lineWidth = Math.max(0.006, r * 0.035);
  ctx.strokeText(text, labelX, labelY);
  ctx.fillStyle = '#fffdf9';
  ctx.fillText(text, labelX, labelY);
  ctx.restore();
}

function drawDebug(ctx: CanvasRenderingContext2D, body: SoftBody, r: number): void {
  ctx.save();
  ctx.lineWidth = Math.max(0.003, r * 0.012);
  ctx.strokeStyle = 'rgba(45,255,192,0.6)';
  for (let i = 0; i < body.n; i++) {
    const j = (i + 1) % body.n;
    ctx.beginPath();
    ctx.moveTo(body.px[i], body.py[i]);
    ctx.lineTo(body.px[j], body.py[j]);
    ctx.stroke();
  }
  for (let i = 0; i < body.n; i++) {
    ctx.fillStyle = i % 4 === 0 ? '#ff4e8d' : 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(body.px[i], body.py[i], Math.max(0.35, r * 0.022), 0, TAU);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,217,122,0.9)';
  ctx.lineWidth = Math.max(0.004, r * 0.02);
  ctx.beginPath();
  ctx.moveTo(body.centerX, body.centerY);
  ctx.lineTo(body.centerX + body.liquidX * 2.1, body.centerY + body.liquidY * 2.1);
  ctx.stroke();
  ctx.restore();
}

