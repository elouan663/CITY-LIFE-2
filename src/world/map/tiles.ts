import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createCity } from '../city';
import { grain } from '../textures';
import { TILE } from './ChunkManager';
import { terrainGeometry } from './ground';
import { nearest } from './roads';
import { createRoadTile } from './roadMeshes';
import { coast, fbm, heightAt, smooth, waterAt } from './terrain';

export interface Tile {
  unload(): void;
  /** Adapte le niveau de détail à la distance du joueur. */
  update?(p: THREE.Vector3): void;
}

let shared: ReturnType<typeof createShared> | undefined;
function createShared() {
  const mat = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.95, flatShading: true });
  return {
    farLeaf: new THREE.IcosahedronGeometry(1.7, 0),
    ground: new THREE.MeshStandardMaterial({ map: grain('#dddddd', 60, 60), vertexColors: true, roughness: 0.95 }),
    // [géométrie, matériau, hauteur du centre]
    kinds: {
      trunk: [new THREE.CylinderGeometry(0.14, 0.26, 3, 6, 1, true), mat(0x5a4030), 1.4],
      leaf: [new THREE.IcosahedronGeometry(1.7, 1), mat(0x45702e), 3.8],
      pine: [new THREE.ConeGeometry(1.6, 5, 7), mat(0x2f5134), 4.2],
      rock: [new THREE.DodecahedronGeometry(1, 0), mat(0x7d786f), 0.2],
      tuft: [new THREE.ConeGeometry(0.25, 0.5, 3, 1, true), mat(0x7b9148), 0.2],
    } as const,
  };
}

/** La ville d’origine : construite une seule fois, puis masquée ou réaffichée. */
let city: { group: THREE.Group; colliders: RAPIER.Collider[] } | undefined;
function cityTile(scene: THREE.Scene, physics: RAPIER.World): Tile {
  if (!city) {
    const group = new THREE.Group();
    const colliders: RAPIER.Collider[] = [];
    createCity(group, {
      createCollider: desc => {
        const c = physics.createCollider(desc);
        colliders.push(c);
        return c;
      },
    });
    city = { group, colliders };
  }
  const { group, colliders } = city;
  scene.add(group);
  colliders.forEach(c => c.setEnabled(true));
  return { unload: () => { scene.remove(group); colliders.forEach(c => c.setEnabled(false)); } };
}

/** Terrain et végétation, identiques à chaque visite. */
export function createTile(ix: number, iz: number, scene: THREE.Scene, physics: RAPIER.World): Tile {
  if (ix === 0 && iz === 0) return cityTile(scene, physics);
  const s = (shared ??= createShared());
  const x0 = ix * TILE, z0 = iz * TILE;
  let seed = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

  const group = new THREE.Group();
  const geometry = terrainGeometry(x0, z0, TILE, TILE, 48, 48);
  const ground = new THREE.Mesh(geometry, s.ground);
  ground.receiveShadow = true;
  group.add(ground);
  const colliders = [physics.createCollider(RAPIER.ColliderDesc.trimesh(
    geometry.attributes.position.array as Float32Array, new Uint32Array(geometry.index!.array)))];

  const placed: Record<keyof typeof s.kinds, THREE.Matrix4[]> = { trunk: [], leaf: [], pine: [], rock: [], tuft: [] };
  const onRoad = (x: number, z: number) => { const r = nearest(x, z); return !!r && r.d < r.s.w / 2 + 3; };
  const add = (kind: keyof typeof s.kinds, x: number, y: number, z: number, size: number) =>
    onRoad(x, z) || placed[kind].push(new THREE.Matrix4().compose(
      new THREE.Vector3(x, y + s.kinds[kind][2] * size, z),
      new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, x + z),
      new THREE.Vector3(size, size, size)));

  for (let i = 0; i < 900; i++) {
    const x = x0 + (random() - 0.5) * TILE, z = z0 + (random() - 0.5) * TILE, y = heightAt(x, z);
    if (y < waterAt(x, z) + 1 || coast(x, z) < 70) continue;
    const slope = Math.hypot(heightAt(x + 2, z) - y, heightAt(x, z + 2) - y) / 2;
    const forest = smooth(0.48, 0.66, fbm(x / 420 + 5, z / 420));
    const roll = random(), size = 0.7 + random() * 0.8;
    if (roll < 0.04 + slope * 0.15 && (slope > 0.25 || roll < 0.015)) {
      add('rock', x, y, z, size * 1.3);
      if (!onRoad(x, z)) colliders.push(physics.createCollider(RAPIER.ColliderDesc.ball(size).setTranslation(x, y + 0.2, z)));
    } else if (i < 320 && random() < 0.08 + forest && slope < 0.7 && y < 190) {
      const pine = y > 60 + random() * 50;
      add('trunk', x, y, z, size);
      add(pine ? 'pine' : 'leaf', x, y, z, size);
      if (!onRoad(x, z)) colliders.push(physics.createCollider(RAPIER.ColliderDesc.cylinder(1.5 * size, 0.25 * size).setTranslation(x, y + 1.4 * size, z)));
    } else if (y < 150) add('tuft', x, y, z, size);
  }
  // Un InstancedMesh par type et par quart de tuile : ce qui est hors champ n'est plus dessiné.
  const half = TILE / 2;
  const cells = [0, 1, 2, 3].map(q => {
    const cx = x0 + (q % 2 ? half / 2 : -half / 2), cz = z0 + (q > 1 ? half / 2 : -half / 2);
    const meshes = (Object.keys(placed) as (keyof typeof s.kinds)[]).flatMap(kind => {
      const list = placed[kind].filter(m => (m.elements[12] >= x0 ? 1 : 0) + (m.elements[14] >= z0 ? 2 : 0) === q);
      if (!list.length) return [];
      const mesh = new THREE.InstancedMesh(s.kinds[kind][0], s.kinds[kind][1], list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.userData.kind = kind;
      mesh.castShadow = false;
      return [mesh];
    });
    return { cx, cz, meshes };
  });
  const meshes = cells.flatMap(c => c.meshes);
  const roads = createRoadTile(x0, z0, TILE, physics);
  group.add(...meshes, roads.group);
  scene.add(group);

  return {
    update(p) {
      for (const c of cells) {
        // Distance horizontale entre le joueur et le bord de la cellule.
        const d = Math.hypot(Math.max(0, Math.abs(p.x - c.cx) - half / 2), Math.max(0, Math.abs(p.z - c.cz) - half / 2));
        for (const mesh of c.meshes) {
          const kind = mesh.userData.kind as keyof typeof s.kinds;
          if (kind === 'tuft') mesh.visible = d < 150; // quelques pixels au-delà
          else mesh.castShadow = d < 80; // la zone d'ombre fait 45 m autour du joueur
          if (kind === 'leaf') mesh.geometry = d < 220 ? s.kinds.leaf[0] : s.farLeaf;
        }
      }
    },
    unload() {
      scene.remove(group);
      geometry.dispose();
      roads.dispose();
      meshes.forEach(m => m.dispose());
      colliders.forEach(c => physics.removeCollider(c, false));
    },
  };
}
