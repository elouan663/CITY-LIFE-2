import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Input } from './Input';
import type { System } from './System';
import { createEnvironment } from '../world/environment';
import { ChunkManager } from '../world/map/ChunkManager';
import { createLandscape } from '../world/map/ground';
import { heightAt, waterAt } from '../world/map/terrain';
import { PerfMonitor } from './PerfMonitor';
import { Player } from '../entities/Player';
import { ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { BigMap } from '../ui/BigMap';
import { Minimap } from '../ui/Minimap';
import { Navigation } from '../world/map/navigation';

const STEP = 1 / 60;

export class Game {
  private renderer = new THREE.WebGLRenderer({ antialias: true });
  private scene = new THREE.Scene();
  private physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  private systems: System[] = [];
  private clock = new THREE.Clock();
  private accumulator = 0;
  private view: ThirdPersonCamera;
  private player: Player;
  private sun: THREE.DirectionalLight;
  private sky: THREE.Object3D;
  private chunks: ChunkManager;
  private perf = new PerfMonitor();
  /** GPS : marqueur et itinéraire, partagés par la mini-carte et la grande carte. */
  private nav = new Navigation();
  private minimap = new Minimap(this.nav);
  /** Grande carte (touche M) : le jeu est en pause pendant qu'elle est ouverte. */
  private bigMap = new BigMap(this.nav, { onToggle: open => this.setPaused(open) });
  private paused = false;
  private hole: THREE.Vector2;
  private dry = new THREE.Vector3(2, 0.1, 10);

  constructor() {
    const r = this.renderer;
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.setSize(innerWidth, innerHeight);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.6;
    document.body.appendChild(r.domElement);

    const { sun, sky } = createEnvironment(this.scene);
    this.sky = sky;
    this.hole = createLandscape(this.scene).hole;
    this.chunks = new ChunkManager(this.scene, this.physics);

    const input = new Input();
    this.view = new ThirdPersonCamera(r.domElement);
    this.player = new Player(this.scene, this.physics, input, this.view);
    this.sun = sun;
    this.systems.push(this.player);
    // Test rapide d'un lieu : ?x=150&z=-1950
    const url = new URLSearchParams(location.search);
    const x = Number(url.get('x') ?? 2), z = Number(url.get('z') ?? 10);
    this.player.teleport(this.dry.set(x, heightAt(x, z) + 0.1, z));
    this.chunks.update(this.dry);

    addEventListener('resize', () => {
      r.setSize(innerWidth, innerHeight);
      this.view.resize();
    });
  }

  private setPaused(paused: boolean) {
    this.paused = paused;
    if (!paused) { this.accumulator = 0; this.minimap.refresh(); } // reprise sans rattrapage du temps passé
  }

  start() {
    this.renderer.setAnimationLoop(() => {
      const dt = Math.min(this.clock.getDelta(), 0.1);
      if (this.paused) {
        // Grande carte ouverte : ni simulation, ni physique, ni déplacement (la position du joueur est conservée).
        const pos = this.player.model.position;
        this.bigMap.update(dt, pos.x, pos.z, this.player.model.rotation.y);
        this.renderer.render(this.scene, this.view.camera);
        return;
      }
      this.accumulator += dt;
      while (this.accumulator >= STEP) {
        for (const s of this.systems) s.update(STEP);
        this.physics.step();
        this.accumulator -= STEP;
      }
      this.player.interpolate(this.accumulator / STEP);
      const { model, moving, collider } = this.player;
      const p = model.position;
      // Pas encore de nage : en eau profonde, retour au dernier point au sec.
      const water = waterAt(p.x, p.z);
      if (p.y < water - 1.2) this.player.teleport(this.dry);
      else if (p.y > water && heightAt(p.x, p.z) > water) this.dry.copy(p);
      this.chunks.update(p);
      this.hole.set(Math.round(p.x / 300) * 300, Math.round(p.z / 300) * 300);
      this.sky.position.copy(p);
      this.view.update(dt, p, model.rotation.y, moving, this.physics, collider);
      this.minimap.update(p.x, p.z, this.view.yaw, model.rotation.y, dt);
      this.nav.update(p.x, p.z, dt);
      this.bigMap.update(dt, p.x, p.z, model.rotation.y);
      // Les ombres suivent le joueur : indispensable pour une grande carte.
      this.sun.position.set(p.x + 40, 60, p.z + 25);
      this.sun.target.position.copy(p);
      this.renderer.render(this.scene, this.view.camera);
      this.perf.update(dt, this.renderer, this.chunks.count);
    });
  }
}
