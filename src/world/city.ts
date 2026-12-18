import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { facade, grain } from './textures';

export function createCity(scene: THREE.Object3D, physics: Pick<RAPIER.World, 'createCollider'>) {
  const material = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.9, ...o });

  function box(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material | THREE.Material[], solid = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = h > 0.3;
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (solid) physics.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, y, z));
  }

  // Terrain, route, trottoirs et marquage
  box(300, 1, 300, 0, -0.5, 0, material({ map: grain('#5d7340', 60, 60) }));
  box(12, 0.04, 300, 0, 0.02, 0, material({ map: grain('#3b3d40', 3, 75) }), false);
  const paving = material({ map: grain('#a7a39b', 2, 100) });
  const paint = material({ color: 0xe8e4d8 });
  for (const s of [-1, 1]) {
    box(4, 0.16, 300, s * 8, 0.08, 0, paving);
    box(0.15, 0.01, 300, s * 5.6, 0.046, 0, paint, false);
  }
  for (let z = -147; z < 150; z += 6) box(0.15, 0.01, 3, 0, 0.046, z, paint, false);

  // Immeubles
  const walls = ['#a65f48', '#c9b69a', '#8d949a', '#d8d2c4', '#7c5a4a'];
  const roof = material({ color: 0x4a4a4c });
  const trim = material({ color: 0xb9b2a4 });
  for (let i = 0; i < 16; i++) {
    const side = i % 2 ? 1 : -1;
    const z = -70 + Math.floor(i / 2) * 20;
    const floors = 3 + ((i * 5) % 6);
    const h = floors * 3.2;
    const wall = walls[i % walls.length];
    const sideX = material({ map: facade(wall, 6, floors), roughness: 0.7 });
    const sideZ = material({ map: facade(wall, 4, floors), roughness: 0.7 });
    const x = side * 18;
    box(11, h, 15, x, h / 2, z, [sideX, sideX, roof, roof, sideZ, sideZ]);
    box(11.4, 0.4, 15.4, x, h + 0.2, z, trim, false);
    box(11.2, 0.3, 15.2, x, 3.2, z, trim, false);
  }

  // Arbres
  const bark = material({ color: 0x5a4030 });
  const leaves = [0x3f6b2a, 0x537d32, 0x35592a].map(color => material({ color, flatShading: true }));
  const trunk = new THREE.CylinderGeometry(0.14, 0.24, 3, 8);
  const foliage = new THREE.IcosahedronGeometry(1, 2);
  for (let z = -76; z <= 76; z += 10)
    for (const s of [-1, 1]) {
      const t = new THREE.Mesh(trunk, bark);
      t.position.set(s * 9.2, 1.5, z);
      t.castShadow = true;
      scene.add(t);
      physics.createCollider(RAPIER.ColliderDesc.cylinder(1.5, 0.22).setTranslation(s * 9.2, 1.5, z));
      for (let k = 0; k < 7; k++) {
        const leaf = new THREE.Mesh(foliage, leaves[k % 3]);
        const a = k * 2.4 + z;
        leaf.position.set(s * 9.2 + Math.cos(a) * 0.8, 3.3 + (k % 3) * 0.5, z + Math.sin(a) * 0.8);
        leaf.scale.setScalar(0.7 + (k % 2) * 0.3);
        leaf.castShadow = true;
        scene.add(leaf);
      }
    }
}
