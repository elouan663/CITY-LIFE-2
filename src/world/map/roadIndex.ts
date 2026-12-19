// Types du réseau routier et recherche rapide du tronçon le plus proche.

export type P = [number, number];
export type Kind = 'highway' | 'national' | 'secondary' | 'mountain' | 'dirt';
export interface Segment {
  road: number; kind: Kind; w: number;
  a: [number, number, number]; b: [number, number, number];
  bridge: boolean; tunnel: boolean; portal: boolean;
  /** Normales aux extrémités (bords continus dans les virages). */
  na?: [number, number]; nb?: [number, number];
  approach?: boolean; // tranchée devant un tunnel
}
export interface Nearest {
  d: number; x: number; z: number; y: number; s: Segment;
  /** autre route, ou autre partie de la même route, presque aussi proche (voir nearestTwo) */ alt?: Nearest;
}

const key = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);

/**
 * Deux grilles : une fine (cellules de 32 m) pour les requêtes proches d'une route, qui sont de loin
 * les plus nombreuses, et une large pour les talus, qui s'étendent jusqu'à une centaine de mètres.
 * Une requête ne lit qu'une seule cellule par grille (pas de voisinage) : chaque cellule contient
 * déjà tous les tronçons situés à moins de `margin` mètres de ses limites.
 */
export class SegmentIndex {
  static readonly FINE = 32;
  static readonly FINE_MARGIN = 32;
  static readonly COARSE = 64;
  static readonly COARSE_MARGIN = 100;
  /** Largeur maximale d'une demi-chaussée : écart possible entre distance à l'axe et distance au bord. */
  private static readonly HALF_MAX = 9;
  /** nearestTwo : écart (au bord de la chaussée) en deçà duquel une seconde source compte, et distance minimale qui la distingue de la première. */
  static readonly BLEND = 28;
  private static readonly SEPARATION = 24;

  private segs: Segment[] = [];
  private geo: number[] = []; // par tronçon : x0, z0, dx, dz, 1/longueur², demi-largeur
  private fine = new Map<number, number[]>();
  private coarse = new Map<number, number[]>();
  private tunnelCells: Set<number> | null = null;

  clear() {
    this.segs = []; this.geo = []; this.fine.clear(); this.coarse.clear(); this.tunnelCells = null;
  }

  add(s: Segment) {
    const id = this.segs.length, dx = s.b[0] - s.a[0], dz = s.b[2] - s.a[2];
    this.segs.push(s);
    this.geo.push(s.a[0], s.a[2], dx, dz, 1 / (dx * dx + dz * dz || 1), s.w / 2);
    this.register(this.fine, SegmentIndex.FINE, SegmentIndex.FINE_MARGIN, s, id);
    this.register(this.coarse, SegmentIndex.COARSE, SegmentIndex.COARSE_MARGIN, s, id);
    this.tunnelCells = null;
  }

  private register(grid: Map<number, number[]>, cell: number, margin: number, s: Segment, id: number) {
    const i0 = Math.floor((Math.min(s.a[0], s.b[0]) - margin) / cell), i1 = Math.floor((Math.max(s.a[0], s.b[0]) + margin) / cell);
    const j0 = Math.floor((Math.min(s.a[2], s.b[2]) - margin) / cell), j1 = Math.floor((Math.max(s.a[2], s.b[2]) + margin) / cell);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = key(i, j), list = grid.get(k);
        if (list) list.push(id); else grid.set(k, [id]);
      }
  }

  // Résultat de la dernière recherche (évite d'allouer à chaque tronçon examiné).
  private bestId = -1; private bestM = Infinity; private bestD = 0; private bestT = 0;
  private cand = new Float64Array(3 * 160); private candN = 0; // candidats proches du meilleur : id, écart, t

  private scan(list: number[] | undefined, x: number, z: number, collect = false) {
    if (!list) return;
    const geo = this.geo;
    for (let n = 0; n < list.length; n++) {
      const id = list[n], k = id * 6;
      const dx = geo[k + 2], dz = geo[k + 3];
      let t = ((x - geo[k]) * dx + (z - geo[k + 1]) * dz) * geo[k + 4];
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - geo[k] - dx * t, ez = z - geo[k + 1] - dz * t;
      const d = Math.sqrt(ex * ex + ez * ez), m = d - geo[k + 5]; // distance au bord de la chaussée
      if (m < this.bestM) { this.bestM = m; this.bestId = id; this.bestD = d; this.bestT = t; }
      if (collect && m < this.bestM + SegmentIndex.BLEND && this.candN < 160) { const c = this.candN++ * 3; this.cand[c] = id; this.cand[c + 1] = m; this.cand[c + 2] = t; }
    }
  }

  /** Tronçon le plus proche (au bord de la chaussée) : distance, point projeté, hauteur de la chaussée. */
  nearest(x: number, z: number): Nearest | undefined {
    this.bestId = -1; this.bestM = Infinity;
    const F = SegmentIndex.FINE, C = SegmentIndex.COARSE;
    this.scan(this.fine.get(key(Math.floor(x / F), Math.floor(z / F))), x, z);
    // Un résultat à moins de (marge - demi-largeur max) est forcément le plus proche.
    if (this.bestId < 0 || this.bestD > SegmentIndex.FINE_MARGIN - SegmentIndex.HALF_MAX) {
      this.bestId = -1; this.bestM = Infinity;
      this.scan(this.coarse.get(key(Math.floor(x / C), Math.floor(z / C))), x, z);
    }
    return this.bestId < 0 ? undefined : this.result(this.bestId, this.bestT, this.bestD);
  }

  private result(id: number, t: number, d: number): Nearest {
    const s = this.segs[id], k = id * 6;
    return { d, x: this.geo[k] + this.geo[k + 2] * t, z: this.geo[k + 1] + this.geo[k + 3] * t, y: s.a[1] + (s.b[1] - s.a[1]) * t, s };
  }

  /**
   * Comme `nearest`, avec en plus `alt` : la source la plus proche parmi celles qui sont à plus de 24 m du point
   * le plus proche (autre route, ou autre lacet de la même route) et pas plus loin que 28 m au-delà.
   * Le terrassement s'en sert pour fondre deux sources l'une dans l'autre au lieu de basculer d'un coup.
   */
  nearestTwo(x: number, z: number): Nearest | undefined {
    this.bestId = -1; this.bestM = Infinity; this.candN = 0;
    const C = SegmentIndex.COARSE;
    this.scan(this.coarse.get(key(Math.floor(x / C), Math.floor(z / C))), x, z, true);
    if (this.bestId < 0) return undefined;
    const first = this.result(this.bestId, this.bestT, this.bestD), geo = this.geo, sep2 = SegmentIndex.SEPARATION ** 2;
    let id2 = -1, m2 = this.bestM + SegmentIndex.BLEND, t2 = 0;
    for (let n = 0; n < this.candN; n++) {
      const id = this.cand[n * 3], m = this.cand[n * 3 + 1];
      if (id === this.bestId || m >= m2) continue;
      const k = id * 6, t = this.cand[n * 3 + 2], ex = geo[k] + geo[k + 2] * t - first.x, ez = geo[k + 1] + geo[k + 3] * t - first.z;
      if (ex * ex + ez * ez >= sep2) { id2 = id; m2 = m; t2 = t; }
    }
    if (id2 >= 0) first.alt = this.result(id2, t2, m2 + geo[id2 * 6 + 5]);
    return first;
  }

  /** Vrai si un tunnel passe à proximité (test très rapide avant une recherche complète). */
  nearTunnel(x: number, z: number) {
    if (!this.tunnelCells) {
      const cells = this.tunnelCells = new Set<number>(), F = SegmentIndex.FINE, M = 14;
      for (const s of this.segs) {
        if (!s.tunnel) continue;
        for (let i = Math.floor((Math.min(s.a[0], s.b[0]) - M) / F); i <= Math.floor((Math.max(s.a[0], s.b[0]) + M) / F); i++)
          for (let j = Math.floor((Math.min(s.a[2], s.b[2]) - M) / F); j <= Math.floor((Math.max(s.a[2], s.b[2]) + M) / F); j++)
            cells.add(key(i, j));
      }
    }
    return this.tunnelCells.has(key(Math.floor(x / SegmentIndex.FINE), Math.floor(z / SegmentIndex.FINE)));
  }
}
