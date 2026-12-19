// Réseau routier (jeu) : relit le réseau précalculé par roadGen.ts et fournit la recherche
// du tronçon le plus proche ainsi que le terrassement (talus) autour des chaussées.
// Pour changer le tracé, les pentes ou les ouvrages : modifier roadGen.ts puis `npm run bake`.
import data from './roads.data.json';
import { SegmentIndex, type Kind, type Nearest, type Segment } from './roadIndex';
import { setCarve } from './terrain';

export type { Kind, Segment } from './roadIndex';

/** Emplacements réservés aux futurs quartiers. */
export const ZONES = [
  { name: 'Résidentiel', x: -550, z: -80, rx: 280, rz: 200 },
  { name: 'Commerces', x: 550, z: -80, rx: 280, rz: 200 },
  { name: 'Port et industrie', x: 900, z: 80, rx: 220, rz: 200 },
  { name: 'Village', x: 700, z: -1200, rx: 180, rz: 180 },
];

export const segments: Segment[] = [];
export const ROUNDABOUTS: { x: number; z: number; y: number }[] = [];
export const JUNCTIONS: { x: number; y: number; z: number; r: number }[] = [];

/** Format de roads.data.json (voir scripts/bake-roads.mjs). */
interface RoadData {
  roads: [Kind, number][]; // par numéro de route : type, largeur
  v: number[]; // sommets : x, y, z
  s: number[]; // tronçons : 16 × route + drapeaux (1 pont, 2 tunnel, 4 portail, 8 tranchée d'accès), sommet A, sommet B
  rb: number[][]; // ronds-points : x, z, y
  j: number[][]; // carrefours : x, y, z, rayon
}

const index = new SegmentIndex();

{
  const D = data as unknown as RoadData, count = D.s.length / 3, vertices = D.v.length / 3;
  const near: number[][] = Array.from({ length: vertices }, () => []);
  for (let i = 0; i < count; i++) { near[D.s[i * 3 + 1]].push(D.s[i * 3 + 2]); near[D.s[i * 3 + 2]].push(D.s[i * 3 + 1]); }
  const point = (v: number): [number, number, number] => [D.v[v * 3], D.v[v * 3 + 1], D.v[v * 3 + 2]];
  // Direction lissée aux extrémités : la bande de chaque tronçon se raccorde au suivant.
  const normal = (v: number, a: number, b: number): [number, number] => {
    let dx = D.v[b * 3] - D.v[a * 3], dz = D.v[b * 3 + 2] - D.v[a * 3 + 2];
    if (near[v].length === 2) {
      const cx = D.v[near[v][1] * 3] - D.v[near[v][0] * 3], cz = D.v[near[v][1] * 3 + 2] - D.v[near[v][0] * 3 + 2];
      const sign = Math.sign(cx * dx + cz * dz) || 1;
      dx = cx * sign; dz = cz * sign;
    }
    const l = Math.hypot(dx, dz) || 1;
    return [-dz / l, dx / l];
  };
  for (let i = 0; i < count; i++) {
    const road = D.s[i * 3] >> 4, flags = D.s[i * 3] & 15, a = D.s[i * 3 + 1], b = D.s[i * 3 + 2];
    const [kind, w] = D.roads[road];
    const s: Segment = { road, kind, w, a: point(a), b: point(b), bridge: !!(flags & 1), tunnel: !!(flags & 2), portal: !!(flags & 4),
      na: normal(a, a, b), nb: normal(b, a, b) };
    if (flags & 8) s.approach = true;
    segments.push(s);
    index.add(s);
  }
  for (const [x, z, y] of D.rb) ROUNDABOUTS.push({ x, z, y });
  for (const [x, y, z, r] of D.j) JUNCTIONS.push({ x, y, z, r });
}

/** Segment le plus proche : distance, point projeté, hauteur de la chaussée. */
export const nearest = (x: number, z: number) => index.nearest(x, z);
/** Test très rapide : un tunnel passe-t-il à proximité ? */
export const nearTunnel = (x: number, z: number) => index.nearTunnel(x, z);

// ---- Terrassement : talus de remblai et de déblai ----
// Autour de chaque chaussée : une banquette plate, puis un talus de pente constante qui rejoint le terrain
// naturel là où il le rencontre (enveloppe de pente classique des routes). Quand le dénivelé est trop grand
// pour que le talus rejoigne le terrain en `REACH` mètres, la pente s'adapte : l'emprise reste bornée et le
// raccord est progressif, sans falaise.
// Les ouvrages (tunnels, ponts) ne modifient pas le terrain. Là où deux sources se disputent un point (fin
// d'un remblai devant un pont, deux lacets voisins à des hauteurs différentes), on les fond l'une dans l'autre
// sur quelques dizaines de mètres au lieu de basculer brutalement de l'une à l'autre.
const BENCH = 6; // largeur plate au-delà du bord de la chaussée (m)
const FILL = 0.36; // pente du remblai (1 pour 2,8)
const CUT = 0.6; // pente du déblai (1 pour 1,7)
const REACH = 64; // emprise maximale du talus au-delà de la banquette (m)
const ROUND = 1.5; // arrondi de l'arête où le talus rejoint le terrain (m)
const TUNNEL_COVER = 4; // le terrain reste naturel au-dessus d'un tunnel et jusqu'à cette distance de ses bords (m)

/** Hauteur du terrain sous l'influence d'une seule source. `h` : terrain naturel. */
function slope(r: Nearest, h: number) {
  if (r.s.tunnel || r.s.bridge) return h;
  const level = r.y - 0.15, reach = r.d - (r.s.w / 2 + BENCH);
  if (reach <= 0) return level;
  if (reach >= REACH) return h;
  // L'arrondi s'efface vers la banquette et vers la limite d'emprise : pas de marche.
  const k = ROUND * Math.min(1, reach / 10, (REACH - reach) / 10);
  if (h > level) {
    // Déblai : le talus monte depuis la route ; s'il est trop court pour atteindre le terrain, il se redresse.
    const cut = level + Math.max(CUT, (h - level) / REACH) * reach, gap = h - cut, m = gap > 0 ? cut : h, d = Math.abs(gap);
    return d < k ? m - (k - d) ** 2 / (4 * k) : m;
  }
  // Remblai : le talus descend depuis la route jusqu'au terrain.
  const fill = level - Math.max(FILL, (level - h) / REACH) * reach, gap = fill - h, m = gap > 0 ? fill : h, d = Math.abs(gap);
  return d < k ? m + (k - d) ** 2 / (4 * k) : m;
}

setCarve((x, z, h) => {
  const r = index.nearestTwo(x, z);
  if (!r) return h;
  const edge = r.d - r.s.w / 2;
  if (r.s.tunnel ? edge <= TUNNEL_COVER : !r.s.bridge && edge <= BENCH) return slope(r, h); // chaussée et banquette : exactes
  const a = slope(r, h), alt = r.alt;
  if (!alt) return a;
  const u = (alt.d - alt.s.w / 2 - edge) / SegmentIndex.BLEND;
  if (u >= 1) return a;
  const w = (1 - u) ** 2;
  return (a + w * slope(alt, h)) / (1 + w);
});
