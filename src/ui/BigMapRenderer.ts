// Dessin de la grande carte (nord en haut). Comme MinimapRenderer, il ne dépend pas de la page.
// Le fond, les routes, la ville et les zones viennent de MapPainter : ce sont exactement les mêmes données
// que sur la mini-carte. S'y ajoutent la position du joueur, le nom des zones, l'échelle et la boussole.
import type { Route } from '../world/map/roadGraph';
import { DEEP_SEA, MapPainter, type Bounds, type MapMeta } from './MapPainter';
import { MARKER_COLOR, drawPin } from './gpsDraw';

export interface BigMapView {
  /** Taille de la zone de dessin en pixels CSS, et densité de pixels de l'écran. */
  width: number; height: number; dpr: number;
  /** Point du monde au centre de l'écran, et échelle en pixels CSS par mètre. */
  cx: number; cz: number; scale: number;
}
export interface BigMapState {
  player: { x: number; z: number; facing: number };
  /** Temps en secondes, pour la pulsation autour du joueur. */
  time: number;
  /** GPS : destination, trajet (s'il existe) et progression (0 → 1) de l'animation de pose de l'épingle. */
  waypoint: { x: number; z: number } | null;
  route: Route | null;
  pin: number;
}

export const worldToScreen = (v: BigMapView, x: number, z: number): [number, number] =>
  [v.width / 2 + (x - v.cx) * v.scale, v.height / 2 + (z - v.cz) * v.scale];
export const screenToWorld = (v: BigMapView, sx: number, sy: number): [number, number] =>
  [v.cx + (sx - v.width / 2) / v.scale, v.cz + (sy - v.height / 2) / v.scale];

export class BigMapRenderer {
  private painter: MapPainter;
  constructor(private ctx: CanvasRenderingContext2D, meta: MapMeta) { this.painter = new MapPainter(meta); }
  get image() { return this.painter.image; }
  set image(img: CanvasImageSource | undefined) { this.painter.image = img; }

  draw(v: BigMapView, st: BigMapState) {
    const { ctx, painter } = this, { dpr, scale: s } = v, ds = s * dpr; // ds : pixels d'écran réels par mètre
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = DEEP_SEA;
    ctx.fillRect(0, 0, v.width * dpr, v.height * dpr);

    // Monde -> écran
    ctx.setTransform(ds, 0, 0, ds, dpr * (v.width / 2 - v.cx * s), dpr * (v.height / 2 - v.cz * s));
    const bounds: Bounds = { minX: v.cx - v.width / 2 / s, maxX: v.cx + v.width / 2 / s, minZ: v.cz - v.height / 2 / s, maxZ: v.cz + v.height / 2 / s };
    painter.base(ctx);
    painter.drawZoneFills(ctx, bounds);
    if (s > 0.22) painter.buildings(ctx, ds);
    painter.drawRoads(ctx, bounds, ds, dpr);
    if (st.route) painter.drawRoute(ctx, st.route, ds, 4.5 * dpr);
    painter.drawZoneOutlines(ctx, bounds, ds);

    // Écran (pixels CSS)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!painter.image) this.text('Chargement de la carte…', v.width / 2, v.height / 2, 14, '#c9d6e4', 'center');
    this.drawZoneNames(v, bounds);
    this.drawPlayer(v, st);
    this.drawWaypoint(v, st);
    this.drawScale(v);
    this.drawCompass();
  }

  private drawZoneNames(v: BigMapView, b: Bounds) {
    const { ctx } = this, taken: [number, number, number, number][] = [];
    for (const zone of this.painter.visibleZones(b)) {
      const [x, y] = worldToScreen(v, (zone.bounds.minX + zone.bounds.maxX) / 2, (zone.bounds.minZ + zone.bounds.maxZ) / 2);
      if (x < 0 || y < 0 || x > v.width || y > v.height) continue;
      const name = (zone.status === 'planned' ? `${zone.name} (réservé)` : zone.name).toUpperCase();
      ctx.font = '800 12px system-ui, sans-serif';
      const w = ctx.measureText(name).width, r: [number, number, number, number] = [x - w / 2, y - 8, x + w / 2, y + 8];
      // Un nom n'est écrit que s'il ne recouvre pas celui d'une autre zone.
      if (taken.some(t => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1])) continue;
      taken.push(r);
      this.text(name, x, y, 12, zone.color, 'center', 800);
    }
  }

  private drawPlayer(v: BigMapView, st: BigMapState) {
    const { ctx } = this, [x, y] = worldToScreen(v, st.player.x, st.player.z);
    const pulse = (st.time % 1.6) / 1.6;
    ctx.beginPath(); ctx.arc(x, y, 10 + pulse * 16, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(74,180,255,${0.55 * (1 - pulse)})`; ctx.lineWidth = 2; ctx.stroke();
    // Flèche orientée comme le personnage (le nord est en haut : pas de rotation de carte).
    const L = 11;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(Math.PI - st.player.facing);
    ctx.beginPath();
    ctx.moveTo(0, -L); ctx.lineTo(L * 0.78, L * 0.82); ctx.lineTo(0, L * 0.38); ctx.lineTo(-L * 0.78, L * 0.82);
    ctx.closePath();
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 4;
    ctx.fillStyle = '#4ab4ff'; ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.restore();
    this.text('VOUS', x, y + 24, 10, '#cfe8ff', 'center', 800);
  }

  /** Épingle violette : elle tombe sur la destination en rebondissant, avec une onde au sol. */
  private drawWaypoint(v: BigMapView, st: BigMapState) {
    if (!st.waypoint) return;
    const { ctx } = this, [x, y] = worldToScreen(v, st.waypoint.x, st.waypoint.z), t = Math.min(1, st.pin);
    const fall = t < 0.55 ? (1 - t / 0.55) ** 2 * 60 : Math.sin((t - 0.55) / 0.45 * Math.PI) * 7; // chute puis petit rebond
    ctx.beginPath(); ctx.ellipse(x, y, 9, 4, 0, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
    if (t < 1) { // onde qui s'étend à l'arrivée au sol
      const k = Math.max(0, (t - 0.5) / 0.5);
      ctx.beginPath(); ctx.arc(x, y, 8 + k * 34, 0, Math.PI * 2);
      ctx.strokeStyle = MARKER_COLOR; ctx.globalAlpha = 0.7 * (1 - k); ctx.lineWidth = 3; ctx.stroke(); ctx.globalAlpha = 1;
    }
    drawPin(ctx, x, y - fall, 34);
  }

  private drawScale(v: BigMapView) {
    const { ctx } = this, s = v.scale, meters = [50, 100, 200, 500, 1000, 2000].find(m => m * s >= 80) ?? 2000, len = meters * s;
    const x = 18, y = v.height - 52;
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(10,14,20,0.85)'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.moveTo(x + len, y - 4); ctx.lineTo(x + len, y + 4); ctx.stroke();
    this.text(meters >= 1000 ? `${meters / 1000} km` : `${meters} m`, x + len + 8, y, 11, '#fff', 'left');
  }
  private drawCompass() {
    const { ctx } = this, x = 34, y = 78;
    ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.fillStyle = 'rgba(14,20,28,0.85)'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y - 12); ctx.lineTo(x + 4, y - 3); ctx.lineTo(x - 4, y - 3); ctx.closePath(); ctx.fillStyle = '#ff5a4d'; ctx.fill();
    this.text('N', x, y + 6, 12, '#fff', 'center', 800);
  }

  private text(s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign, weight = 700) {
    const { ctx } = this;
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = align; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(10,14,20,0.85)';
    ctx.strokeText(s, x, y); ctx.fillStyle = color; ctx.fillText(s, x, y);
  }
}
