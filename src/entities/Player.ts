import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Input } from '../core/Input';
import type { System } from '../core/System';
import type { ThirdPersonCamera } from '../camera/ThirdPersonCamera';

export class Player implements System {
  model = new THREE.Group(); // origine aux pieds
  private legs: THREE.Object3D[] = [];
  private arms: THREE.Object3D[] = [];
  private body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private controller: RAPIER.KinematicCharacterController;
  private velocityY = 0;
  private walk = 0;
  private previous = new THREE.Vector3(2, 0.08, 10);
  private current = this.previous.clone();
  moving = false;

  constructor(scene: THREE.Scene, private physics: RAPIER.World, private input: Input, private view: ThirdPersonCamera) {
    const mat = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
    const skin = mat(0xc68e6a), shirt = mat(0x2f4b6e), jeans = mat(0x2b2f3a);
    const part = (r: number, len: number, m: THREE.Material, x: number, y: number, parent: THREE.Object3D = this.model) => {
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 12), m);
      mesh.position.set(x, y, 0);
      mesh.castShadow = true;
      parent.add(mesh);
    };
    const limb = (x: number, y: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, 0);
      this.model.add(pivot);
      return pivot;
    };
    part(0.23, 0.35, shirt, 0, 1.2);
    part(0.14, 0.06, skin, 0, 1.66);
    for (const s of [-1, 1]) {
      const leg = limb(s * 0.12, 0.88), arm = limb(s * 0.31, 1.4);
      part(0.1, 0.66, jeans, 0, -0.44, leg);
      part(0.07, 0.5, shirt, 0, -0.28, arm);
      this.legs.push(leg);
      this.arms.push(arm);
    }
    scene.add(this.model);

    this.body = physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(2, 1, 10));
    this.collider = physics.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.35), this.body);
    this.controller = physics.createCharacterController(0.02);
    this.controller.enableAutostep(0.3, 0.2, true);
    this.controller.enableSnapToGround(0.5);
    this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(48));
    this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(55));
  }

  teleport(p: THREE.Vector3) {
    this.body.setTranslation({ x: p.x, y: p.y + 0.95, z: p.z }, true);
    this.previous.copy(p);
    this.current.copy(p);
    this.model.position.copy(p);
    this.velocityY = 0;
  }

  /** Position affichée entre deux pas de physique : supprime les tremblements. */
  interpolate(alpha: number) {
    this.model.position.lerpVectors(this.previous, this.current, alpha);
  }

  update(dt: number) {
    const x = this.input.axis('KeyA', 'KeyD');
    const z = this.input.axis('KeyW', 'KeyS');
    const speed = this.input.down('ShiftLeft') || this.input.down('ShiftRight') ? 7 : 3;
    const move = new THREE.Vector3(x, 0, z).normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.view.yaw);

    const grounded = this.controller.computedGrounded();
    if (grounded) this.velocityY = this.input.down('Space') ? 4.5 : -1;
    else this.velocityY -= 9.81 * dt;

    this.controller.computeColliderMovement(this.collider, {
      x: move.x * speed * dt, y: this.velocityY * dt, z: move.z * speed * dt,
    });
    const d = this.controller.computedMovement();
    const p = this.body.translation();
    const next = { x: p.x + d.x, y: p.y + d.y, z: p.z + d.z };
    this.body.setNextKinematicTranslation(next);
    this.previous.copy(this.current);
    this.current.set(next.x, next.y - 0.92, next.z);

    const moving = (this.moving = move.lengthSq() > 0);
    if (moving) {
      const target = Math.atan2(move.x, move.z);
      const diff = Math.atan2(Math.sin(target - this.model.rotation.y), Math.cos(target - this.model.rotation.y));
      this.model.rotation.y += diff * Math.min(1, dt * 12);
      this.walk += dt * speed * 2.4;
    }
    const swing = moving ? Math.sin(this.walk) * 0.6 : 0;
    this.legs.forEach((l, i) => (l.rotation.x = i ? -swing : swing));
    this.arms.forEach((a, i) => (a.rotation.x = i ? swing : -swing));
  }
}
