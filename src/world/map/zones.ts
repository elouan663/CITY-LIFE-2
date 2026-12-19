// Zones de l'île : centre-ville, quartiers, port, forêts, villages…
//
// Une zone = un nom, un type (qui donne une couleur par défaut), des limites et éventuellement sa propre couleur.
// Les zones déclarées ici apparaissent sur la mini-carte (contour, teinte, nom) et servent à savoir dans quelle
// zone se trouve le joueur. Pour en ajouter une : voir zoneData.ts, c'est une seule instruction.
//
//   defineZone({ id: 'port', name: 'Port de Saint-Elme', type: 'port', shape: rect(900, 80, 440, 400) });
//   defineZone({ id: 'centre', name: 'Centre-ville', type: 'downtown', color: '#d65a5a',
//                shape: polygon([[-150, -150], [150, -150], [170, 130], [-160, 150]]) });

/** Types prévus. Le type fixe le libellé et la couleur par défaut ; on peut en ajouter ici. */
export const ZONE_TYPES = {
  downtown: { label: 'Centre-ville', color: '#e0645c' },
  residential: { label: 'Quartier résidentiel', color: '#e8a838' },
  commercial: { label: 'Zone commerciale', color: '#b86adf' },
  industrial: { label: 'Zone industrielle', color: '#8a8f99' },
  port: { label: 'Port', color: '#3fa7d6' },
  desert: { label: 'Désert et collines', color: '#d8b45a' },
  mountain: { label: 'Montagnes', color: '#9a8f86' },
  forest: { label: 'Forêt', color: '#4c9a5a' },
  coast: { label: 'Plage et côte', color: '#e6d27a' },
  village: { label: 'Village', color: '#d9824b' },
} as const;
export type ZoneType = keyof typeof ZONE_TYPES;

export type Point = [x: number, z: number];
/** Limites : polygone libre, ellipse ou rectangle (avec rotation éventuelle, en radians). */
export type ZoneShape =
  | { kind: 'polygon'; points: Point[] }
  | { kind: 'ellipse'; x: number; z: number; rx: number; rz: number; rotation?: number }
  | { kind: 'rect'; x: number; z: number; width: number; depth: number; rotation?: number };

export const polygon = (points: Point[]): ZoneShape => ({ kind: 'polygon', points });
export const ellipse = (x: number, z: number, rx: number, rz: number, rotation = 0): ZoneShape => ({ kind: 'ellipse', x, z, rx, rz, rotation });
/** Rectangle centré en (x, z), `width` selon x et `depth` selon z. */
export const rect = (x: number, z: number, width: number, depth: number, rotation = 0): ZoneShape => ({ kind: 'rect', x, z, width, depth, rotation });

export interface ZoneDef {
  /** Identifiant unique et stable (sert aussi à remplacer une zone). */
  id: string;
  name: string;
  type: ZoneType;
  shape: ZoneShape;
  /** Couleur propre à la zone (sinon celle du type), au format CSS : '#d65a5a'. */
  color?: string;
  /** 'planned' : emplacement réservé, dessiné en pointillés. 'active' (par défaut) : zone construite. */
  status?: 'planned' | 'active';
  /** En cas de chevauchement, la plus haute priorité l'emporte (0 par défaut) ; à égalité, la plus petite zone. */
  priority?: number;
}
export interface Zone extends Required<Omit<ZoneDef, 'priority'>> { priority: number; /** surface en m² */ area: number; bounds: { minX: number; maxX: number; minZ: number; maxZ: number } }

const registry = new Map<string, Zone>();
const listeners = new Set<() => void>();
/** Les zones, dans l'ordre de déclaration. Ne pas modifier directement : utiliser defineZone / removeZone. */
export const zones: readonly Zone[] = [];
const refresh = () => { (zones as Zone[]).length = 0; (zones as Zone[]).push(...registry.values()); listeners.forEach(l => l()); };

/** Contour de la forme sous forme de points (l'ellipse est approchée par 48 côtés). */
export function outline(shape: ZoneShape): Point[] {
  if (shape.kind === 'polygon') return shape.points;
  const rot = shape.rotation ?? 0, c = Math.cos(rot), s = Math.sin(rot);
  const place = (u: number, v: number): Point => [shape.x + u * c - v * s, shape.z + u * s + v * c];
  if (shape.kind === 'rect') {
    const hw = shape.width / 2, hd = shape.depth / 2;
    return [place(-hw, -hd), place(hw, -hd), place(hw, hd), place(-hw, hd)];
  }
  return Array.from({ length: 48 }, (_, i) => place(shape.rx * Math.cos(i / 48 * Math.PI * 2), shape.rz * Math.sin(i / 48 * Math.PI * 2)));
}

function area(points: Point[]) {
  let a = 0;
  for (let i = 0; i < points.length; i++) { const [x1, z1] = points[i], [x2, z2] = points[(i + 1) % points.length]; a += x1 * z2 - x2 * z1; }
  return Math.abs(a) / 2;
}

function inside(points: Point[], x: number, z: number) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i], [xj, zj] = points[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}
const outlines = new WeakMap<Zone, Point[]>();

/** Déclare une zone (ou remplace celle qui a le même `id`). */
export function defineZone(def: ZoneDef): Zone {
  const points = outline(def.shape);
  if (points.length < 3) throw new Error(`Zone « ${def.id} » : il faut au moins 3 points.`);
  const xs = points.map(p => p[0]), zs = points.map(p => p[1]);
  const zone: Zone = {
    id: def.id, name: def.name, type: def.type, shape: def.shape,
    color: def.color ?? ZONE_TYPES[def.type].color, status: def.status ?? 'active', priority: def.priority ?? 0,
    area: area(points), bounds: { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) },
  };
  outlines.set(zone, points);
  registry.set(def.id, zone);
  refresh();
  return zone;
}

export function removeZone(id: string) { if (registry.delete(id)) refresh(); }
export const getZone = (id: string) => registry.get(id);
/** Appelé à chaque ajout, remplacement ou suppression de zone (la mini-carte s'en sert pour se redessiner). */
export function onZonesChange(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export const zoneOutline = (zone: Zone) => outlines.get(zone)!;

/** Zone qui contient ce point ; en cas de chevauchement : priorité la plus haute, puis la plus petite surface. */
export function zoneAt(x: number, z: number): Zone | undefined {
  let best: Zone | undefined;
  for (const zone of zones) {
    const b = zone.bounds;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ || !inside(outlines.get(zone)!, x, z)) continue;
    if (!best || zone.priority > best.priority || (zone.priority === best.priority && zone.area < best.area)) best = zone;
  }
  return best;
}
