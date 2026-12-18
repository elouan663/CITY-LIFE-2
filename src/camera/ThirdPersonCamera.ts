import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

const SENSITIVITY = 0.003;
const RECENTER_DELAY = 1.2; // secondes sans toucher la souris
const RADIUS = 0.3; // « épaisseur » de la caméra pour les collisions
const { damp, clamp } = THREE.MathUtils;

export class ThirdPersonCamera {
  camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 12000);
  yaw = 0;
  private pitch = 0.25;
  private targetYaw = 0;
  private targetPitch = 0.25;
  private zoom = 5.5; // distance voulue
  private distance = 5.5; // distance réelle
  private idle = RECENTER_DELAY;
  private focus = new THREE.Vector3();
  private ball = new RAPIER.Ball(RADIUS);
  private started = false;

  constructor(el: HTMLElement) {
    el.style.touchAction = 'none';
    // Clic : la souris est capturée (Échap pour la libérer).
    el.addEventListener('click', () => {
      Promise.resolve(el.requestPointerLock()).catch(() => {});
    });
    el.addEventListener('pointerdown', e => el.setPointerCapture(e.pointerId));
    el.addEventListener('pointermove', e => {
      if (document.pointerLockElement !== el && !e.buttons) return;
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return; // saut parasite
      this.targetYaw -= e.movementX * SENSITIVITY;
      this.targetPitch = clamp(this.targetPitch + e.movementY * SENSITIVITY, -0.3, 1.2);
      this.idle = 0;
    });
    el.addEventListener('wheel', e => {
      e.preventDefault();
      this.zoom = clamp(this.zoom + e.deltaY * 0.005, 2.5, 12);
    }, { passive: false });
  }

  /** À appeler à chaque image affichée. `heading` : orientation du personnage. */
  update(dt: number, feet: THREE.Vector3, heading: number, moving: boolean, physics: RAPIER.World, ignore: RAPIER.Collider) {
    // Retour progressif derrière le personnage (sauf s'il marche vers la caméra).
    this.idle += dt;
    const gap = heading + Math.PI - this.targetYaw;
    const diff = Math.atan2(Math.sin(gap), Math.cos(gap));
    if (moving && this.idle > RECENTER_DELAY && Math.abs(diff) < 2.3) {
      this.targetYaw += diff * (1 - Math.exp(-1.8 * dt));
      this.targetPitch = damp(this.targetPitch, 0.25, 1.5, dt);
    }
    this.yaw = damp(this.yaw, this.targetYaw, 18, dt);
    this.pitch = damp(this.pitch, this.targetPitch, 18, dt);

    // La hauteur est davantage lissée pour absorber les marches.
    if (!this.started) this.focus.set(feet.x, feet.y + 1.55, feet.z);
    this.started = true;
    this.focus.set(feet.x, damp(this.focus.y, feet.y + 1.55, 12, dt), feet.z);

    const flat = Math.cos(this.pitch);
    const dir = new THREE.Vector3(Math.sin(this.yaw) * flat, Math.sin(this.pitch), Math.cos(this.yaw) * flat);

    // Collision : on « lance » une sphère du personnage vers la caméra.
    const hit = physics.castShape(this.focus, { x: 0, y: 0, z: 0, w: 1 }, dir, this.ball, 0, this.zoom, true,
      undefined, undefined, ignore);
    const free = hit ? hit.time_of_impact : this.zoom;
    // Rapprochement immédiat (ne jamais traverser), éloignement en douceur.
    this.distance = free < this.distance ? free : damp(this.distance, free, 5, dt);

    this.camera.position.copy(this.focus).addScaledVector(dir, this.distance);
    this.camera.lookAt(this.focus);
  }

  resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }
}
