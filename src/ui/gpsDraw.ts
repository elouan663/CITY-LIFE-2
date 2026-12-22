// Dessin du GPS : couleurs, épingle violette du marqueur. Partagé par la mini-carte et la grande carte.
export const MARKER_COLOR = '#9333ea'; // violet vif
export const ROUTE_COLOR = '#a855f7';

/** Épingle du marqueur GPS : la pointe est en (x, y), `size` est sa hauteur en pixels. */
export function drawPin(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const r = size * 0.42, cy = y - size * 0.95;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = size * 0.35; ctx.shadowOffsetY = size * 0.1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x - r * 1.05, cy + r * 0.95, x - r, cy + r * 0.2, x - r, cy);
  ctx.arc(x, cy, r, Math.PI, 0);
  ctx.bezierCurveTo(x + r, cy + r * 0.2, x + r * 1.05, cy + r * 0.95, x, y);
  ctx.closePath();
  ctx.fillStyle = MARKER_COLOR; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = Math.max(1.5, size * 0.08); ctx.strokeStyle = '#fff'; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, cy, r * 0.38, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.restore();
}
