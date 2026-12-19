// Générateur du réseau routier : tracés, profil en long, ponts, tunnels et raccordements.
// Ce module n'est PAS chargé par le jeu : `npm run bake` l'exécute et écrit roads.data.json,
// que roads.ts relit au démarrage (le calcul prend plusieurs secondes).
import { LAKE, coast, noise, naturalHeight, river, waterAt } from './terrain';
import { SegmentIndex, type Kind, type P, type Segment } from './roadIndex';

export const segments: Segment[] = [];
export const ROUNDABOUTS: { x: number; z: number; y: number }[] = [];
const RING = 17;
const index = new SegmentIndex();
const nearest = (x: number, z: number) => index.nearest(x, z);
const register = (s: Segment) => index.add(s);
const surface = (x: number, z: number) => { const r = river(x, z); return r.d < 45 ? r.level : waterAt(x, z); };

// ---- Recherche d'itinéraire (A*) sur le terrain ----
const STEP = 24, X0 = -2400, Z0 = -5300, NX = 201, NZ = 276, SIZE = NX * NZ;
const heights = new Float32Array(SIZE).fill(NaN), flags = new Uint8Array(SIZE); // 1 : interdit, 2 : eau
const used = new Uint8Array(SIZE); // 1 : près d'une route, 2 : sur une route
const px = (n: number) => X0 + (n % NX) * STEP, pz = (n: number) => Z0 + Math.floor(n / NX) * STEP;
const node = ([x, z]: P) => Math.round((z - Z0) / STEP) * NX + Math.round((x - X0) / STEP);
function height(n: number) {
  if (Number.isNaN(heights[n])) {
    const x = px(n), z = pz(n);
    heights[n] = naturalHeight(x, z);
    const lake = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) < 1.2;
    flags[n] = coast(x, z) < 70 || lake || (Math.abs(x) < 180 && Math.abs(z) < 180) ? 1 : heights[n] < surface(x, z) + 0.5 ? 2 : 0;
  }
  return heights[n];
}
const MOVES = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];

function route(from: number, to: number, grade: number, bend: number, shore: boolean) {
  const cost = new Float32Array(SIZE).fill(Infinity), prev = new Int32Array(SIZE).fill(-1);
  const heap: [number, number][] = [];
  const push = (p: number, n: number) => {
    let i = heap.push([p, n]) - 1;
    while (i && heap[(i - 1) >> 1][0] > p) { heap[i] = heap[(i - 1) >> 1]; i = (i - 1) >> 1; }
    heap[i] = [p, n];
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (let c = 1; c < heap.length; c = 2 * i + 1) {
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= last[0]) break;
        heap[i] = heap[c]; i = c;
      }
      heap[i] = last;
    }
    return top[1];
  };
  cost[from] = 0; push(0, from);
  const done = new Uint8Array(SIZE);
  while (heap.length) {
    const n = pop();
    if (n === to) break;
    if (done[n]) continue;
    done[n] = 1;
    for (const [dx, dz] of MOVES) {
      const m = n + dz * NX + dx;
      if (m < 0 || m >= SIZE || Math.abs((m % NX) - (n % NX)) > 2) continue;
      const d = Math.hypot(dx, dz) * STEP, slope = Math.abs(height(m) - height(n)) / d;
      if (flags[m] === 1 && m !== to) continue;
      let f = 1 + 3 * (slope / grade) ** 2 + Math.max(0, slope - grade) * 400 + noise(px(m) / 170, pz(m) / 170) * bend;
      if (flags[m] === 2) f += 25;
      if (shore && coast(px(m), pz(m)) > 260) f += 1.5;
      if (used[m] === 2) f *= 0.5; else if (used[m]) f *= 3.5; // réutiliser plutôt que longer
      const c = cost[n] + d * f;
      if (c < cost[m]) { cost[m] = c; prev[m] = n; push(c + Math.hypot(px(to) - px(m), pz(to) - pz(m)) * 0.8, m); }
    }
  }
  const path = [to];
  while (path[0] !== from && prev[path[0]] >= 0) path.unshift(prev[path[0]]);
  return path;
}

/** Point de passage : le terrain le plus bas et praticable des environs (déterministe). */
function snap([x, z]: P): P {
  let best: P = [x, z], score = Infinity;
  for (let dx = -144; dx <= 144; dx += STEP)
    for (let dz = -144; dz <= 144; dz += STEP) {
      const n = node([x + dx, z + dz]), h = height(n);
      const v = h + Math.hypot(dx, dz) * 0.1 + (flags[n] || coast(px(n), pz(n)) < 130 ? 1e4 : 0);
      if (v < score) { score = v; best = [px(n), pz(n)]; }
    }
  return best;
}
const catmull = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** Construit un tronçon neuf : courbes, profil posé sur le sol, raccords. */
function build(road: number, kind: Kind, w: number, raw: P[], grade: number) {
  let pts = raw;
  for (let k = 0; k < 3; k++)
    pts = pts.map((p, i): P => i && i < pts.length - 1 ? [(pts[i - 1][0] + 2 * p[0] + pts[i + 1][0]) / 4, (pts[i - 1][1] + 2 * p[1] + pts[i + 1][1]) / 4] : p);
  const c = pts.filter((_, i) => i % 3 === 0 && i < pts.length - 2).concat([pts[pts.length - 1]]);
  const path: P[] = [];
  for (let i = 0; i < c.length - 1; i++) {
    const [p0, p1, p2, p3] = [c[Math.max(0, i - 1)], c[i], c[i + 1], c[Math.min(c.length - 1, i + 2)]];
    const steps = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 6));
    for (let k = 0; k < steps; k++)
      path.push([catmull(p0[0], p1[0], p2[0], p3[0], k / steps), catmull(p0[1], p1[1], p2[1], p3[1], k / steps)]);
  }
  path.push(c[c.length - 1]);
  const N = path.length, ground = path.map(([x, z]) => naturalHeight(x, z));
  const step = (i: number, j: number) => limit * Math.hypot(path[i][0] - path[j][0], path[i][1] - path[j][1]);
  const soft = ground.map((_, i) => { const part = ground.slice(Math.max(0, i - 4), i + 5); return part.reduce((s, v) => s + v, 0) / part.length; });
  const fwd = [...soft], back = [...soft], floor = path.map(([x, z], i) => ground[i] < surface(x, z) + 0.5 ? surface(x, z) + 2.5 : -99);
  // Hauteur imposée tant que la chaussée chevauche une route existante, depuis chaque extrémité.
  const pins: (number | undefined)[] = path.map(([x, z]) => {
    const r = ROUNDABOUTS.find(o => Math.hypot(o.x - x, o.z - z) < RING + 12);
    return r ? r.y : Math.abs(x) < 1 && Math.abs(z) < 180 ? 0 : undefined;
  });
  for (const [from, d] of [[0, 1], [N - 1, -1]])
    for (let i = from; i >= 0 && i < N; i += d) {
      const o = nearest(...path[i]);
      if (!o || o.d > (w + o.s.w) / 2 + 3) break;
      pins[i] ??= o.y;
    }
  let limit = grade, at = -1, run = 0;
  for (let i = 0; i < N; i++) {
    if (i) run += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    if (pins[i] === undefined) continue;
    if (at >= 0 && run > 1) limit = Math.max(limit, Math.abs(pins[i]! - pins[at]!) / run * 1.05);
    at = i; run = 0;
  }
  const hi = pins.map(p => p ?? Infinity), lo = pins.map(p => p ?? -Infinity);
  for (const [a, b, d] of [[1, N, 1], [N - 2, -1, -1]])
    for (let i = a; i !== b; i += d) {
      for (const v of [fwd, back].slice(d > 0 ? 0 : 1, d > 0 ? 1 : 2)) v[i] = Math.max(v[i - d] - step(i, i - d), Math.min(v[i - d] + step(i, i - d), v[i]));
      hi[i] = Math.min(hi[i], hi[i - d] + step(i, i - d));
      lo[i] = Math.max(lo[i], lo[i - d] - step(i, i - d));
      floor[i] = Math.max(floor[i], floor[i - d] - step(i, i - d));
    }
  const y = path.map((_, i) => pins[i] ?? (lo[i] > hi[i] ? (lo[i] + hi[i]) / 2
    : Math.min(hi[i], Math.max(lo[i], (fwd[i] + back[i]) / 2, floor[i]))));
  const created: Segment[] = [];
  for (let i = 0; i < N - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1];
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, my = (y[i] + y[i + 1]) / 2, g = naturalHeight(mx, mz);
    created.push({ road, kind, w, a: [ax, y[i], az], b: [bx, y[i + 1], bz],
      bridge: g < surface(mx, mz) + 0.3 || my - g > 10, tunnel: g - my > 15, portal: false });
  }
  created.forEach((s, i) => { s.portal = s.tunnel && !(created[i - 1]?.tunnel && created[i + 1]?.tunnel); });
  for (const s of created) { segments.push(s); register(s); }
  path.forEach(([x, z]) => {
    for (let dx = -72; dx <= 72; dx += STEP)
      for (let dz = -72; dz <= 72; dz += STEP) {
        const n = node([x + dx, z + dz]), d = Math.hypot(px(n) - x, pz(n) - z);
        used[n] = Math.max(used[n], d < 18 ? 2 : d < 75 ? 1 : 0);
      }
  });
}

const loop = Array.from({ length: 14 }, (_, i): P => {
  let x = 1600 * Math.cos(i / 14 * Math.PI * 2), z = -2000 + 2450 * Math.sin(i / 14 * Math.PI * 2);
  while (coast(x, z) < 200) { x *= 0.97; z = -2000 + (z + 2000) * 0.97; }
  return [x, z];
});
const north: P = [0, -336], village: P = [696, -1152], east: P = [912, -192];
for (const p of [north, village, east]) ROUNDABOUTS.push({ x: p[0], z: p[1], y: naturalHeight(...p) });
const hub: P = [0, -1500], top: P = [0, -3900], west: P = [-900, -1900], fixed = [north, village, east];

// [type, largeur, pente visée, sinuosité, points de passage]
const NETWORK: [Kind, number, number, number, P[]][] = [
  ['highway', 18, 0.06, 0.3, [hub, [850, -1750], [1100, -2650], [800, -3500], top, [-800, -3550], [-1100, -2700], west, hub]],
  ['national', 10, 0.08, 0.8, [...loop, loop[0]]],
  ['national', 10, 0.08, 0.7, [[0, -192], north, [-72, -700], [40, -1100], hub]],
  ['national', 10, 0.08, 0.5, [[0, 192], [0, 370]]],
  ['national', 10, 0.08, 0.8, [[-1450, -150], [-800, -260], north, [430, -360], east, [1420, -300]]],
  ['secondary', 8, 0.09, 1, [east, [1000, -900], [850, -1750]]],
  ['secondary', 8, 0.09, 1, [[-800, -260], [-950, -900], west]],
  ['secondary', 8, 0.09, 1.2, [[40, -1100], village, [912, -900]]],
  ['dirt', 5, 0.12, 2.5, [[-950, -900], [-500, -700], [-72, -700]]],
  ['dirt', 5, 0.12, 2.5, [[430, -360], [480, -800], village]],
  ['mountain', 7, 0.1, 0.8, [hub, [650, -2350], [350, -2850], [-150, -3000], [-350, -3450], top]],
];

NETWORK.forEach(([kind, w, grade, bend, way], road) => {
  const points = way.map(p => fixed.includes(p) || Math.abs(p[0]) < 1 && Math.abs(p[1]) < 400 ? p : snap(p));
  let full: number[] = [];
  for (let i = 1; i < points.length; i++) full = full.concat(route(node(points[i - 1]), node(points[i]), grade, bend, road === 1).slice(full.length ? 1 : 0));
  // Suppression des boucles et allers-retours de l'itinéraire.
  for (let i = 0; i < full.length; i++)
    for (let j = Math.min(full.length - 1, i + 40); j > i + 3; j--)
      if (Math.abs((full[i] % NX) - (full[j] % NX)) <= 2 && Math.abs(Math.floor(full[i] / NX) - Math.floor(full[j] / NX)) <= 2) {
        full.splice(i + 1, j - i - 1);
        break;
      }
  // On ne construit que les parties neuves : le reste emprunte la route existante.
  const fresh = (i: number) => used[full[i]] !== 2;
  const runs: [number, number][] = [];
  for (let i = 0; i < full.length; i++) {
    if (!fresh(i)) continue;
    let j = i;
    while (j + 1 < full.length && fresh(j + 1)) j++;
    runs.push([Math.max(0, i - 1), Math.min(full.length - 1, j + 1)]);
    i = j;
  }
  const paths = runs.map(([a, b]) => full.slice(a, b + 1).map((n): P => [px(n), pz(n)]));
  for (const path of paths) {
    for (const i of [0, path.length - 1]) { const o = nearest(...path[i]); if (o && o.d < 45) path[i] = [o.x, o.z]; }
    // Raccord droit entre la route et la rue de la ville.
    if (path[0][0] === 0 && Math.abs(path[0][1]) === 192) path.unshift([0, Math.sign(path[0][1]) * 150], [0, Math.sign(path[0][1]) * 171]);
    if (path.length > 1) build(road, kind, w, path, Math.max(grade + 0.03, 0.11));
  }
});

// Ronds-points : on libère le centre et on pose l'anneau.
for (let i = segments.length - 1; i >= 0; i--) {
  const s = segments[i];
  if (ROUNDABOUTS.some(r => Math.hypot((s.a[0] + s.b[0]) / 2 - r.x, (s.a[2] + s.b[2]) / 2 - r.z) < RING)) segments.splice(i, 1);
}
// Accès manquants aux ronds-points.
for (const r of ROUNDABOUTS) {
  const ends = segments.flatMap(s => [{ p: s.a, s }, { p: s.b, s }]);
  const done: [number, number][] = [];
  for (const { p, s } of ends) {
    const d = Math.hypot(p[0] - r.x, p[2] - r.z);
    if (d < RING - 3 || d > 60 || done.some(q => Math.hypot(q[0] - p[0], q[1] - p[2]) < 25)) continue;
    done.push([p[0], p[2]]);
    const n = Math.ceil((d - RING) / 6) || 1;
    const at = (i: number): [number, number, number] => {
      const k = 1 - (i / n) * (1 - RING / d);
      return [r.x + (p[0] - r.x) * k, p[1] + (r.y - p[1]) * i / n, r.z + (p[2] - r.z) * k];
    };
    for (let i = 0; i < n; i++) segments.push({ ...s, a: i ? at(i) : p, b: at(i + 1), bridge: false, tunnel: false, portal: false });
  }
}
index.clear();
for (const r of ROUNDABOUTS)
  for (let i = 0; i < 24; i++) {
    const p = (k: number): [number, number, number] => [r.x + Math.cos(-k / 24 * Math.PI * 2) * RING, r.y, r.z + Math.sin(-k / 24 * Math.PI * 2) * RING];
    segments.push({ road: 20, kind: 'secondary', w: 7, a: p(i), b: p(i + 1), bridge: false, tunnel: false, portal: false });
  }
segments.forEach(register);

/** Pente maximale par type de route (m/m). L'autoroute est plafonnée à 6 % (marge d'arrondi comprise). */
const MAX_GRADE: Record<Kind, number> = { highway: 0.0595, national: 0.12, secondary: 0.12, mountain: 0.148, dirt: 0.148 };
const BIAS = 0.7; // équilibre entre remblais (ponts) et tranchées (tunnels)
// Hauteurs : la pente maximale et l'égalité aux raccords sont des contraintes strictes.
export const JUNCTIONS: { x: number; y: number; z: number; r: number }[] = [];
{
  interface V { x: number; z: number; y: number; w: number; roads: Set<number>; fixed?: number; goal: number; floor: number; max: number; edges: [V, number][]; near: V[] }
  const all = new Map<string, V>();
  const vertex = (p: [number, number, number], s: Segment) => {
    const key = `${Math.round(p[0] * 2)},${Math.round(p[2] * 2)}`;
    let v = all.get(key);
    if (!v) {
      const ring = ROUNDABOUTS.find(r => Math.hypot(r.x - p[0], r.z - p[2]) < RING + 8);
      const ground = naturalHeight(p[0], p[2]), water = surface(p[0], p[2]), wet = ground < water + 0.5;
      v = { x: p[0], z: p[2], y: 0, w: s.w, roads: new Set(), goal: wet ? water + 2.5 : ground, floor: wet ? water + 2 : -1e9, max: 1, edges: [], near: [],
        fixed: ring ? ring.y : Math.abs(p[0]) < 1 && Math.abs(p[2]) < 185 ? 0 : undefined };
      all.set(key, v);
    }
    v.w = Math.max(v.w, s.w);
    v.roads.add(s.road);
    return v;
  };
  const edges = segments.map(s => [vertex(s.a, s), vertex(s.b, s)] as const);
  const link = (a: V, b: V, cost: number) => { a.edges.push([b, cost]); b.edges.push([a, cost]); };
  edges.forEach(([a, b], i) => {
    const max = MAX_GRADE[segments[i].kind];
    a.max = Math.min(a.max, max); b.max = Math.min(b.max, max);
    a.near.push(b); b.near.push(a);
    link(a, b, max * Math.hypot(a.x - b.x, a.z - b.z));
  });
  // Chaussées qui se chevauchent : presque la même hauteur.
  const cells = new Map<string, V[]>();
  for (const v of all.values()) {
    let ring = [v];
    const chain = new Set(ring);
    for (let hop = 0; hop < 6; hop++) ring = ring.flatMap(o => o.near).filter(o => !chain.has(o) && !!chain.add(o));
    const cx = Math.floor(v.x / 26), cz = Math.floor(v.z / 26);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const o of cells.get(`${cx + i},${cz + j}`) ?? []) {
          const d = Math.hypot(o.x - v.x, o.z - v.z);
          if (d < (o.w + v.w) / 2 + 7 && (!chain.has(o) || ![...v.roads].some(r => o.roads.has(r)))) link(v, o, 0.01 + 0.008 * d);
        }
    const key = `${cx},${cz}`;
    cells.get(key)?.push(v) ?? cells.set(key, [v]);
  }
  /** Plus courts chemins : la plus haute surface sous `start` qui respecte toutes les contraintes. */
  const spread = (start: (v: V) => number) => {
    const best = new Map<V, number>(), heap: [number, V][] = [];
    const push = (d: number, v: V) => {
      best.set(v, d);
      let i = heap.push([d, v]) - 1;
      while (i && heap[(i - 1) >> 1][0] > d) { heap[i] = heap[(i - 1) >> 1]; i = (i - 1) >> 1; }
      heap[i] = [d, v];
    };
    for (const v of all.values()) push(start(v), v);
    while (heap.length) {
      const [d, v] = heap[0], last = heap.pop()!;
      if (heap.length) {
        let i = 0;
        for (let c = 1; c < heap.length; c = 2 * i + 1) {
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= last[0]) break;
          heap[i] = heap[c]; i = c;
        }
        heap[i] = last;
      }
      if (d > best.get(v)!) continue;
      for (const [o, cost] of v.edges) if (d + cost < best.get(o)!) push(d + cost, o);
    }
    return best;
  };
  // Les points fixes (ville, ronds-points) bornent les hauteurs souhaitées.
  const top = spread(v => v.fixed ?? 1e6), bottom = spread(v => -(v.fixed ?? -1e6));
  for (const v of all.values()) v.goal = v.fixed ?? Math.max(-bottom.get(v)!, Math.min(top.get(v)!, v.goal));
  const hi = spread(v => v.goal), lo = spread(v => -v.goal), wet = spread(v => -v.floor);
  // Un peu plus près de l'enveloppe haute en cas de conflit : moins de tranchées profondes.
  for (const v of all.values()) v.y = v.fixed ?? Math.max(-wet.get(v)!, hi.get(v)! * BIAS - lo.get(v)! * (1 - BIAS));
  // Ouvrages d'art : au-delà de ces écarts avec le terrain naturel, une tranchée ou un remblai
  // demanderait un talus démesuré ; on passe en tunnel ou en viaduc.
  const BRIDGE_HEIGHT = 20, TUNNEL_DEPTH = 32, COVER = 10;
  const depth: number[] = [];
  segments.forEach((s, i) => {
    const [a, b] = edges[i];
    s.a = [a.x, a.y, a.z]; s.b = [b.x, b.y, b.z];
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, my = (a.y + b.y) / 2, g = naturalHeight(mx, mz);
    depth[i] = g - my;
    s.bridge = g < surface(mx, mz) + 0.3 || my - g > BRIDGE_HEIGHT;
    s.tunnel = depth[i] > TUNNEL_DEPTH;
    // Direction lissée aux extrémités : la bande de chaque tronçon se raccorde au suivant.
    const normal = (v: V): [number, number] => {
      let dx = b.x - a.x, dz = b.z - a.z;
      if (v.near.length === 2) {
        const cx = v.near[1].x - v.near[0].x, cz = v.near[1].z - v.near[0].z;
        const sign = Math.sign(cx * dx + cz * dz) || 1;
        dx = cx * sign; dz = cz * sign;
      }
      const l = Math.hypot(dx, dz) || 1;
      return [-dz / l, dx / l];
    };
    s.na = normal(a); s.nb = normal(b);
  });
  // Deux tronçons se suivent vraiment s'ils sont de la même route et se touchent (l'ordre du tableau ne suffit pas).
  const follows = (p?: Segment, q?: Segment) => !!p && !!q && p.road === q.road
    && Math.abs(p.b[0] - q.a[0]) < 0.01 && Math.abs(p.b[2] - q.a[2]) < 0.01;
  // Routes superposées : quand l'une est en tunnel ou sur un pont, celles qui la recouvrent à la même hauteur
  // le sont aussi (sinon elles seraient sous la roche ou en l'air, faute de terrain pour les porter).
  for (let pass = 0; pass < 3; pass++) {
    const cells = new Map<number, Segment[]>(), cell = (v: number) => Math.floor(v / 24);
    const at = (x: number, z: number) => (cell(x) + 4096) * 8192 + cell(z) + 4096;
    for (const o of segments) if (o.tunnel || o.bridge) {
      const k = at((o.a[0] + o.b[0]) / 2, (o.a[2] + o.b[2]) / 2), list = cells.get(k);
      if (list) list.push(o); else cells.set(k, [o]);
    }
    let changed = 0;
    for (const s of segments) {
      if (s.tunnel || s.bridge) continue;
      const mx = (s.a[0] + s.b[0]) / 2, mz = (s.a[2] + s.b[2]) / 2, my = (s.a[1] + s.b[1]) / 2;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
        for (const o of cells.get(at(mx + i * 24, mz + j * 24)) ?? []) {
          if (o.road === s.road || s.tunnel || s.bridge) continue;
          if (Math.hypot((o.a[0] + o.b[0]) / 2 - mx, (o.a[2] + o.b[2]) / 2 - mz) < (s.w + o.w) / 2 + 1
            && Math.abs((o.a[1] + o.b[1]) / 2 - my) < 2.5) { s.tunnel = o.tunnel; s.bridge = o.bridge; changed++; }
        }
    }
    if (!changed) break;
  }
  // Un franchissement profond n'est jamais remplacé par une tranchée : les tunnels courts sont conservés.
  // On les prolonge de deux tronçons de chaque côté (là où il reste de la couverture) pour que les têtes
  // soient dans le relief et non sur la crête.
  const core = segments.map(s => s.tunnel);
  segments.forEach((s, i) => {
    if (!core[i]) return;
    for (const dir of [-1, 1])
      for (let k = 1; k <= 2; k++) {
        const o = segments[i + dir * k], prev = segments[i + dir * (k - 1)];
        if (!o || !(dir > 0 ? follows(prev, o) : follows(o, prev)) || depth[i + dir * k] < COVER || o.bridge) break;
        o.tunnel = true;
      }
  });
  // Viaducs : seuls les tout petits ponts sur terrain sec, de faible hauteur, redeviennent des remblais.
  for (let i = 0; i < segments.length;) {
    let j = i;
    while (j < segments.length && segments[j].bridge && (j === i || follows(segments[j - 1], segments[j]))) j++;
    const run = segments.slice(i, j);
    if (run.length && run.length < 3 && run.every((s, k) => naturalHeight(s.a[0], s.a[2]) > surface(s.a[0], s.a[2]) + 0.5
      && (s.a[1] + s.b[1]) / 2 - (naturalHeight(s.a[0], s.a[2]) + naturalHeight(s.b[0], s.b[2])) / 2 < BRIDGE_HEIGHT + 4))
      run.forEach(s => (s.bridge = false));
    i = Math.max(j, i + 1);
  }
  segments.forEach((s, i) => {
    const prev = segments[i - 1], next = segments[i + 1];
    // Une route reprise par un autre morceau de la même route ne fait pas une entrée de tunnel.
    s.portal = s.tunnel && !(prev?.road === s.road && prev.tunnel && next?.road === s.road && next.tunnel);
    // Tranchée devant l'entrée : murs de soutènement sur les six tronçons voisins.
    if (s.portal) for (let k = -6; k <= 6; k++) { const o = segments[i + k]; if (o && !o.tunnel && o.road === s.road) o.approach = true; }
  });
  // Carrefours : embranchements et fins de tronçon posées sur une autre route.
  for (const v of all.values()) {
    if (v.fixed !== undefined || v.near.length === 2) continue;
    if (JUNCTIONS.some(j => Math.hypot(j.x - v.x, j.z - v.z) < 14)) continue;
    if (v.near.length > 2 || v.edges.length > v.near.length) JUNCTIONS.push({ x: v.x, y: v.y, z: v.z, r: v.w / 2 + 1.5 });
  }
}
