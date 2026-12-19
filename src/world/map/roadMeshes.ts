import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { canvasTexture, grain } from '../textures';
import { heightAt } from './terrain';
import { JUNCTIONS, ROUNDABOUTS, nearest, segments, type Segment } from './roads';

const std = (color: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...o });
const materials = {
  asphalt: std(0xffffff, { side: THREE.DoubleSide, map: grain('#55575a', 1, 1) }),
  shoulder: std(0xffffff, { side: THREE.DoubleSide, map: grain('#8b8577', 1, 1) }),
  yellow: std(0xe0b23a, { polygonOffset: true, polygonOffsetFactor: -2 }),
  dirt: std(0x8a7050, { side: THREE.DoubleSide }),
  paint: std(0xe8e4d8, { polygonOffset: true, polygonOffsetFactor: -2 }),
};
const concrete = std(0x9b978e), cube = new THREE.BoxGeometry();

/** Bande le long d'un segment, décalée de `offset` par rapport à l'axe. */
function ribbon(out: number[], s: Segment, offset: number, width: number, lift: number, length = 1) {
  const dx = s.b[0] - s.a[0], dz = s.b[2] - s.a[2], l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
  const na = s.na ?? [nx, nz], nb = s.nb ?? [nx, nz];
  const p = (t: number, side: number) => {
    const k = offset + side * width / 2;
    return [s.a[0] + dx * t + (na[0] + (nb[0] - na[0]) * t) * k, s.a[1] + (s.b[1] - s.a[1]) * t + lift,
      s.a[2] + dz * t + (na[1] + (nb[1] - na[1]) * t) * k];
  };
  out.push(...p(0, -1), ...p(0, 1), ...p(length, -1), ...p(length, -1), ...p(0, 1), ...p(length, 1));
}

function mesh(vertices: number[], material: THREE.Material) {
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.computeVertexNormals();
  // Texture plaquée à plat : un motif tous les 6 m.
  g.setAttribute('uv', new THREE.Float32BufferAttribute(vertices.filter((_, i) => i % 3 !== 1).map(v => v / 6), 2));
  const m = new THREE.Mesh(g, material);
  m.receiveShadow = true;
  return m;
}

const SIGNS: [number, number, string][] = [
  [0, -175, 'CENTRE-VILLE'], [0, -345, 'MONTAGNE ↑'], [-780, -262, 'RÉSIDENTIEL'], [385, -350, 'COMMERCES →'],
  [60, -1010, 'VILLAGE →'], [0, -1535, 'AUTOROUTE'], [890, -200, 'PORT'], [0, 215, 'CÔTE'],
];
const signMaterials = new Map<string, THREE.Material>();
const signMaterial = (text: string) => signMaterials.get(text) ?? signMaterials.set(text,
  new THREE.MeshStandardMaterial({ map: canvasTexture(256, 96, c => {
    c.fillStyle = '#1d4f91'; c.fillRect(0, 0, 256, 96);
    c.fillStyle = '#fff'; c.font = 'bold 30px system-ui'; c.textAlign = 'center'; c.fillText(text, 128, 58);
  }) })).get(text)!;

export function createRoadTile(x0: number, z0: number, size: number, physics: RAPIER.World) {
  const inside = (x: number, z: number) => Math.abs(x - x0 + 0.01) < size / 2 && Math.abs(z - z0 + 0.01) < size / 2;
  const group = new THREE.Group(), colliders: RAPIER.Collider[] = [], boxes: THREE.Matrix4[] = [];
  const v = { asphalt: [] as number[], dirt: [] as number[], paint: [] as number[], shoulder: [] as number[], yellow: [] as number[] };

  // Tronçons proches de la tuile : le test de carrefour ne parcourt plus tout le réseau.
  const around = segments.filter(o => Math.abs(o.a[0] - x0) < size / 2 + 15 && Math.abs(o.a[2] - z0) < size / 2 + 15);
  segments.forEach((s, i) => {
    const mx = (s.a[0] + s.b[0]) / 2, mz = (s.a[2] + s.b[2]) / 2, my = (s.a[1] + s.b[1]) / 2;
    if (!inside(mx, mz)) return;
    const lift = 0.04 + s.road * 0.003;
    ribbon(s.kind === 'dirt' ? v.dirt : v.asphalt, s, 0, s.w, lift);
    const junction = JUNCTIONS.some(j => Math.hypot(j.x - mx, j.z - mz) < j.r + 1) || around.some(o => o.road !== s.road && Math.abs(o.a[0] - mx) < 14 && Math.abs(o.a[2] - mz) < 14
      && Math.hypot(o.a[0] - mx, o.a[2] - mz) < (o.w + s.w) / 2);
    if (s.kind !== 'dirt') {
      if (!s.bridge && !s.tunnel) ribbon(v.shoulder, s, 0, s.w + 2.4, lift - 0.03);
      if (!junction) {
        const line = (list: number[], offset: number, dashed = false) => {
          if (!dashed || i % 2) ribbon(list, s, offset, 0.16, lift + 0.015, dashed ? 0.6 : 1);
        };
        if (s.kind === 'highway') {
          for (const side of [-1, 1]) { line(v.yellow, side * 0.9); line(v.paint, side * (s.w / 4 + 0.3), true); line(v.paint, side * (s.w / 2 - 0.4)); }
        } else {
          line(s.kind === 'mountain' ? v.yellow : v.paint, 0, s.kind !== 'mountain');
          if (s.kind !== 'secondary') for (const side of [-1, 1]) line(v.paint, side * (s.w / 2 - 0.35));
        }
      }
    }

    // Glissières, piles et tunnels : boîtes orientées avec leurs collisions.
    const dir = new THREE.Vector3(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]);
    const length = dir.length() + 0.4;
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), THREE.Object3D.DEFAULT_UP));
    const box = (side: number, up: number, w: number, h: number, l = length) => {
      const p = new THREE.Vector3(side, 0, 0).applyQuaternion(q).add(new THREE.Vector3(mx, my + up, mz));
      boxes.push(new THREE.Matrix4().compose(p, q, new THREE.Vector3(w, h, l)));
      colliders.push(physics.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, l / 2).setTranslation(p.x, p.y, p.z).setRotation(q)));
    };
    const edge = s.w / 2 + 0.3;
    if (!junction && s.kind === 'highway') box(0, 0.35, 0.6, 0.7); // terre-plein central
    if (s.bridge && !junction) {
      box(-edge, 0.55, 0.3, 1.1); box(edge, 0.55, 0.3, 1.1);
      box(0, -0.35, s.w + 0.8, 0.5);
      const drop = my - heightAt(mx, mz);
      if (i % 6 === 0 && drop > 2) box(0, -drop / 2 - 0.5, 2, drop, 2);
    } else if (!s.tunnel && !junction && s.kind !== 'dirt') {
      // Glissière seulement au bord d'un vide.
      for (const side of [-1, 1]) {
        const k = side * (s.w / 2 + 9) / (length - 0.4);
        if (heightAt(mx - (s.b[2] - s.a[2]) * k, mz + (s.b[0] - s.a[0]) * k) < my - 4) {
          box(side * (edge + 0.9), 0.65, 0.12, 0.3); box(side * (edge + 0.9), 0.3, 0.12, 0.6, 0.15);
        }
      }
    }
    if (s.approach && !s.bridge && !junction) {
      // Murs de soutènement devant les tunnels.
      for (const side of [-1, 1]) {
        const k = side * (s.w / 2 + 8) / (length - 0.4);
        const high = Math.min(8, heightAt(mx - (s.b[2] - s.a[2]) * k, mz + (s.b[0] - s.a[0]) * k) - my);
        if (high > 1.5) box(side * (edge + 1.4), high / 2, 0.7, high);
      }
    }
    if (s.tunnel) {
      box(-edge - 0.4, 3, 0.8, 6); box(edge + 0.4, 3, 0.8, 6);
      box(0, 6.4, s.w + 2.6, 0.8);
      if (s.portal) { box(-edge - 2, 4, 2.6, 9, 1.5); box(edge + 2, 4, 2.6, 9, 1.5); box(0, 8, s.w + 6.6, 2.6, 1.5); }
    }
  });

  // Plateau d'asphalte à chaque carrefour.
  for (const j of JUNCTIONS) {
    if (!inside(j.x, j.z)) continue;
    for (let i = 0; i < 20; i++) {
      const p = (k: number) => [j.x + Math.cos(k / 20 * Math.PI * 2) * j.r, j.y + 0.085, j.z + Math.sin(k / 20 * Math.PI * 2) * j.r];
      v.asphalt.push(j.x, j.y + 0.085, j.z, ...p(i + 1), ...p(i));
    }
  }
  for (const key of ['asphalt', 'dirt', 'paint', 'shoulder', 'yellow'] as const) {
    if (!v[key].length) continue;
    group.add(mesh(v[key], materials[key]));
    if (key === 'asphalt' || key === 'dirt') colliders.push(physics.createCollider(RAPIER.ColliderDesc.trimesh(
      new Float32Array(v[key]), Uint32Array.from({ length: v[key].length / 3 }, (_, i) => i))));
  }
  const instances = new THREE.InstancedMesh(cube, concrete, boxes.length);
  boxes.forEach((m, i) => instances.setMatrixAt(i, m));
  instances.receiveShadow = true;
  if (boxes.length) group.add(instances);

  for (const [x, z, text] of SIGNS) {
    if (!inside(x, z)) continue;
    const t = segments.reduce((a, b) => Math.hypot(a.a[0] - x, a.a[2] - z) < Math.hypot(b.a[0] - x, b.a[2] - z) ? a : b);
    const l = Math.hypot(t.b[0] - t.a[0], t.b[2] - t.a[2]) || 1;
    const px = t.a[0] - (t.b[2] - t.a[2]) / l * (t.w / 2 + 2.5), sz = t.a[2] + (t.b[0] - t.a[0]) / l * (t.w / 2 + 2.5);
    const r = { y: t.a[1] }, sign = new THREE.Mesh(cube, signMaterial(text)), post = new THREE.Mesh(cube, concrete);
    sign.scale.set(2.6, 1, 0.08); sign.position.set(px, r.y + 2.8, sz);
    post.scale.set(0.12, 2.4, 0.12); post.position.set(px, r.y + 1.1, sz - 0.1);
    group.add(sign, post);
    colliders.push(physics.createCollider(RAPIER.ColliderDesc.cuboid(0.08, 1.2, 0.08).setTranslation(px, r.y + 1.1, sz - 0.1)));
  }

  for (const r of ROUNDABOUTS) {
    if (!inside(r.x, r.z)) continue;
    const island = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 12.5, 0.5, 32), materials.shoulder);
    island.position.set(r.x, r.y, r.z);
    group.add(island);
    colliders.push(physics.createCollider(RAPIER.ColliderDesc.cylinder(0.25, 12.5).setTranslation(r.x, r.y, r.z)));
  }

  return {
    group,
    dispose() {
      group.children.forEach(o => { if (o instanceof THREE.Mesh && o.geometry !== cube) o.geometry.dispose(); });
      instances.dispose();
      colliders.forEach(c => physics.removeCollider(c, false));
    },
  };
}

/** Tout le réseau, simplifié, pour le paysage lointain. */
export function farRoads(material: THREE.Material) {
  const v: number[] = [];
  for (const s of segments) if (!s.tunnel) ribbon(v, s, 0, s.w, 1);
  return mesh(v, material);
}
