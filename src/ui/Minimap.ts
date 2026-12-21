// Mini-carte en bas à gauche, inspirée de GTA 5 : fond = la vraie carte de l'île, qui suit le joueur et tourne
// avec la caméra. Le dessin est dans MinimapRenderer.ts, les zones dans world/map/zones.ts et zoneData.ts.
//
// Touche N : afficher / masquer les zones sur la mini-carte (la touche M ouvre la grande carte, voir BigMap.ts).
import { MinimapRenderer } from './MinimapRenderer';
import { mapMeta, whenMapImage } from './mapImage';
import '../world/map/zoneData'; // déclare les zones
import { onZonesChange, zoneAt } from '../world/map/zones';

const RANGE = 170; // demi-largeur de la zone visible, en mètres (soit ~340 m de côté)
const SHOW_COORDINATES = true; // X / Z du joueur sous la carte : pratique pour placer les zones

const CSS = `
#minimap{position:fixed;left:16px;z-index:5;padding:6px;border-radius:15px;background:rgba(10,14,22,.46);
  -webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);border:1px solid rgba(255,255,255,.14);
  box-shadow:0 4px 18px rgba(0,0,0,.35);pointer-events:none;user-select:none;font-family:system-ui,sans-serif;color:#e8eef5}
#minimap .mm-map{position:relative;border-radius:10px;overflow:hidden;box-shadow:0 0 0 1.5px rgba(255,255,255,.55)}
#minimap canvas{display:block}
#minimap .mm-vignette{position:absolute;inset:0;border-radius:10px;box-shadow:inset 0 0 22px rgba(0,0,0,.5)}
#minimap .mm-info{margin-top:6px;font-size:11px;line-height:1.3;text-shadow:0 1px 2px rgba(0,0,0,.7);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
#minimap .mm-zone{display:none;font-weight:700;letter-spacing:.02em}
#minimap .mm-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:0}
#minimap .mm-coords{opacity:.75;font-variant-numeric:tabular-nums}
`;

export class Minimap {
  private root = document.createElement('div');
  private canvas = document.createElement('canvas');
  private zoneEl = document.createElement('div');
  private dot = document.createElement('i');
  private zoneName = document.createElement('span');
  private coordsEl = document.createElement('div');
  private renderer: MinimapRenderer;
  private size = 0;
  private showZones = true;
  private dirty = true;
  private last = { x: NaN, z: NaN, yaw: NaN, facing: NaN };
  private infoTimer = 0;
  private shownZone = '';

  constructor() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    this.root.id = 'minimap';
    this.root.setAttribute('aria-hidden', 'true');
    const map = document.createElement('div');
    map.className = 'mm-map';
    const vignette = document.createElement('div');
    vignette.className = 'mm-vignette';
    map.append(this.canvas, vignette);
    this.zoneEl.className = 'mm-info mm-zone';
    this.dot.className = 'mm-dot';
    this.zoneEl.append(this.dot, this.zoneName);
    this.coordsEl.className = 'mm-info mm-coords';
    this.root.append(map, this.zoneEl);
    if (SHOW_COORDINATES) this.root.append(this.coordsEl);
    document.body.appendChild(this.root);

    this.renderer = new MinimapRenderer(this.canvas.getContext('2d')!, mapMeta);
    whenMapImage(img => { this.renderer.image = img; this.dirty = true; });

    onZonesChange(() => { this.dirty = true; this.shownZone = ''; });
    addEventListener('keydown', e => {
      // Caractère tapé (et non position physique) : valable en AZERTY comme en QWERTY.
      if (typeof e.key !== 'string' || e.key.toLowerCase() !== 'n' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      this.showZones = !this.showZones;
      this.dirty = true;
    });
    addEventListener('resize', () => this.layout());
    this.layout();
  }

  /** Taille adaptée à l'écran, et position juste au-dessus de la barre des commandes (#hud), qu'elle ne recouvre pas. */
  private layout() {
    const size = Math.round(Math.min(230, Math.max(150, Math.min(innerWidth, innerHeight) * 0.26)));
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.size = size;
    this.canvas.width = this.canvas.height = Math.round(size * dpr);
    this.canvas.style.width = this.canvas.style.height = `${size}px`;
    this.root.style.width = `${size}px`;
    const hud = document.getElementById('hud');
    this.root.style.bottom = `${(hud ? hud.offsetHeight + 16 + 10 : 16)}px`;
    this.dirty = true;
  }

  /** Force un redessin (à la fermeture de la grande carte, par exemple). */
  refresh() { this.dirty = true; }

  /**
   * À appeler à chaque image.
   * @param cameraYaw direction de la caméra (la carte tourne avec elle) ; @param facing orientation du personnage
   */
  update(x: number, z: number, cameraYaw: number, facing: number, dt = 1 / 60) {
    const l = this.last;
    // Pas de redessin tant que rien ne bouge (carte immobile = aucun coût).
    if (this.dirty || Math.abs(x - l.x) > 0.04 || Math.abs(z - l.z) > 0.04 || Math.abs(cameraYaw - l.yaw) > 0.002 || Math.abs(facing - l.facing) > 0.01) {
      this.renderer.draw({ size: this.canvas.width, x, z, yaw: cameraYaw, facing, range: RANGE, zones: this.showZones });
      l.x = x; l.z = z; l.yaw = cameraYaw; l.facing = facing;
      this.dirty = false;
    }
    // Zone courante et coordonnées : 4 fois par seconde suffisent.
    this.infoTimer += dt;
    if (this.infoTimer < 0.25) return;
    this.infoTimer = 0;
    const zone = zoneAt(x, z), id = zone ? `${zone.id}|${zone.name}|${zone.status}|${zone.color}` : '';
    if (id !== this.shownZone) {
      this.shownZone = id;
      this.zoneEl.style.display = zone ? 'block' : 'none';
      if (zone) {
        this.dot.style.background = zone.color;
        this.zoneName.textContent = zone.status === 'planned' ? `${zone.name} · réservé` : zone.name;
      }
    }
    if (SHOW_COORDINATES) this.coordsEl.textContent = `X ${Math.round(x)} · Z ${Math.round(z)}`;
  }
}
