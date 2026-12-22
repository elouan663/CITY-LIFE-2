// Grande carte (touche M) : toute l'île, zoom à la molette, déplacement par glisser avec le clic gauche,
// et clic gauche = marqueur GPS (un seul à la fois). Le calcul du trajet est dans world/map/navigation.ts.
// Le dessin est dans BigMapRenderer.ts ; il utilise les mêmes données que la mini-carte (MapPainter.ts).
//
// Pendant que la carte est ouverte, le jeu est en pause (voir Game.ts) : le personnage ne bouge plus et sa position est conservée.
import { BigMapRenderer, screenToWorld, type BigMapView } from './BigMapRenderer';
import { mapMeta, whenMapImage } from './mapImage';
import { zoneAt } from '../world/map/zones';
import { formatDistance, type Navigation } from '../world/map/navigation';
import { MARKER_COLOR } from './gpsDraw';

const MAX_SCALE = 1; // pixels CSS par mètre : au-delà, le fond (2 m par pixel) devient trop grossier
const ZOOM_BUTTON = 1.6;
const FADE_MS = 260;

const CSS = `
#bigmap{position:fixed;inset:0;z-index:30;display:none;align-items:center;justify-content:center;background:rgba(6,10,18,0);
  -webkit-backdrop-filter:blur(0);backdrop-filter:blur(0);pointer-events:none;
  transition:background .26s ease,backdrop-filter .26s ease,-webkit-backdrop-filter .26s ease;
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eef5;user-select:none;-webkit-user-select:none}
#bigmap.bm-visible{display:flex}
#bigmap.bm-show{background:rgba(6,10,18,.72);-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px);pointer-events:auto}
#bigmap .bm-panel{position:relative;width:88vw;height:88vh;background:#194054;border:1px solid rgba(255,255,255,.18);border-radius:16px;
  overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,.6);opacity:0;transform:translateY(12px) scale(.96);
  transition:opacity .22s ease,transform .26s cubic-bezier(.2,.8,.2,1)}
#bigmap.bm-show .bm-panel{opacity:1;transform:none}
#bigmap canvas{position:absolute;inset:0;width:100%;height:100%;cursor:grab;touch-action:none}
#bigmap canvas.bm-grabbing{cursor:grabbing}
#bigmap .bm-chip{position:absolute;padding:6px 11px;border-radius:9px;background:rgba(10,16,26,.8);border:1px solid rgba(255,255,255,.14);font-size:12px;pointer-events:none}
#bigmap .bm-title{left:14px;top:14px;font-weight:800;letter-spacing:.14em;text-transform:uppercase}
#bigmap .bm-title b{color:#ffc83d}
#bigmap .bm-hint{left:14px;bottom:12px;font-size:11px;color:#c3d0de}
#bigmap .bm-cursor{right:12px;bottom:12px;font-size:11px;font-variant-numeric:tabular-nums;color:#dbe6f2;max-width:60%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#bigmap .bm-cursor:empty{display:none}
#bigmap .bm-tools{position:absolute;right:12px;top:12px;display:flex;gap:6px}
#bigmap button{font:inherit;color:#e8eef5;cursor:pointer;padding:6px 11px;border-radius:9px;background:rgba(10,16,26,.82);border:1px solid rgba(255,255,255,.16);font-size:12px;font-weight:700;transition:background .15s}
#bigmap button:hover{background:rgba(40,56,80,.92)}
#bigmap .bm-card{position:absolute;left:14px;top:56px;width:250px;padding:12px 13px;border-radius:12px;background:rgba(14,10,26,.88);border:1px solid rgba(147,51,234,.7);
  box-shadow:0 8px 26px rgba(0,0,0,.5);display:none;animation:bm-pop .28s cubic-bezier(.2,.9,.3,1.3)}
@keyframes bm-pop{from{opacity:0;transform:translateY(-6px) scale(.96)}to{opacity:1;transform:none}}
#bigmap .bm-card h3{margin:0 0 8px;font-size:11px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:#c9a7ff;display:flex;align-items:center;gap:7px}
#bigmap .bm-card h3 i{width:10px;height:10px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${MARKER_COLOR};border:1.5px solid #fff}
#bigmap .bm-row{display:flex;justify-content:space-between;gap:10px;font-size:12.5px;padding:3px 0;border-bottom:1px solid rgba(255,255,255,.07)}
#bigmap .bm-row span{color:#a99cc4}
#bigmap .bm-row b{font-weight:700;text-align:right;font-variant-numeric:tabular-nums}
#bigmap .bm-gps{margin-top:9px;padding:9px 10px;border-radius:9px;background:rgba(147,51,234,.18);border:1px solid rgba(147,51,234,.55)}
#bigmap .bm-gps.bm-warn{background:rgba(255,176,32,.12);border-color:rgba(255,176,32,.55)}
#bigmap .bm-dist{font-size:24px;font-weight:800;color:#fff;line-height:1.1}
#bigmap .bm-gps-title{font-size:12.5px;font-weight:700;margin-top:2px}
#bigmap .bm-gps-detail{font-size:11.5px;line-height:1.4;color:#d4cbe6;margin-top:3px}
#bigmap .bm-del{margin-top:10px;width:100%;border-color:rgba(255,90,77,.65);background:rgba(255,90,77,.15)}
#bigmap .bm-del:hover{background:rgba(255,90,77,.32)}
@media (max-width:760px){#bigmap .bm-hint{display:none}#bigmap .bm-card{width:210px}}
`;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export interface BigMapHooks {
  /** Appelé à l'ouverture (true) et à la fermeture (false) : le jeu se met en pause ou reprend. */
  onToggle(open: boolean): void;
}

export class BigMap {
  private root = document.createElement('div');
  private panel = document.createElement('div');
  private canvas = document.createElement('canvas');
  private cursorChip = document.createElement('div');
  // Fiche de la destination
  private card = document.createElement('div');
  private rowZone = document.createElement('b'); private rowCoords = document.createElement('b');
  private gps = document.createElement('div'); private gpsDist = document.createElement('div');
  private gpsTitle = document.createElement('div'); private gpsDetail = document.createElement('div');
  private ctx: CanvasRenderingContext2D;
  private renderer: BigMapRenderer;

  private opened = false;
  private visible = false; // vrai aussi pendant l'animation de fermeture
  private hideTimer = 0;
  private wasLocked: HTMLElement | null = null;
  private w = 1; private h = 1; private dpr = 1;
  private cx = 0; private cz = 0; private scale = 0.1;
  private target = { scale: 0.1, cx: NaN, cz: NaN };
  private anchor: { sx: number; sy: number; wx: number; wz: number } | null = null;
  private drag: { x: number; y: number; cx: number; cz: number; moved: boolean } | null = null;
  private time = 0; private sincePulse = 0;
  private pin = 1; private seenVersion = -1;
  private dirty = true;
  private player = { x: 2, z: 10, facing: 0 };

  constructor(private nav: Navigation, private hooks: BigMapHooks) {
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    this.root.id = 'bigmap';
    this.root.setAttribute('role', 'dialog'); this.root.setAttribute('aria-label', 'Grande carte'); this.root.setAttribute('aria-hidden', 'true');
    this.panel.className = 'bm-panel';
    this.canvas.className = 'bm-canvas';

    const title = document.createElement('div'); title.className = 'bm-chip bm-title';
    const b = document.createElement('b'); b.textContent = 'City Life 2.0'; title.append('Carte · ', b);
    const hint = document.createElement('div'); hint.className = 'bm-chip bm-hint';
    hint.textContent = 'Clic : placer le marqueur GPS · Molette : zoom · Glisser : déplacer · M ou Échap : fermer';
    this.cursorChip.className = 'bm-chip bm-cursor';
    const tools = document.createElement('div'); tools.className = 'bm-tools';
    for (const [id, label, aria] of [['zoom-in', '+', 'Zoom avant'], ['zoom-out', '−', 'Zoom arrière'], ['me', 'Ma position', 'Centrer sur ma position'], ['close', '✕', 'Fermer la carte']]) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = label; btn.setAttribute('aria-label', aria); btn.dataset.act = id;
      btn.addEventListener('mousedown', e => e.preventDefault()); // le bouton ne garde pas le focus : le clavier reste au jeu
      tools.appendChild(btn);
    }
    this.buildCard();
    this.panel.append(this.canvas, title, tools, hint, this.cursorChip, this.card);
    this.root.appendChild(this.panel);
    document.body.appendChild(this.root);

    this.ctx = this.canvas.getContext('2d')!;
    this.renderer = new BigMapRenderer(this.ctx, mapMeta);
    whenMapImage(img => { this.renderer.image = img; this.dirty = true; });

    tools.addEventListener('click', e => { const btn = (e.target as HTMLElement).closest('button'); if (btn) this.act(btn.dataset.act!); });
    this.canvas.addEventListener('pointerdown', e => this.onDown(e));
    this.canvas.addEventListener('pointermove', e => this.onMove(e));
    this.canvas.addEventListener('pointerup', e => this.onUp(e));
    this.canvas.addEventListener('pointercancel', () => this.endDrag());
    this.canvas.addEventListener('pointerleave', () => { if (!this.drag) this.cursorChip.textContent = ''; });
    this.canvas.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('keydown', e => this.onKey(e));
    addEventListener('resize', () => { if (this.visible) this.layout(); });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (this.visible) this.layout(); }).observe(this.panel);
  }

  get isOpen() { return this.opened; }
  toggle() { if (this.opened) this.close(); else this.open(); }

  // ---- Ouverture / fermeture ----
  open() {
    if (this.opened) return;
    this.opened = true; this.visible = true;
    clearTimeout(this.hideTimer);
    this.wasLocked = document.pointerLockElement as HTMLElement | null;
    if (this.wasLocked) document.exitPointerLock?.(); // le curseur redevient utilisable
    this.root.classList.add('bm-visible');
    this.root.setAttribute('aria-hidden', 'false');
    this.layout();
    this.resetView();
    void this.root.offsetWidth; // la transition démarre d'un état stable
    this.root.classList.add('bm-show');
    this.refreshCard();
    this.hooks.onToggle(true);
  }
  close() {
    if (!this.opened) return;
    this.opened = false; this.endDrag();
    this.root.classList.remove('bm-show');
    this.root.setAttribute('aria-hidden', 'true');
    this.hooks.onToggle(false);
    this.hideTimer = window.setTimeout(() => { if (!this.opened) { this.root.classList.remove('bm-visible'); this.visible = false; } }, FADE_MS);
    // Reprend la capture de la souris si elle était active (le navigateur peut refuser : un clic suffit alors).
    const lock = this.wasLocked; this.wasLocked = null;
    try { (lock?.requestPointerLock() as Promise<void> | undefined)?.catch?.(() => {}); } catch { /* clic pour reprendre la caméra */ }
  }

  /**
   * Touches : on lit le caractère tapé (e.key), pas la position physique (e.code, utilisée par le jeu pour ZQSD/WASD) :
   * sur un clavier AZERTY la touche imprimée « M » n'est pas à la même place que sur un clavier QWERTY.
   */
  private onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || typeof e.key !== 'string') return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'm' && !e.repeat) { this.toggle(); return; }
    if (!this.opened) return;
    if (k === 'Escape') this.close();
    else if (k === '+' || k === '=') this.act('zoom-in');
    else if (k === '-' || k === '_') this.act('zoom-out');
  }

  private act(id: string) {
    switch (id) {
      case 'close': this.close(); break;
      case 'zoom-in': case 'zoom-out': {
        const [wx, wz] = screenToWorld(this.view(), this.w / 2, this.h / 2);
        this.anchor = { sx: this.w / 2, sy: this.h / 2, wx, wz };
        this.target.scale = clamp(this.target.scale * (id === 'zoom-in' ? ZOOM_BUTTON : 1 / ZOOM_BUTTON), this.fit(), MAX_SCALE); this.target.cx = NaN;
        break;
      }
      case 'me':
        this.anchor = null;
        this.target.cx = this.player.x; this.target.cz = this.player.z; this.target.scale = clamp(Math.max(this.scale, 0.35), this.fit(), MAX_SCALE);
        break;
    }
    this.dirty = true;
  }

  // ---- Vue ----
  /** Échelle à laquelle toute l'île tient dans la fenêtre. */
  private fit() {
    const m = mapMeta;
    return Math.min(this.w / (m.w * m.mpp * 1.04), this.h / (m.h * m.mpp * 1.04));
  }
  private view(): BigMapView { return { width: this.w, height: this.h, dpr: this.dpr, cx: this.cx, cz: this.cz, scale: this.scale }; }
  private resetView() {
    const m = mapMeta;
    this.cx = m.x0 + m.w * m.mpp / 2; this.cz = m.z0 + m.h * m.mpp / 2;
    this.scale = this.fit(); this.target = { scale: this.scale, cx: NaN, cz: NaN }; this.anchor = null;
    this.dirty = true;
  }
  private layout() {
    // Zone de dessin = intérieur du cadre (clientWidth), non affectée par l'animation d'ouverture (transform).
    const r = this.panel.getBoundingClientRect();
    this.w = Math.max(1, this.panel.clientWidth || Math.round(r.width));
    this.h = Math.max(1, this.panel.clientHeight || Math.round(r.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr); this.canvas.height = Math.round(this.h * this.dpr);
    const fit = this.fit();
    if (this.scale < fit) this.scale = fit;
    if (this.target.scale < fit) this.target.scale = fit;
    this.dirty = true;
  }
  private clampCenter() {
    const m = mapMeta;
    this.cx = clamp(this.cx, m.x0 - 100, m.x0 + m.w * m.mpp + 100);
    this.cz = clamp(this.cz, m.z0 - 100, m.z0 + m.h * m.mpp + 100);
  }
  /** Coordonnées du pointeur dans le repère du canvas (pixels CSS), indépendantes de l'animation d'ouverture. */
  private pointer(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (this.w / (r.width || 1)), (e.clientY - r.top) * (this.h / (r.height || 1))];
  }

  // ---- Souris ----
  private onDown(e: PointerEvent) {
    if (e.button !== 0) return;
    const [x, y] = this.pointer(e);
    this.drag = { x, y, cx: this.cx, cz: this.cz, moved: false };
    this.target.cx = NaN; this.anchor = null; this.target.scale = this.scale;
    this.canvas.classList.add('bm-grabbing');
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignoré */ }
  }
  private onMove(e: PointerEvent) {
    const [x, y] = this.pointer(e);
    if (this.drag && !this.drag.moved && Math.hypot(x - this.drag.x, y - this.drag.y) > 4) this.drag.moved = true; // en deçà de 4 px, c'est un clic
    if (this.drag?.moved) {
      this.cx = this.drag.cx - (x - this.drag.x) / this.scale; this.cz = this.drag.cz - (y - this.drag.y) / this.scale;
      this.clampCenter(); this.dirty = true;
    }
    const [wx, wz] = screenToWorld(this.view(), x, y), zone = zoneAt(wx, wz);
    this.cursorChip.textContent = `X ${Math.round(wx)} · Z ${Math.round(wz)}${zone ? ' · ' + zone.name : ''}`;
  }
  private onUp(e: PointerEvent) {
    const d = this.drag;
    this.endDrag();
    if (!d || d.moved || e.button !== 0) return; // un glisser déplace la carte, il ne place rien
    // Clic simple : la destination est ici (le marqueur précédent est déplacé : un seul marqueur actif).
    const [x, y] = this.pointer(e), [wx, wz] = screenToWorld(this.view(), x, y);
    this.nav.setWaypoint(wx, wz);
    this.pin = 0; this.dirty = true;
  }
  private endDrag() {
    this.drag = null;
    this.canvas.classList.remove('bm-grabbing');
  }
  private onWheel(e: WheelEvent) {
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
    const [sx, sy] = this.pointer(e), [wx, wz] = screenToWorld(this.view(), sx, sy);
    this.anchor = { sx, sy, wx, wz }; // le point sous le curseur reste fixe pendant le zoom
    this.target.scale = clamp(this.target.scale * Math.exp(-delta * 0.0016), this.fit(), MAX_SCALE);
    this.target.cx = NaN;
    this.dirty = true;
  }

  // ---- Boucle : appelée à chaque image par Game ----
  update(dt: number, px: number, pz: number, facing: number) {
    this.player.x = px; this.player.z = pz; this.player.facing = facing;
    if (!this.visible) return; // carte fermée : aucun coût
    this.time += dt; this.sincePulse += dt;
    const k = 1 - Math.exp(-dt * 14);
    if (Math.abs(this.target.scale - this.scale) > 1e-6) {
      this.scale += (this.target.scale - this.scale) * k;
      if (Math.abs(this.target.scale - this.scale) < this.target.scale * 0.002) this.scale = this.target.scale;
      if (this.anchor) { this.cx = this.anchor.wx - (this.anchor.sx - this.w / 2) / this.scale; this.cz = this.anchor.wz - (this.anchor.sy - this.h / 2) / this.scale; }
      this.dirty = true;
    } else this.anchor = null;
    if (!Number.isNaN(this.target.cx)) {
      this.cx += (this.target.cx - this.cx) * k; this.cz += (this.target.cz - this.cz) * k;
      if (Math.hypot(this.target.cx - this.cx, this.target.cz - this.cz) * this.scale < 0.5) { this.cx = this.target.cx; this.cz = this.target.cz; this.target.cx = NaN; }
      this.dirty = true;
    }
    this.clampCenter();
    if (this.pin < 1) { this.pin = Math.min(1, this.pin + dt / 0.55); this.dirty = true; } // animation de pose de l'épingle
    if (this.nav.version !== this.seenVersion) { this.seenVersion = this.nav.version; this.dirty = true; this.refreshCard(); }
    // La pulsation autour du joueur anime la carte : une dizaine d'images par seconde suffisent.
    if (this.sincePulse > 0.08) { this.sincePulse = 0; this.dirty = true; }
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.draw(this.view(), { player: this.player, time: this.time, waypoint: this.nav.waypoint, route: this.nav.route, pin: this.pin });
  }

  // ---- Fiche de la destination ----
  private buildCard() {
    const head = document.createElement('h3'); head.append(document.createElement('i'), 'Destination GPS');
    const row = (label: string, value: HTMLElement) => { const r = document.createElement('div'); r.className = 'bm-row'; const l = document.createElement('span'); l.textContent = label; r.append(l, value); return r; };
    this.card.className = 'bm-card';
    this.gps.className = 'bm-gps'; this.gpsDist.className = 'bm-dist'; this.gpsTitle.className = 'bm-gps-title'; this.gpsDetail.className = 'bm-gps-detail';
    this.gps.append(this.gpsDist, this.gpsTitle, this.gpsDetail);
    const del = document.createElement('button'); del.type = 'button'; del.className = 'bm-del'; del.textContent = 'Supprimer le GPS';
    del.addEventListener('mousedown', e => e.preventDefault());
    del.addEventListener('click', () => this.nav.clear());
    this.card.append(head, row('Zone', this.rowZone), row('Position', this.rowCoords), this.gps, del);
  }
  private refreshCard() {
    const wp = this.nav.waypoint;
    this.card.style.display = wp ? 'block' : 'none';
    if (!wp) return;
    const zone = zoneAt(wp.x, wp.z);
    this.rowZone.textContent = zone ? (zone.status === 'planned' ? `${zone.name} (réservé)` : zone.name) : 'Hors zone';
    this.rowCoords.textContent = `X ${Math.round(wp.x)} · Z ${Math.round(wp.z)}`;
    const msg = this.nav.message, remaining = this.nav.remaining;
    this.gps.style.display = msg ? 'block' : 'none';
    this.gps.classList.toggle('bm-warn', msg?.tone === 'warn');
    this.gpsDist.textContent = remaining !== null ? formatDistance(remaining) : '';
    this.gpsDist.style.display = remaining !== null ? 'block' : 'none';
    this.gpsTitle.textContent = msg?.title ?? '';
    this.gpsDetail.textContent = msg?.detail ?? '';
    this.gpsDetail.style.display = msg?.detail ? 'block' : 'none';
  }
}
