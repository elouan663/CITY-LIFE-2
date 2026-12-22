// Calcul d'itinéraire sur le réseau routier du jeu.
//
// Le graphe est construit à partir des MÊMES tronçons que ceux qui sont dessinés et parcourus dans le jeu
// (roads.ts) plus la rue de la ville (cityLayout.ts). Rien n'est tracé en dehors des routes, sauf :
//  - le court trajet à pied entre la position (ou la destination) et la route la plus proche, vérifié
//    (pas d'eau, pas de pente impraticable) et toujours signalé comme « à pied » ;
//  - la liaison entre la rue de la ville et le début du réseau (pas d'asphalte à cet endroit dans le jeu).
// Si ces conditions ne sont pas remplies, le résultat est un statut explicite (`too-far`, `blocked`, `in-water`,
// `no-path`) et jamais un tracé inventé.
import { segments as NETWORK, type Kind, type Segment } from './roads';
import { CITY_BUILDINGS, CITY_STREET } from './cityLayout';
import { heightAt, waterAt } from './terrain';

/** Plus la route est rapide, moins elle « coûte » : l'itinéraire préfère l'autoroute à une piste. */
const FACTOR: Record<Kind, number> = { highway: 0.8, national: 0.9, secondary: 1, mountain: 1.2, dirt: 1.5 };
const MIN_FACTOR = 0.8;
const LINK_RADIUS = 9; // deux routes qui se touchent à moins de 9 m (et à la même hauteur) sont reliées
const LINK_HEIGHT = 3;
const WALK_FACTOR = 2;
/** Distance maximale à pied entre la position (ou la destination) et la route la plus proche. */
export const MAX_ACCESS = 800;
const MAX_STEP_SLOPE = 1; // pente maximale (m/m) d'un pas de 10 m pour le trajet à pied
const DIRECT_WALK = 80; // en dessous, on marche tout droit si c'est praticable

export type RouteStatus = 'ok' | 'in-water' | 'too-far' | 'blocked' | 'no-path';
export interface Leg { kind: 'road' | 'walk'; /** x, z, x, z… */ points: number[] }
export interface Route {
  status: RouteStatus;
  /** Raison précise quand le statut n'est pas `ok` (distance, côté départ ou arrivée…). */
  detail?: string;
  legs: Leg[];
  /** Longueur totale en mètres (route + pas à pied). */
  length: number;
  walkLength: number;
  highwayLength: number;
  tunnels: number;
  bridges: number;
  /** Distance à vol d'oiseau jusqu'à la destination. */
  direct: number;
}
const failure = (status: RouteStatus, detail: string, direct: number): Route =>
  ({ status, detail, legs: [], length: 0, walkLength: 0, highwayLength: 0, tunnels: 0, bridges: 0, direct });

interface Projection { seg: number; x: number; z: number; t: number; d: number }

export class RoadGraph {
  private all: Segment[] = [...NETWORK, ...CITY_STREET];
  private nx: number[] = []; private nz: number[] = [];
  private segNodes: [number, number][] = [];
  // Graphe en CSR : voisins de n = to[head[n] .. head[n + 1]]
  private head!: Int32Array; private to!: Int32Array; private cost!: Float32Array; private len!: Float32Array; private edgeSeg!: Int32Array;
  // Tableaux réutilisés par la recherche
  private g!: Float64Array; private parent!: Int32Array; private parentEdge!: Int32Array; private seen!: Int32Array; private epoch = 0;
  nodeCount = 0;

  constructor() {
    const ids = new Map<string, number>(), roads: Set<number>[] = [], ys: number[] = [];
    const node = (x: number, y: number, z: number, road: number) => {
      const key = `${x}|${z}`;
      let id = ids.get(key);
      if (id === undefined) { id = this.nx.length; ids.set(key, id); this.nx.push(x); this.nz.push(z); ys.push(y); roads.push(new Set()); }
      roads[id].add(road);
      return id;
    };
    const edges: [number, number, number, number, number][] = []; // a, b, coût, longueur, tronçon
    this.all.forEach((s, i) => {
      const a = node(s.a[0], s.a[1], s.a[2], s.road), b = node(s.b[0], s.b[1], s.b[2], s.road);
      this.segNodes.push([a, b]);
      const l = Math.hypot(s.b[0] - s.a[0], s.b[2] - s.a[2]);
      edges.push([a, b, l * FACTOR[s.kind], l, i]);
    });
    const n = this.nodeCount = this.nx.length;

    // Carrefours : les routes se croisent ou se rejoignent sans partager de sommet. On relie les sommets
    // proches de routes différentes (même règle que celle qui a servi à vérifier que le réseau est d'un seul tenant).
    const cell = (v: number) => Math.floor(v / LINK_RADIUS);
    const hash = new Map<string, number[]>();
    for (let i = 0; i < n; i++) { const k = `${cell(this.nx[i])},${cell(this.nz[i])}`; const l = hash.get(k); if (l) l.push(i); else hash.set(k, [i]); }
    for (let i = 0; i < n; i++)
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++)
        for (const j of hash.get(`${cell(this.nx[i]) + di},${cell(this.nz[i]) + dj}`) ?? []) {
          if (j <= i) continue;
          const d = Math.hypot(this.nx[i] - this.nx[j], this.nz[i] - this.nz[j]);
          if (d >= LINK_RADIUS || Math.abs(ys[i] - ys[j]) >= LINK_HEIGHT || ![...roads[i]].some(r => !roads[j].has(r))) continue;
          edges.push([i, j, d, d, -1]);
        }

    // Rue de la ville ↔ début du réseau : dans le jeu il n'y a pas d'asphalte entre les deux (≈ 40 m d'herbe).
    // On les relie à pied, et le trajet l'indique.
    const cityEnds = [-150, 150].map(z => this.find(0, z, roads, -1));
    for (const c of cityEnds) {
      if (c < 0) continue;
      let best = -1, bd = 90;
      for (let j = 0; j < n; j++) { if (roads[j].has(-1)) continue; const d = Math.hypot(this.nx[j] - this.nx[c], this.nz[j] - this.nz[c]); if (d < bd) { bd = d; best = j; } }
      if (best >= 0) edges.push([c, best, bd * WALK_FACTOR, bd, -2]);
    }

    // CSR
    const deg = new Int32Array(n + 1);
    for (const e of edges) { deg[e[0]]++; deg[e[1]]++; }
    this.head = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) this.head[i + 1] = this.head[i] + deg[i];
    const fill = this.head.slice(0, n), m = this.head[n];
    this.to = new Int32Array(m); this.cost = new Float32Array(m); this.len = new Float32Array(m); this.edgeSeg = new Int32Array(m);
    for (const [a, b, c, l, s] of edges) {
      for (const [u, v] of [[a, b], [b, a]]) { const k = fill[u]++; this.to[k] = v; this.cost[k] = c; this.len[k] = l; this.edgeSeg[k] = s; }
    }
    this.g = new Float64Array(n + 1); this.parent = new Int32Array(n + 1); this.parentEdge = new Int32Array(n + 1); this.seen = new Int32Array(n + 1);
  }

  private find(x: number, z: number, roads: Set<number>[], road: number) {
    for (let i = 0; i < this.nx.length; i++) if (this.nx[i] === x && this.nz[i] === z && roads[i].has(road)) return i;
    return -1;
  }

  /** Tronçon le plus proche (tout le réseau : ~7 000 tronçons, quelques dizaines de microsecondes). */
  private project(x: number, z: number): Projection {
    let best: Projection = { seg: -1, x: 0, z: 0, t: 0, d: Infinity };
    for (let i = 0; i < this.all.length; i++) {
      const s = this.all[i], dx = s.b[0] - s.a[0], dz = s.b[2] - s.a[2];
      let t = ((x - s.a[0]) * dx + (z - s.a[2]) * dz) / (dx * dx + dz * dz || 1);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = s.a[0] + dx * t, pz = s.a[2] + dz * t, d = Math.hypot(x - px, z - pz);
      if (d < best.d) best = { seg: i, x: px, z: pz, t, d };
    }
    return best;
  }

  /** Marche en ligne droite possible ? Pas d'immeuble, pas d'eau et pas de pente impraticable (échantillonnage tous les 10 m). */
  static walkable(x1: number, z1: number, x2: number, z2: number): { ok: boolean; reason?: string } {
    for (const b of CITY_BUILDINGS)
      if (hitsRect(x1, z1, x2, z2, b.x - b.w / 2, b.z - b.d / 2, b.x + b.w / 2, b.z + b.d / 2)) return { ok: false, reason: 'un bâtiment' }; // emprise exacte : longer un mur reste possible
    const dist = Math.hypot(x2 - x1, z2 - z1), steps = Math.max(1, Math.ceil(dist / 10));
    let prev = heightAt(x1, z1);
    for (let i = 1; i <= steps; i++) {
      const x = x1 + (x2 - x1) * i / steps, z = z1 + (z2 - z1) * i / steps, h = heightAt(x, z);
      if (h < waterAt(x, z) - 0.2) return { ok: false, reason: "de l'eau" };
      if (Math.abs(h - prev) / (dist / steps) > MAX_STEP_SLOPE) return { ok: false, reason: 'une pente trop raide' };
      prev = h;
    }
    return { ok: true };
  }

  route(fx: number, fz: number, tx: number, tz: number): Route {
    const direct = Math.hypot(tx - fx, tz - fz);
    if (heightAt(tx, tz) < waterAt(tx, tz) - 0.2) return failure('in-water', 'Le marqueur est dans l’eau.', direct);

    // Destination toute proche : à pied, si c'est praticable.
    if (direct <= DIRECT_WALK && WalkOk(fx, fz, tx, tz)) {
      return { status: 'ok', legs: [{ kind: 'walk', points: [fx, fz, tx, tz] }], length: direct, walkLength: direct, highwayLength: 0, tunnels: 0, bridges: 0, direct };
    }

    const s = this.project(fx, fz), e = this.project(tx, tz);
    for (const [p, side, label] of [[s, 'départ', 'Vous êtes'], [e, 'arrivée', 'Le marqueur est']] as const) {
      if (p.d > MAX_ACCESS) return failure('too-far', `${label} à ${Math.round(p.d)} m de la route la plus proche (limite : ${MAX_ACCESS} m).`, direct);
      const w = p.d > 12 ? (side === 'départ' ? RoadGraph.walkable(fx, fz, p.x, p.z) : RoadGraph.walkable(p.x, p.z, tx, tz)) : { ok: true };
      if (!w.ok) return failure('blocked', `Le chemin à pied jusqu'à la route (${Math.round(p.d)} m, côté ${side}) traverse ${w.reason}.`, direct);
    }

    // A* : départ = les deux extrémités du tronçon de départ ; arrivée = les deux extrémités du tronçon d'arrivée.
    const n = this.nodeCount, GOAL = n, epoch = ++this.epoch;
    const goalCost = new Map<number, number>(), sSeg = this.all[s.seg], eSeg = this.all[e.seg];
    const [sa, sb] = this.segNodes[s.seg], [ea, eb] = this.segNodes[e.seg];
    const segLen = (seg: Segment) => Math.hypot(seg.b[0] - seg.a[0], seg.b[2] - seg.a[2]);
    goalCost.set(ea, e.t * segLen(eSeg) * FACTOR[eSeg.kind]); goalCost.set(eb, (1 - e.t) * segLen(eSeg) * FACTOR[eSeg.kind]);

    const heap: [number, number][] = [];
    const push = (f: number, v: number) => { heap.push([f, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { let m = i; const l = 2 * i + 1, r = l + 1; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const h = (v: number) => Math.hypot(this.nx[v] - tx, this.nz[v] - tz) * MIN_FACTOR;
    const relax = (v: number, g: number, from: number, edge: number) => {
      if (this.seen[v] !== epoch || g < this.g[v]) { this.seen[v] = epoch; this.g[v] = g; this.parent[v] = from; this.parentEdge[v] = edge; push(g + (v === GOAL ? 0 : h(v)), v); }
    };
    relax(sa, s.t * segLen(sSeg) * FACTOR[sSeg.kind], -1, -1);
    relax(sb, (1 - s.t) * segLen(sSeg) * FACTOR[sSeg.kind], -1, -1);

    // Départ et arrivée sur le même tronçon : on peut aller tout droit.
    let sameSegment = Infinity;
    if (s.seg === e.seg) sameSegment = Math.abs(s.t - e.t) * segLen(sSeg) * FACTOR[sSeg.kind];

    let found = false;
    while (heap.length) {
      const [f, u] = pop();
      if (u !== GOAL && f - h(u) > this.g[u] + 1e-6) continue; // entrée périmée
      if (u === GOAL) { found = true; break; }
      const gu = this.g[u];
      const gc = goalCost.get(u);
      if (gc !== undefined) relax(GOAL, gu + gc, u, -3);
      for (let k = this.head[u]; k < this.head[u + 1]; k++) relax(this.to[k], gu + this.cost[k], u, k);
    }
    const graphCost = found ? this.g[GOAL] : Infinity;
    if (!found && sameSegment === Infinity) return failure('no-path', 'Aucune route ne relie ces deux points.', direct);

    // Reconstruction : parties « route » et « à pied », et liste des tronçons empruntés (pour les statistiques).
    const legs: Leg[] = [];
    if (s.d > 3) legs.push({ kind: 'walk', points: [fx, fz, s.x, s.z] });
    const used: { seg: number; len: number }[] = [];
    if (sameSegment <= graphCost) {
      legs.push({ kind: 'road', points: [s.x, s.z, e.x, e.z] });
      used.push({ seg: s.seg, len: Math.abs(s.t - e.t) * segLen(sSeg) });
    } else {
      const order: { node: number; edge: number }[] = [];
      for (let v = this.parent[GOAL], edge = this.parentEdge[GOAL]; v >= 0; edge = this.parentEdge[v], v = this.parent[v]) order.push({ node: v, edge });
      order.reverse(); // du départ à l'arrivée ; `edge` = arête qui PART de ce nœud vers le suivant (-3 pour le dernier)
      const first = order[0].node, last = order[order.length - 1].node;
      let cur: Leg = { kind: 'road', points: [s.x, s.z, this.nx[first], this.nz[first]] };
      used.push({ seg: s.seg, len: Math.hypot(this.nx[first] - s.x, this.nz[first] - s.z) });
      for (let i = 1; i < order.length; i++) {
        const node = order[i].node, edge = order[i - 1].edge, prev = order[i - 1].node, seg = this.edgeSeg[edge]; // arête prev → node
        if (seg === -2) { // liaison sans asphalte entre la rue de la ville et le réseau
          legs.push(cur, { kind: 'walk', points: [this.nx[prev], this.nz[prev], this.nx[node], this.nz[node]] });
          cur = { kind: 'road', points: [this.nx[node], this.nz[node]] };
          continue;
        }
        if (seg >= 0) used.push({ seg, len: this.len[edge] });
        cur.points.push(this.nx[node], this.nz[node]);
      }
      used.push({ seg: e.seg, len: Math.hypot(e.x - this.nx[last], e.z - this.nz[last]) });
      cur.points.push(e.x, e.z);
      legs.push(cur);
    }
    if (e.d > 3) legs.push({ kind: 'walk', points: [e.x, e.z, tx, tz] });
    let tunnels = 0, bridges = 0, highway = 0, length = 0, walkLength = 0;
    used.forEach((u, i) => {
      const q = this.all[u.seg], before = i > 0 ? this.all[used[i - 1].seg] : undefined;
      if (q.kind === 'highway') highway += u.len;
      if (q.tunnel && !before?.tunnel) tunnels++;
      if (q.bridge && !before?.bridge) bridges++;
    });
    for (const l of legs) { const len = polyLength(l.points); length += len; if (l.kind === 'walk') walkLength += len; }
    return { status: 'ok', legs, length, walkLength, highwayLength: highway, tunnels, bridges, direct };
  }
}

/** Le segment (x1,z1)-(x2,z2) traverse-t-il le rectangle ? (méthode de Liang-Barsky) */
function hitsRect(x1: number, z1: number, x2: number, z2: number, minX: number, minZ: number, maxX: number, maxZ: number) {
  let t0 = 0, t1 = 1;
  const dx = x2 - x1, dz = z2 - z1;
  for (const [p, q] of [[-dx, x1 - minX], [dx, maxX - x1], [-dz, z1 - minZ], [dz, maxZ - z1]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}
function WalkOk(x1: number, z1: number, x2: number, z2: number) { return RoadGraph.walkable(x1, z1, x2, z2).ok; }
export function polyLength(p: number[]) { let l = 0; for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); return l; }
