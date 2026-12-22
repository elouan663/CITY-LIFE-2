// État du GPS : marqueur unique, itinéraire et messages. Partagé par la mini-carte et la grande carte,
// qui restent ainsi toujours synchronisées. Le calcul (roadGraph.ts) n'a lieu que quand il le faut :
// au placement du marqueur, puis quand le joueur s'est déplacé de plus de 8 m (au plus 4 fois par seconde).
import { RoadGraph, MAX_ACCESS, type Route } from './roadGraph';

export interface Waypoint { x: number; z: number }
export type NavStatus = 'idle' | 'ok' | 'arrived' | Exclude<Route['status'], 'ok'>;

const ARRIVAL = 15; // m : en deçà, le joueur est arrivé
const MOVE = 8; // m : déplacement qui déclenche un nouveau calcul
const INTERVAL = 0.25; // s : délai minimal entre deux calculs (un calcul coûte 1 à 7 ms : au plus 4 par seconde)

export function formatDistance(m: number) {
  if (m < 100) return `${Math.max(0, Math.round(m / 5) * 5)} m`;
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

export interface NavMessage { tone: 'info' | 'warn'; title: string; detail?: string }

export class Navigation {
  waypoint: Waypoint | null = null;
  route: Route | null = null;
  status: NavStatus = 'idle';
  /** Augmente à chaque changement de marqueur ou d'itinéraire : les affichages comparent ce nombre pour savoir s'ils doivent se redessiner. */
  version = 0;
  private graph: RoadGraph | null = null;
  private px = 2; private pz = 10;
  private lastX = NaN; private lastZ = NaN; private since = 0; private dirty = false;
  private listeners = new Set<() => void>();
  /** Le trajet à plat (x, z, x, z…) et l'avancement du joueur dessus, pour l'indication de direction. */
  private points: Float32Array | null = null; private cursor = 0;

  constructor() {
    // Le graphe (≈ 6 800 nœuds) est préparé au calme, après le démarrage, pour que le premier marqueur soit instantané.
    const prepare = () => { try { this.ensureGraph(); } catch { /* sera reconstruit au premier marqueur */ } };
    if (typeof requestIdleCallback === 'function') setTimeout(() => requestIdleCallback(prepare), 2500);
    else setTimeout(prepare, 2500);
  }

  private ensureGraph() { return this.graph ??= new RoadGraph(); }
  onChange(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit() { this.version++; this.listeners.forEach(l => l()); }

  /** Place le marqueur (le précédent est remplacé : un seul marqueur actif). */
  setWaypoint(x: number, z: number) {
    this.waypoint = { x, z };
    this.compute();
  }
  clear() {
    if (!this.waypoint) return;
    this.waypoint = null; this.route = null; this.status = 'idle';
    this.emit();
  }

  /** À appeler à chaque image avec la position du joueur : peu coûteux, recalcule seulement si nécessaire. */
  update(x: number, z: number, dt: number) {
    this.px = x; this.pz = z; this.since += dt;
    if (!this.waypoint) return;
    if (Math.hypot(this.waypoint.x - x, this.waypoint.z - z) < ARRIVAL) {
      if (this.status !== 'arrived') { this.route = null; this.status = 'arrived'; this.emit(); }
      return;
    }
    if (this.status === 'arrived') { this.dirty = true; }
    const moved = Math.hypot(x - this.lastX, z - this.lastZ);
    if ((this.dirty || moved > MOVE) && this.since >= INTERVAL) this.compute();
  }

  private compute() {
    const w = this.waypoint;
    if (!w) return;
    const route = this.ensureGraph().route(this.px, this.pz, w.x, w.z);
    this.lastX = this.px; this.lastZ = this.pz; this.since = 0; this.dirty = false;
    this.route = route.status === 'ok' ? route : null;
    this.points = route.status === 'ok' ? Float32Array.from(route.legs.flatMap(l => l.points)) : null;
    this.cursor = 0;
    this.failure = route.status === 'ok' ? null : route;
    this.status = route.status;
    this.emit();
  }
  /** Dernier échec de calcul (pour afficher la raison). */
  failure: Route | null = null;

  /**
   * Point du trajet situé à `dist` mètres devant le joueur (ou la destination si elle est plus proche) :
   * la mini-carte s'en sert pour la flèche « direction à suivre ». Quelques opérations seulement : appelable à chaque image.
   */
  ahead(px: number, pz: number, dist = 45): { x: number; z: number } | null {
    const p = this.points;
    if (!p || p.length < 4) return null;
    const n = p.length / 2;
    let i = Math.min(this.cursor, n - 1);
    // On avance le curseur tant que le point suivant est plus proche du joueur : il suit le joueur le long du trajet.
    while (i < n - 1 && Math.hypot(p[2 * i + 2] - px, p[2 * i + 3] - pz) <= Math.hypot(p[2 * i] - px, p[2 * i + 1] - pz)) i++;
    this.cursor = i;
    let x = px, z = pz, left = dist;
    for (let j = i + 1; j < n; j++) {
      const tx = p[2 * j], tz = p[2 * j + 1], d = Math.hypot(tx - x, tz - z);
      if (d >= left) { const k = left / (d || 1); return { x: x + (tx - x) * k, z: z + (tz - z) * k }; }
      left -= d; x = tx; z = tz;
    }
    return { x, z };
  }

  /** Distance restante par la route, en mètres (null s'il n'y a pas d'itinéraire). */
  get remaining() { return this.status === 'ok' && this.route ? this.route.length : null; }
  /** Distance à vol d'oiseau jusqu'au marqueur. */
  get straight() { return this.waypoint ? Math.hypot(this.waypoint.x - this.px, this.waypoint.z - this.pz) : null; }

  get message(): NavMessage | null {
    const r = this.route, f = this.failure;
    switch (this.status) {
      case 'idle': return null;
      case 'arrived': return { tone: 'info', title: 'Vous êtes arrivé à destination.' };
      case 'ok': {
        if (!r) return null;
        const parts: string[] = [];
        if (r.walkLength >= 5) parts.push(`${formatDistance(r.walkLength)} à pied`);
        if (r.highwayLength >= 50) parts.push(`autoroute ${formatDistance(r.highwayLength)}`);
        if (r.tunnels) parts.push(`${r.tunnels} tunnel${r.tunnels > 1 ? 's' : ''}`);
        if (r.bridges) parts.push(`${r.bridges} pont${r.bridges > 1 ? 's' : ''}`);
        return { tone: 'info', title: `Itinéraire : ${formatDistance(r.length)}`, detail: parts.join(' · ') || undefined };
      }
      case 'in-water': return { tone: 'warn', title: 'Aucun itinéraire : le marqueur est dans l’eau.', detail: 'Placez-le sur la terre ferme.' };
      case 'too-far': return { tone: 'warn', title: 'GPS indisponible : destination ou position hors du réseau routier.', detail: `${f?.detail ?? ''} Distance à vol d’oiseau : ${formatDistance(f?.direct ?? 0)}.` };
      case 'blocked': return { tone: 'warn', title: 'GPS indisponible : accès à pied non praticable.', detail: `${f?.detail ?? ''} Distance à vol d’oiseau : ${formatDistance(f?.direct ?? 0)}.` };
      case 'no-path': return { tone: 'warn', title: 'GPS indisponible : aucune route ne relie ces points.', detail: `Distance à vol d’oiseau : ${formatDistance(f?.direct ?? 0)}.` };
    }
  }
}

export { MAX_ACCESS };
