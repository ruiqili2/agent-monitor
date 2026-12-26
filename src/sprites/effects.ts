// ============================================================================
// Particle Effects — zzz, sparkle, code rain, smoke, error, coffee, lightning
// ============================================================================

import type { Particle, Bubble } from '@/lib/types';
import type { DelegationBeam } from '@/office/choreography';

// ---------------------------------------------------------------------------
// Particle rendering
// ---------------------------------------------------------------------------

export function drawParticle(ctx: CanvasRenderingContext2D, p: Particle): void {
  const progress = p.age / p.maxAge;
  const alpha = 1 - progress;

  ctx.save();
  ctx.globalAlpha = Math.max(0, alpha);

  switch (p.type) {
    case 'zzz':
      drawZzz(ctx, p.x, p.y, progress);
      break;
    case 'sparkle':
      drawSparkle(ctx, p.x, p.y, progress);
      break;
    case 'code':
      drawCodeRain(ctx, p.x, p.y, progress);
      break;
    case 'question':
      drawQuestion(ctx, p.x, p.y, progress);
      break;
    case 'check':
      drawCheck(ctx, p.x, p.y, progress);
      break;
    case 'coffee_steam':
      drawCoffeeSteam(ctx, p.x, p.y, progress);
      break;
    case 'smoke':
      drawSmoke(ctx, p.x, p.y, progress);
      break;
    case 'error':
      drawError(ctx, p.x, p.y, progress);
      break;
    case 'lightning':
      drawLightning(ctx, p.x, p.y, progress);
      break;
  }

  ctx.restore();
}

// --- Individual effects ---

function drawZzz(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  const sizes = [6, 8, 10];
  for (let i = 0; i < 3; i++) {
    const zy = y - 10 - i * 10 - progress * 20;
    const zx = x + 5 + i * 4;
    const za = Math.max(0, 1 - progress - i * 0.2);
    ctx.globalAlpha = za;
    ctx.font = `bold ${sizes[i]}px monospace`;
    ctx.fillStyle = '#AB47BC';
    ctx.fillText('z', zx, zy);
  }
}

function drawSparkle(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  const size = 3 + (1 - progress) * 4;
  const sparkY = y - 10 - progress * 15;
  ctx.fillStyle = '#FFCA28';
  // Star shape (simple cross)
  ctx.fillRect(x - 1, sparkY - size / 2, 2, size);
  ctx.fillRect(x - size / 2, sparkY - 1, size, 2);
  // Diagonal
  ctx.save();
  ctx.translate(x, sparkY);
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-1, -size / 3, 2, size / 1.5);
  ctx.fillRect(-size / 3, -1, size / 1.5, 2);
  ctx.restore();
}

function drawCodeRain(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  const chars = '01{}();=>const_let_fn';
  ctx.font = '7px monospace';
  ctx.fillStyle = '#4FC3F7';
  for (let i = 0; i < 5; i++) {
    const cx = x - 8 + i * 5 + Math.sin(progress * 6 + i) * 3;
    const cy = y - 20 + progress * 30 + i * 4;
    const ci = Math.floor((progress * 10 + i) % chars.length);
    ctx.globalAlpha = Math.max(0, 0.8 - i * 0.15 - progress * 0.5);
    ctx.fillText(chars[ci], cx, cy);
  }
}

function drawQuestion(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  const qy = y - 10 - progress * 15;
  ctx.font = 'bold 12px monospace';
  ctx.fillStyle = '#FF9800';
  ctx.textAlign = 'center';
  ctx.fillText('?', x, qy);
}

function drawCheck(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  const cy = y - 10 - progress * 15;
  ctx.font = 'bold 12px monospace';
  ctx.fillStyle = '#66BB6A';
  ctx.textAlign = 'center';
  ctx.fillText('✓', x, cy);
}

function drawCoffeeSteam(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  ctx.fillStyle = '#FFFFFF';
  for (let i = 0; i < 3; i++) {
    const sx = x + Math.sin(progress * 4 + i * 2) * 4;
    const sy = y - 10 - progress * 20 - i * 5;
    const size = 2 + (1 - progress) * 2;
    ctx.globalAlpha = Math.max(0, 0.5 - progress * 0.4 - i * 0.1);
    ctx.beginPath();
    ctx.arc(sx, sy, size, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSmoke(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  ctx.fillStyle = '#78909C';
  for (let i = 0; i < 4; i++) {
    const sx = x + Math.sin(progress * 3 + i * 1.5) * 6;
    const sy = y - 5 - progress * 25 - i * 4;
    const size = 3 + progress * 4 + i;
    ctx.globalAlpha = Math.max(0, 0.4 - progress * 0.3 - i * 0.08);
    ctx.beginPath();
    ctx.arc(sx, sy, size, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawError(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  const ey = y - 10 - progress * 10;
  const size = 6 + (1 - progress) * 4;
  // Red circle
  ctx.fillStyle = '#EF5350';
  ctx.beginPath();
  ctx.arc(x, ey, size, 0, Math.PI * 2);
  ctx.fill();
  // X mark
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 3, ey - 3);
  ctx.lineTo(x + 3, ey + 3);
  ctx.moveTo(x + 3, ey - 3);
  ctx.lineTo(x - 3, ey + 3);
  ctx.stroke();
}

function drawLightning(ctx: CanvasRenderingContext2D, x: number, y: number, progress: number): void {
  const ly = y - 20 - progress * 5;
  ctx.strokeStyle = '#FFCA28';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, ly - 8);
  ctx.lineTo(x - 3, ly - 2);
  ctx.lineTo(x + 1, ly - 2);
  ctx.lineTo(x - 2, ly + 6);
  ctx.stroke();
  // Glow
  ctx.shadowColor = '#FFCA28';
  ctx.shadowBlur = 6;
  ctx.stroke();
  ctx.shadowBlur = 0;
}

// ---------------------------------------------------------------------------
// Bubble rendering
// ---------------------------------------------------------------------------

export function drawBubble(ctx: CanvasRenderingContext2D, bubble: Bubble): void {
  const alpha = Math.min(1, bubble.ttl / 30);
  ctx.save();
  ctx.globalAlpha = alpha;

  const padding = 6;
  ctx.font = '9px monospace';
  const metrics = ctx.measureText(bubble.text);
  const bw = metrics.width + padding * 2;
  const bh = 16;
  const bx = bubble.x - bw / 2;
  const by = bubble.y - bh - 8;

  // Bubble background
  ctx.fillStyle = '#FFFFFFEE';
  roundRect(ctx, bx, by, bw, bh, 4);
  ctx.fill();
  ctx.strokeStyle = '#00000020';
  ctx.lineWidth = 1;
  roundRect(ctx, bx, by, bw, bh, 4);
  ctx.stroke();

  // Tail
  ctx.fillStyle = '#FFFFFFEE';
  ctx.beginPath();
  ctx.moveTo(bubble.x - 3, by + bh);
  ctx.lineTo(bubble.x, by + bh + 5);
  ctx.lineTo(bubble.x + 3, by + bh);
  ctx.fill();

  // Text
  ctx.fillStyle = '#333333';
  ctx.textAlign = 'center';
  ctx.fillText(bubble.text, bubble.x, by + 11);

  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  w: number, h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Particle factory helpers
// ---------------------------------------------------------------------------

export function createParticle(
  type: Particle['type'],
  x: number, y: number,
  maxAge?: number,
): Particle {
  return {
    type,
    x,
    y,
    age: 0,
    maxAge: maxAge ?? getDefaultMaxAge(type),
  };
}

function getDefaultMaxAge(type: Particle['type']): number {
  switch (type) {
    case 'zzz': return 90;
    case 'sparkle': return 40;
    case 'code': return 60;
    case 'question': return 50;
    case 'check': return 50;
    case 'coffee_steam': return 70;
    case 'smoke': return 80;
    case 'error': return 60;
    case 'lightning': return 30;
    default: return 60;
  }
}

export function tickParticles(particles: Particle[]): Particle[] {
  return particles
    .map(p => ({ ...p, age: p.age + 1 }))
    .filter(p => p.age < p.maxAge);
}

// ---------------------------------------------------------------------------
// Coordinator ↔ Subagent Curved Signal Arcs & Traveling Energy Packets
// ---------------------------------------------------------------------------

function quadBezierPoint(
  p0x: number,
  p0y: number,
  cx: number,
  cy: number,
  p1x: number,
  p1y: number,
  t: number,
): { x: number; y: number } {
  const inv = 1 - t;
  return {
    x: inv * inv * p0x + 2 * inv * t * cx + t * t * p1x,
    y: inv * inv * p0y + 2 * inv * t * cy + t * t * p1y,
  };
}

export function drawDelegationBeam(
  ctx: CanvasRenderingContext2D,
  beam: DelegationBeam,
  tick: number,
): void {
  const sx = beam.from.x;
  const sy = beam.from.y - 22;
  const tx = beam.to.x;
  const ty = beam.to.y - 20;

  const dist = Math.hypot(tx - sx, ty - sy);
  if (dist < 4) return;

  const arcLift = Math.min(92, Math.max(32, dist * 0.28));
  const cx = (sx + tx) / 2;
  const cy = Math.min(sy, ty) - arcLift;

  ctx.save();

  // 1. Soft isometric neon glow arc
  ctx.globalAlpha = 0.22 * beam.intensity;
  ctx.strokeStyle = beam.primaryColor;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.quadraticCurveTo(cx, cy, tx, ty);
  ctx.stroke();

  // 2. Crisp pixel-dashed carrier signal arc
  ctx.globalAlpha = 0.78 * beam.intensity;
  ctx.strokeStyle = beam.primaryColor;
  ctx.lineWidth = 1.5;
  if (typeof ctx.setLineDash === 'function') {
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -(tick * 1.6);
  }
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.quadraticCurveTo(cx, cy, tx, ty);
  ctx.stroke();
  if (typeof ctx.setLineDash === 'function') {
    ctx.setLineDash([]);
  }

  // 3. Traveling pixel-art energy packets along the curved arc
  const packetCount = 3;
  const speed = beam.direction === 'inbound' ? 0.024 : 0.019;

  for (let i = 0; i < packetCount; i++) {
    const t = ((tick * speed) + i / packetCount) % 1;
    const pt = quadBezierPoint(sx, sy, cx, cy, tx, ty, t);
    const trailT = Math.max(0, t - 0.045);
    const trail = quadBezierPoint(sx, sy, cx, cy, tx, ty, trailT);

    // Trailing spark pixel
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = beam.secondaryColor;
    ctx.fillRect(Math.round(trail.x - 1.5), Math.round(trail.y - 1.5), 3, 3);

    // Stepped pixel packet diamond + bright core
    const pxX = Math.round(pt.x);
    const pxY = Math.round(pt.y);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = beam.secondaryColor;
    ctx.fillRect(pxX - 3, pxY - 1, 6, 2);
    ctx.fillRect(pxX - 1, pxY - 3, 2, 6);

    ctx.fillStyle = beam.primaryColor;
    ctx.fillRect(pxX - 2, pxY - 2, 4, 4);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(pxX - 1, pxY - 1, 2, 2);
  }

  // 4. Target reception pulse ring
  const pulseRadius = 3 + ((tick % 24) / 24) * 5;
  ctx.globalAlpha = Math.max(0.15, 0.7 - ((tick % 24) / 24) * 0.55);
  ctx.strokeStyle = beam.direction === 'inbound' ? beam.secondaryColor : beam.primaryColor;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(tx, ty, pulseRadius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();
}

