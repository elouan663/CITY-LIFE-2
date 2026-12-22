// Dessin du monde commun à la mini-carte et à la grande carte : fond de l'île, ville, zones, routes.
// Les deux cartes l'utilisent avec leur propre transformation (échelle, rotation) : elles montrent donc exactement
// les mêmes données. Aucune dépendance à la page : on lui donne un contexte 2D.
//
// Repère du jeu : x vers l'est, z vers le sud ; le nord est vers les z négatifs.
import { segments, type Kind, type Segment } from '../world/map/roads';
import { zones, zoneOutline, type Zone } from '../world/map/zones';
import { CITY_BUILDINGS, CITY_STREET } from '../world/map/cityLayout';
import type { Route } from '../world/map/roadGraph';
import { ROUTE_COLOR } from './gpsDraw';

/** Position de l'image du fond dans le monde (island-map.json). */
export interface MapMeta { x0: number; z0: number; mpp: number; w: number; h: number }
export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

export const DEEP_SEA = '#194054'; // couleur du large, au-delà de l'image : la plus profonde de la palette (rgb 25, 64, 84)

/** Largeur réelle des routes (m), couleur de la chaussée et du liseré, largeur minimale à l'écran. */
export const ROADS: Record<Kind, { width: number; fill: string; casing: string; minPx: number }> = {
  dirt: { width: 5, fill: '#cdbf96', casing: '#3b3427', minPx: 2 },
  mountain: { width: 7, fill: '#e2d8b8', casing: '#3b3427', minPx: 2.4 },
  secondary: { width: 8, fill: '#e6e9ec', casing: '#272d36', minPx: 2.6 },
  national: { width: 10, fill: '#ffffff', casing: '#232932', minPx: 3.2 },
  highway: { width: 18, fill: '#ffc83d', casing: '#4d3b0e', minPx: 4.2 },
};
const KINDS = Object.keys(ROADS) as Kind[];
type Structure = 'open' | 'bridge' | 'tunnel';

const CHUNK = 256; // les routes sont découpées en carrés de 256 m, dessinés seulement s'ils sont à l'écran
const MAX_CHUNKS = 36; // au-delà (vue d'ensemble), on dessine un seul tracé pour toute l'île

const styleKey = (s: Segment) => `${s.kind}|${s.tunnel ? 'tunnel' : s.bridge ? 'bridge' : 'open'}`;

/** Ajoute les tronçons à des tracés par style ; les tronçons consécutifs forment un trait continu (pointillés des tunnels). */
function addSegments(list: Iterable<Segment>, paths: Map<string, Path2D>) {
  const ends = new Map<string, [number, number]>();
  for (const s of list) {
    const style = styleKey(s);
    let path = paths.get(style);
    if (!path) paths.set(style, path = new Path2D());
    const end = ends.get(style);
    if (!end || end[0] !== s.a[0] || end[1] !== s.a[2]) path.moveTo(s.a[0], s.a[2]);
    path.lineTo(s.b[0], s.b[2]);
    ends.set(style, [s.b[0], s.b[2]]);
  }
}

/** Routes prêtes à dessiner : un tracé (Path2D) par carré, type de route et type d'ouvrage, construit à la demande. */
class RoadLayer {
  private buckets = new Map<number, Segment[]>();
  private built = new Map<number, Map<string, Path2D>>();
  private whole: Map<string, Path2D> | undefined;

  constructor(private all: readonly Segment[]) {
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
    if (!paths) { paths = new Map(); addSegments(this.buckets.get(key) ?? [], paths); this.built.set(key, paths); }
    return paths;
  }
  /** Tout le réseau en un seul jeu de tracés (vue d'ensemble de la grande carte). */
  everything() {
    if (!this.whole) { this.whole = new Map(); addSegments(this.all, this.whole); }
    return this.whole;
  }
}

export class MapPainter {
  image: CanvasImageSource | undefined;
  private roads = new RoadLayer([...segments, ...CITY_STREET]);
  private buildingsPath = (() => { const p = new Path2D(); for (const b of CITY_BUILDINGS) p.rect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d); return p; })();
  private zonePaths = new Map<Zone, Path2D>();
  private routePaths = new WeakMap<Route, { road: Path2D; walk: Path2D }>();

  constructor(readonly meta: MapMeta) {}

  /** Fond de l'île (le contexte a la transformation monde → écran). */
  base(ctx: CanvasRenderingContext2D) {
    if (!this.image) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const m = this.meta;
    ctx.drawImage(this.image, m.x0, m.z0, m.w * m.mpp, m.h * m.mpp);
  }

  /** La ville d'origine : immeubles (la rue fait partie des routes). `scale` : pixels d'écran par mètre. */
  buildings(ctx: CanvasRenderingContext2D, scale: number) {
    ctx.fillStyle = '#b4b6b8'; ctx.fill(this.buildingsPath);
    ctx.strokeStyle = '#6a6f75'; ctx.lineWidth = 1.2 / scale; ctx.lineJoin = 'miter'; ctx.stroke(this.buildingsPath);
  }

  /**
   * Routes : liserés d'abord, puis chaussées, pour que les carrefours se fondent.
   * @param scale pixels d'écran par mètre
   * @param perKindMin si fourni, la largeur minimale à l'écran dépend de l'importance de la route (x ce facteur,
   *   la densité de pixels) : l'autoroute reste plus large qu'une piste en vue d'ensemble. Sinon 3,2 px pour toutes (mini-carte).
   */
  drawRoads(ctx: CanvasRenderingContext2D, b: Bounds, scale: number, perKindMin?: number) {
    const i0 = Math.floor(b.minX / CHUNK), i1 = Math.floor(b.maxX / CHUNK), j0 = Math.floor(b.minZ / CHUNK), j1 = Math.floor(b.maxZ / CHUNK);
    const visible: Map<string, Path2D>[] = [];
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX_CHUNKS) visible.push(this.roads.everything());
    else for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) visible.push(this.roads.paths(i, j));
    const px = 1 / scale; // un pixel d'écran, en mètres
    const width = (kind: Kind) => Math.max(ROADS[kind].width, (perKindMin === undefined ? 3.2 : ROADS[kind].minPx * perKindMin) * px);
    const stroke = (kind: Kind, structure: Structure, line: number, color: string, dash?: number[]) => {
      ctx.lineWidth = line; ctx.strokeStyle = color; ctx.setLineDash(dash ?? []);
      for (const paths of visible) { const p = paths.get(`${kind}|${structure}`); if (p) ctx.stroke(p); }
    };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // Tunnels : sous les autres routes, en pointillés, plus discrets.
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
  visibleZones(b: Bounds) {
    return zones.filter(z => z.bounds.maxX > b.minX && z.bounds.minX < b.maxX && z.bounds.maxZ > b.minZ && z.bounds.minZ < b.maxZ);
  }
  drawZoneFills(ctx: CanvasRenderingContext2D, b: Bounds) {
    for (const zone of this.visibleZones(b)) {
      ctx.globalAlpha = zone.status === 'planned' ? 0.12 : 0.2;
      ctx.fillStyle = zone.color;
      ctx.fill(this.pathOf(zone));
    }
    ctx.globalAlpha = 1;
  }
  drawZoneOutlines(ctx: CanvasRenderingContext2D, b: Bounds, scale: number) {
    const px = 1 / scale;
    ctx.lineJoin = 'round';
    for (const zone of this.visibleZones(b)) {
      ctx.strokeStyle = zone.color; ctx.lineWidth = 2 * px; ctx.globalAlpha = 0.9;
      ctx.setLineDash(zone.status === 'planned' ? [7 * px, 5 * px] : []);
      ctx.stroke(this.pathOf(zone));
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }

  // ---- Trajet GPS ----
  /**
   * Trajet : trait plein violet sur les routes, pointillés pour les passages à pied.
   * @param scale pixels d'écran par mètre ; @param linePx épaisseur du trait à l'écran, en pixels
   */
  drawRoute(ctx: CanvasRenderingContext2D, route: Route, scale: number, linePx: number) {
    let paths = this.routePaths.get(route);
    if (!paths) {
      paths = { road: new Path2D(), walk: new Path2D() };
      for (const leg of route.legs) {
        const target = leg.kind === 'road' ? paths.road : paths.walk;
        target.moveTo(leg.points[0], leg.points[1]);
        for (let i = 2; i < leg.points.length; i += 2) target.lineTo(leg.points[i], leg.points[i + 1]);
      }
      this.routePaths.set(route, paths);
    }
    const px = 1 / scale;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(20,8,40,0.9)'; ctx.lineWidth = (linePx + 3) * px; ctx.stroke(paths.road);
    ctx.setLineDash([0.1 * px, linePx * 2.2 * px]); ctx.stroke(paths.walk);
    ctx.setLineDash([]);
    ctx.strokeStyle = ROUTE_COLOR; ctx.lineWidth = linePx * px; ctx.stroke(paths.road);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = linePx * 0.7 * px; ctx.setLineDash([0.1 * px, linePx * 2.2 * px]); ctx.stroke(paths.walk);
    ctx.setLineDash([]);
  }
}
