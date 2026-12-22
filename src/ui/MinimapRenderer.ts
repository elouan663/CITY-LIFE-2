// Dessin de la mini-carte. Aucune dépendance à la page : on lui donne un contexte 2D et il dessine,
// ce qui permet aussi de le tester hors navigateur.
//
// La carte est tournée pour que la direction de la caméra soit toujours vers le haut (comme dans GTA).
// Repère du jeu : x vers l'est, z vers le sud ; le nord est donc vers les z négatifs.
// Le fond, la ville, les routes et les zones sont dessinés par MapPainter, comme sur la grande carte.
import type { Route } from '../world/map/roadGraph';
import { DEEP_SEA, MapPainter, type Bounds, type MapMeta } from './MapPainter';
import { MARKER_COLOR, drawPin } from './gpsDraw';

export type { MapMeta } from './MapPainter';

export interface MinimapView {
  /** Côté du carré à dessiner, en pixels. */
  size: number;
  /** Position du joueur. */
  x: number; z: number;
  /** Direction de la caméra (ThirdPersonCamera.yaw) : la carte est tournée en conséquence. */
  yaw: number;
  /** Orientation du personnage (rotation.y du modèle) : celle de la flèche. */
  facing: number;
  /** Demi-largeur de la zone visible, en mètres. */
  range: number;
  zones: boolean;
  /** GPS (facultatif) : trajet s'il existe, et destination ; sans trajet, la direction de la destination reste indiquée. */
  gps?: { route: Route | null; waypoint: { x: number; z: number } | null };
}

export class MinimapRenderer {
  private painter: MapPainter;

  constructor(private ctx: CanvasRenderingContext2D, meta: MapMeta) { this.painter = new MapPainter(meta); }
  get image() { return this.painter.image; }
  set image(img: CanvasImageSource | undefined) { this.painter.image = img; }

  draw(v: MinimapView) {
    const { ctx, painter } = this, S = v.size, scale = S / (2 * v.range); // pixels par mètre
    const cos = Math.cos(v.yaw), sin = Math.sin(v.yaw);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = DEEP_SEA;
    ctx.fillRect(0, 0, S, S);

    // Monde -> écran : rotation de la caméra, échelle, joueur au centre.
    const a = scale * cos, b = scale * sin, c = -scale * sin, d = scale * cos;
    ctx.setTransform(a, b, c, d, S / 2 - (a * v.x + c * v.z), S / 2 - (b * v.x + d * v.z));
    const reach = v.range * Math.SQRT2 + 40, r = v.range * Math.SQRT2;
    const roads: Bounds = { minX: v.x - reach, maxX: v.x + reach, minZ: v.z - reach, maxZ: v.z + reach };
    const zoneArea: Bounds = { minX: v.x - r, maxX: v.x + r, minZ: v.z - r, maxZ: v.z + r };
    painter.base(ctx);
    if (v.zones) painter.drawZoneFills(ctx, zoneArea);
    painter.buildings(ctx, scale);
    painter.drawRoads(ctx, roads, scale);
    if (v.gps?.route) painter.drawRoute(ctx, v.gps.route, scale, Math.max(3.2, S * 0.017));
    if (v.zones) painter.drawZoneOutlines(ctx, zoneArea, scale);

    // Ce qui suit est dessiné à l'écran, sans rotation.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (v.zones) this.drawZoneNames(v, zoneArea, scale, cos, sin);
    this.drawCone(S);
    if (v.gps?.waypoint) this.drawWaypoint(S, scale, cos, sin, v);
    this.drawPlayer(S, Math.PI - v.facing + v.yaw);
    this.drawScale(S, scale);
    this.drawNorth(S, v.yaw);
  }

  private drawZoneNames(v: MinimapView, area: Bounds, scale: number, cos: number, sin: number) {
    const { ctx } = this, S = v.size;
    ctx.font = `700 ${Math.round(S * 0.048)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = S * 0.012;
    for (const zone of this.painter.visibleZones(area)) {
      const dx = (zone.bounds.minX + zone.bounds.maxX) / 2 - v.x, dz = (zone.bounds.minZ + zone.bounds.maxZ) / 2 - v.z;
      const sx = S / 2 + scale * (dx * cos - dz * sin), sy = S / 2 + scale * (dx * sin + dz * cos), m = S * 0.07;
      if (sx < m || sx > S - m || sy < m || sy > S - m) continue;
      const text = zone.name.toUpperCase();
      ctx.strokeStyle = 'rgba(10,14,20,0.85)'; ctx.strokeText(text, sx, sy);
      ctx.fillStyle = zone.color; ctx.fillText(text, sx, sy);
    }
  }

  // ---- Repères ----
  /** Cône de vision : la caméra regarde toujours vers le haut de la carte. */
  private drawCone(S: number) {
    const { ctx } = this, r = S * 0.42, half = 0.7;
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, r);
    g.addColorStop(0, 'rgba(255,255,255,0.26)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(S / 2, S / 2);
    ctx.arc(S / 2, S / 2, r, -Math.PI / 2 - half, -Math.PI / 2 + half);
    ctx.closePath(); ctx.fill();
  }
  private drawPlayer(S: number, angle: number) {
    const { ctx } = this, L = S * 0.062;
    ctx.save();
    ctx.translate(S / 2, S / 2); ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, -L); ctx.lineTo(L * 0.78, L * 0.82); ctx.lineTo(0, L * 0.38); ctx.lineTo(-L * 0.78, L * 0.82);
    ctx.closePath();
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = S * 0.02;
    ctx.fillStyle = '#4ab4ff'; ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(1.5, S * 0.012); ctx.lineJoin = 'round'; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    ctx.restore();
  }
  /** Destination : épingle violette sur la carte, ou flèche collée au bord qui indique sa direction quand elle est hors de vue. */
  private drawWaypoint(S: number, scale: number, cos: number, sin: number, v: MinimapView) {
    const { ctx } = this, wp = v.gps!.waypoint!;
    const dx = wp.x - v.x, dz = wp.z - v.z;
    const sx = S / 2 + scale * (dx * cos - dz * sin), sy = S / 2 + scale * (dx * sin + dz * cos);
    const margin = S * 0.1;
    if (sx >= margin && sx <= S - margin && sy >= margin * 1.9 && sy <= S - margin) { drawPin(ctx, sx, sy, S * 0.13); return; }
    const angle = Math.atan2(sy - S / 2, sx - S / 2), k = (S / 2 - margin * 0.85) / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
    const L = S * 0.055;
    let ax = S / 2 + Math.cos(angle) * k, ay = S / 2 + Math.sin(angle) * k;
    // Si la destination est dans la direction du nord, la flèche se glisserait sous la pastille « N » : on la décale le long du bord.
    const rN = Math.max(9, S * 0.058), inset = rN + S * 0.012, nd = [Math.sin(v.yaw), -Math.cos(v.yaw)], kN = (S / 2 - inset) / Math.max(Math.abs(nd[0]), Math.abs(nd[1]));
    const nx = S / 2 + nd[0] * kN, ny = S / 2 + nd[1] * kN;
    if (Math.hypot(ax - nx, ay - ny) < rN * 2.6) {
      const side = (ax - nx) * -Math.sin(angle) + (ay - ny) * Math.cos(angle) >= 0 ? 1 : -1;
      ax = Math.min(S - margin * 0.5, Math.max(margin * 0.5, ax - Math.sin(angle) * side * rN * 2.8));
      ay = Math.min(S - margin * 0.5, Math.max(margin * 0.5, ay + Math.cos(angle) * side * rN * 2.8));
    }
    ctx.save();
    ctx.translate(ax, ay); ctx.rotate(angle + Math.PI / 2);
    ctx.beginPath(); ctx.moveTo(0, -L); ctx.lineTo(L * 0.95, L * 0.75); ctx.lineTo(0, L * 0.35); ctx.lineTo(-L * 0.95, L * 0.75); ctx.closePath();
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = S * 0.02;
    ctx.fillStyle = MARKER_COLOR; ctx.fill();
    ctx.shadowBlur = 0; ctx.lineWidth = Math.max(1.5, S * 0.012); ctx.lineJoin = 'round'; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.restore();
  }

  private drawNorth(S: number, yaw: number) {
    const { ctx } = this, r = Math.max(9, S * 0.058), inset = r + S * 0.012;
    // Le nord tourne avec la carte ; on le place sur le bord du carré.
    const dx = Math.sin(yaw), dz = -Math.cos(yaw), k = (S / 2 - inset) / Math.max(Math.abs(dx), Math.abs(dz));
    const x = S / 2 + dx * k, y = S / 2 + dz * k;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(14,20,28,0.88)'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.stroke();
    ctx.font = `800 ${Math.round(r * 1.15)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ff5a4d'; ctx.fillText('N', x, y + r * 0.06);
  }
  /** Échelle : un trait de longueur réelle connue (50, 100, 200 ou 500 m). */
  private drawScale(S: number, scale: number) {
    const { ctx } = this, meters = [50, 100, 200, 500].find(m => m * scale >= S * 0.16) ?? 500, len = meters * scale;
    const x = S - S * 0.05 - len, y = S - S * 0.07;
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(10,14,20,0.85)'; ctx.lineWidth = Math.max(3, S * 0.02);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.stroke();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.5, S * 0.009);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.stroke();
    ctx.font = `700 ${Math.round(S * 0.042)}px system-ui, sans-serif`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.lineJoin = 'round'; ctx.lineWidth = S * 0.012; ctx.strokeStyle = 'rgba(10,14,20,0.85)';
    ctx.strokeText(`${meters} m`, x + len, y - S * 0.015); ctx.fillStyle = '#ffffff'; ctx.fillText(`${meters} m`, x + len, y - S * 0.015);
  }
}
