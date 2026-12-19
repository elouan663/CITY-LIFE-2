// Dessin de la mini-carte. Aucune dépendance à la page : on lui donne un contexte 2D et il dessine,
// ce qui permet aussi de le tester hors navigateur.
//
// La carte est tournée pour que la direction de la caméra soit toujours vers le haut (comme dans GTA).
// Repère du jeu : x vers l'est, z vers le sud ; le nord est donc vers les z négatifs.
import { segments, type Kind, type Segment } from '../world/map/roads';
import { zones, zoneOutline, type Zone } from '../world/map/zones';

/** Position de l'image du fond dans le monde (island-map.json). */
export interface MapMeta { x0: number; z0: number; mpp: number; w: number; h: number }

const DEEP_SEA = '#15394d'; // couleur du large, au-delà de l'image (même teinte que le bas de la palette)

/** Largeur réelle des routes (m), couleur de la chaussée et du liseré. Du plus modeste au plus important. */
const ROADS: Record<Kind, { width: number; fill: string; casing: string }> = {
  dirt: { width: 5, fill: '#cdbf96', casing: '#3b3427' },
  mountain: { width: 7, fill: '#e2d8b8', casing: '#3b3427' },
  secondary: { width: 8, fill: '#e6e9ec', casing: '#272d36' },
  national: { width: 10, fill: '#ffffff', casing: '#232932' },
  highway: { width: 18, fill: '#ffc83d', casing: '#4d3b0e' },
};
const KINDS = Object.keys(ROADS) as Kind[];
type Structure = 'open' | 'bridge' | 'tunnel';
const STRUCTURES: Structure[] = ['tunnel', 'open', 'bridge'];

/**
 * La ville d'origine (city.ts) : sa rue et ses 16 immeubles ne sont pas dans les données des routes.
 * Mêmes valeurs que city.ts (rue de 12 m le long de x = 0 sur ±150 m ; immeubles de 11 × 15 m de part et d'autre).
 */
const CITY_STREET: Segment[] = [-150, -90, -30, 30, 90].map(z => ({
  road: -1, kind: 'national', w: 12, a: [0, 0, z], b: [0, 0, z + 60], bridge: false, tunnel: false, portal: false,
}));
const CITY_BUILDINGS = Array.from({ length: 16 }, (_, i) => ({ x: (i % 2 ? 1 : -1) * 18, z: -70 + Math.floor(i / 2) * 20, w: 11, d: 15 }));

const CHUNK = 256; // les routes sont découpées en carrés de 256 m, dessinés seulement s'ils sont à l'écran

/** Routes prêtes à dessiner : un tracé (Path2D) par carré, type de route et type d'ouvrage, construit à la demande. */
class RoadLayer {
  private buckets = new Map<number, Segment[]>();
  private built = new Map<number, Map<string, Path2D>>();

  constructor(all: readonly Segment[]) {
    for (const s of all) {
      const key = this.key(Math.floor((s.a[0] + s.b[0]) / 2 / CHUNK), Math.floor((s.a[2] + s.b[2]) / 2 / CHUNK));
      const list = this.buckets.get(key);
      if (list) list.push(s); else this.buckets.set(key, [s]);
    }
  }
  private key(i: number, j: number) { return (i + 512) * 1024 + (j + 512); }

  paths(i: number, j: number) {
    const key = this.key(i, j);
    let paths = this.built.get(key);
    if (paths) return paths;
    paths = new Map<string, Path2D>();
    const ends = new Map<string, [number, number]>();
    for (const s of this.buckets.get(key) ?? []) {
      const style = `${s.kind}|${s.tunnel ? 'tunnel' : s.bridge ? 'bridge' : 'open'}`;
      let path = paths.get(style);
      if (!path) paths.set(style, path = new Path2D());
      const end = ends.get(style);
      // Tronçons consécutifs : un seul trait continu (indispensable pour les pointillés des tunnels).
      if (!end || end[0] !== s.a[0] || end[1] !== s.a[2]) path.moveTo(s.a[0], s.a[2]);
      path.lineTo(s.b[0], s.b[2]);
      ends.set(style, [s.b[0], s.b[2]]);
    }
    this.built.set(key, paths);
    return paths;
  }
}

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
}

export class MinimapRenderer {
  private roads = new RoadLayer([...segments, ...CITY_STREET]);
  private buildings = (() => { const p = new Path2D(); for (const b of CITY_BUILDINGS) p.rect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d); return p; })();
  private zonePaths = new Map<Zone, Path2D>();
  image: CanvasImageSource | undefined;

  constructor(private ctx: CanvasRenderingContext2D, private meta: MapMeta) {}

  draw(v: MinimapView) {
    const { ctx } = this, S = v.size, scale = S / (2 * v.range); // pixels par mètre
    const cos = Math.cos(v.yaw), sin = Math.sin(v.yaw);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = DEEP_SEA;
    ctx.fillRect(0, 0, S, S);

    // Monde -> écran : rotation de la caméra, échelle, joueur au centre.
    const a = scale * cos, b = scale * sin, c = -scale * sin, d = scale * cos;
    ctx.setTransform(a, b, c, d, S / 2 - (a * v.x + c * v.z), S / 2 - (b * v.x + d * v.z));
    if (this.image) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const m = this.meta;
      ctx.drawImage(this.image, m.x0, m.z0, m.w * m.mpp, m.h * m.mpp);
    }
    if (v.zones) this.drawZones(v, scale);
    this.drawBuildings(scale);
    this.drawRoads(v, scale);
    if (v.zones) this.drawZoneOutlines(v, scale);

    // Ce qui suit est dessiné à l'écran, sans rotation.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (v.zones) this.drawZoneNames(v, scale, cos, sin);
    this.drawCone(S);
    this.drawPlayer(S, Math.PI - v.facing + v.yaw);
    this.drawScale(S, scale);
    this.drawNorth(S, v.yaw);
  }

  private drawBuildings(scale: number) {
    const { ctx } = this;
    ctx.fillStyle = '#b4b6b8'; ctx.fill(this.buildings);
    ctx.strokeStyle = '#6a6f75'; ctx.lineWidth = 1.2 / scale; ctx.lineJoin = 'miter'; ctx.stroke(this.buildings);
  }

  // ---- Routes : liserés d'abord, puis chaussées, pour que les carrefours se fondent ----
  private drawRoads(v: MinimapView, scale: number) {
    const { ctx } = this, reach = v.range * Math.SQRT2 + 40;
    const i0 = Math.floor((v.x - reach) / CHUNK), i1 = Math.floor((v.x + reach) / CHUNK);
    const j0 = Math.floor((v.z - reach) / CHUNK), j1 = Math.floor((v.z + reach) / CHUNK);
    const visible: Map<string, Path2D>[] = [];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) visible.push(this.roads.paths(i, j));
    const px = 1 / scale; // un pixel d'écran, en mètres
    const width = (kind: Kind) => Math.max(ROADS[kind].width, 3.2 * px);
    const stroke = (kind: Kind, structure: Structure, line: number, color: string, dash?: number[]) => {
      ctx.lineWidth = line; ctx.strokeStyle = color; ctx.setLineDash(dash ?? []);
      for (const paths of visible) { const p = paths.get(`${kind}|${structure}`); if (p) ctx.stroke(p); }
    };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    // Tunnels : sous les autres routes, traits en pointillés, plus discrets.
    ctx.globalAlpha = 0.85;
    for (const kind of KINDS) stroke(kind, 'tunnel', width(kind) + 3 * px, 'rgba(14,20,28,0.55)');
    for (const kind of KINDS) stroke(kind, 'tunnel', width(kind) * 0.6, ROADS[kind].fill, [10 * px, 7 * px]);
    ctx.globalAlpha = 1;
    // Liserés : sombre pour les routes, blanc pour les ponts (ils ressortent comme un surplomb).
    for (const kind of KINDS) stroke(kind, 'open', width(kind) + 3 * px, ROADS[kind].casing);
    for (const kind of KINDS) stroke(kind, 'bridge', width(kind) + 4.5 * px, '#ffffff');
    for (const kind of KINDS) stroke(kind, 'bridge', width(kind) + 1.5 * px, ROADS[kind].casing);
    // Chaussées.
    for (const kind of KINDS) stroke(kind, 'open', width(kind), ROADS[kind].fill, kind === 'dirt' ? [9 * px, 5 * px] : undefined);
    for (const kind of KINDS) stroke(kind, 'bridge', width(kind), ROADS[kind].fill);
    ctx.setLineDash([]);
  }

  // ---- Zones ----
  private pathOf(zone: Zone) {
    let path = this.zonePaths.get(zone);
    if (!path) {
      path = new Path2D();
      zoneOutline(zone).forEach(([x, z], i) => (i ? path!.lineTo(x, z) : path!.moveTo(x, z)));
      path.closePath();
      this.zonePaths.set(zone, path);
    }
    return path;
  }
  private zoneVisible(zone: Zone, v: MinimapView) {
    const r = v.range * Math.SQRT2, b = zone.bounds;
    return b.maxX > v.x - r && b.minX < v.x + r && b.maxZ > v.z - r && b.minZ < v.z + r;
  }
  private drawZones(v: MinimapView, _scale: number) {
    const { ctx } = this;
    for (const zone of zones) {
      if (!this.zoneVisible(zone, v)) continue;
      ctx.globalAlpha = zone.status === 'planned' ? 0.12 : 0.2;
      ctx.fillStyle = zone.color;
      ctx.fill(this.pathOf(zone));
    }
    ctx.globalAlpha = 1;
  }
  private drawZoneOutlines(v: MinimapView, scale: number) {
    const { ctx } = this, px = 1 / scale;
    ctx.lineJoin = 'round';
    for (const zone of zones) {
      if (!this.zoneVisible(zone, v)) continue;
      ctx.strokeStyle = zone.color;
      ctx.lineWidth = 2 * px;
      ctx.globalAlpha = 0.9;
      ctx.setLineDash(zone.status === 'planned' ? [7 * px, 5 * px] : []);
      ctx.stroke(this.pathOf(zone));
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  private drawZoneNames(v: MinimapView, scale: number, cos: number, sin: number) {
    const { ctx } = this, S = v.size;
    ctx.font = `700 ${Math.round(S * 0.048)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = S * 0.012;
    for (const zone of zones) {
      if (!this.zoneVisible(zone, v)) continue;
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
