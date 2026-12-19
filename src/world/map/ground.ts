import * as THREE from 'three';
import { nearest, nearTunnel } from './roads';
import { farRoads } from './roadMeshes';
import { SEA, LAKE, RIVER, coast, fbm, heightAt, isCliff, noise, smooth } from './terrain';

const color = (hex: number) => new THREE.Color(hex);
const GRASS = color(0x6f884c), DRY = color(0x9a9358), FOREST = color(0x46603a), SAND = color(0xd8c693),
  ROCK = color(0x77726a), SNOW = color(0xe8ecef), BED = color(0x5c6655);

/** Terrain rectangulaire : hauteurs issues de heightAt, couleurs selon le biome. */
export function terrainGeometry(cx: number, cz: number, w: number, d: number, sx: number, sz: number) {
  const g = new THREE.PlaneGeometry(w, d, sx, sz).rotateX(-Math.PI / 2).translate(cx, 0, cz);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const n = g.attributes.normal, colors = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), shore = coast(x, z);
    // Normale recalculée sur la fonction : pas de couture entre deux tuiles.
    const normal = new THREE.Vector3(heightAt(x - 3, z) - heightAt(x + 3, z), 6, heightAt(x, z - 3) - heightAt(x, z + 3)).normalize();
    n.setXYZ(i, normal.x, normal.y, normal.z);
    c.copy(GRASS).lerp(DRY, smooth(0.45, 0.7, fbm(x / 260, z / 260)));
    c.lerp(FOREST, smooth(0.5, 0.65, fbm(x / 420 + 5, z / 420)));
    if (shore < 70 && !isCliff(x, z)) c.lerp(SAND, 1 - smooth(45, 70, shore));
    c.lerp(ROCK, smooth(0.12, 0.3, 1 - normal.y));
    c.lerp(ROCK, smooth(150, 230, y));
    c.lerp(SNOW, smooth(250, 290, y + noise(x / 40, z / 40) * 30));
    if (y < SEA) c.lerp(BED, 0.7);
    c.multiplyScalar(0.9 + noise(x / 9, z / 9) * 0.2).toArray(colors, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // Ouverture des entrées de tunnel : on retire les triangles qui barrent la route.
  // Test rapide d'abord : presque tous les triangles sont loin de tout tunnel.
  const index = g.index!.array, kept: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    const x = (p.getX(a) + p.getX(b) + p.getX(c)) / 3, z = (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3;
    if (nearTunnel(x, z)) {
      const r = nearest(x, z), lo = Math.min(p.getY(a), p.getY(b), p.getY(c)), hi = Math.max(p.getY(a), p.getY(b), p.getY(c));
      if (r && r.s.tunnel && r.d < r.s.w / 2 + 3 && lo < r.y + 6 && hi > r.y - 0.5) continue;
    }
    kept.push(a, b, c);
  }
  g.setIndex(kept);
  return g;
}

/** Mer, lac, rivière et relief lointain (percé autour du joueur). */
export function createLandscape(scene: THREE.Scene) {
  const hole = { value: new THREE.Vector2() };
  const farMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  const pierce = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.hole = hole;
    shader.vertexShader = 'varying vec2 vXZ;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvXZ = position.xz;');
    shader.fragmentShader = 'uniform vec2 hole;\nvarying vec2 vXZ;\n' + shader.fragmentShader.replace('void main() {',
      'void main() {\nif (abs(vXZ.x - hole.x) < 450.0 && abs(vXZ.y - hole.y) < 450.0) discard;');
  };
  farMaterial.onBeforeCompile = pierce;
  const roadMaterial = new THREE.MeshStandardMaterial({ color: 0x4a4c50, side: THREE.DoubleSide });
  roadMaterial.onBeforeCompile = pierce;
  scene.add(farRoads(roadMaterial));
  const far = new THREE.Mesh(terrainGeometry(0, -2000, 4800, 6600, 110, 150), farMaterial);
  far.renderOrder = 1;
  scene.add(far);

  const water = new THREE.MeshStandardMaterial({ color: 0x2f6f86, roughness: 0.15, metalness: 0.2 });
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(20000, 20000).rotateX(-Math.PI / 2), water);
  sea.position.y = SEA;
  const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), water);
  lake.scale.set(LAKE.rx * 1.2, 1, LAKE.rz * 1.2);
  lake.position.set(LAKE.x, LAKE.level, LAKE.z);

  const curve = new THREE.CatmullRomCurve3(RIVER.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'catmullrom', 0);
  const v: number[] = [], index: number[] = [];
  for (let i = 0; i <= 200; i++) {
    const t = i / 200, p = curve.getPoint(t), dir = curve.getTangent(t);
    const y = THREE.MathUtils.lerp(LAKE.level - 0.5, SEA, t);
    v.push(p.x - dir.z * 16, y, p.z + dir.x * 16, p.x + dir.z * 16, y, p.z - dir.x * 16);
    if (i < 200) { const a = i * 2; index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const stream = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  stream.setIndex(index);
  stream.computeVertexNormals();
  const flow = new THREE.Mesh(stream, water);
  sea.renderOrder = lake.renderOrder = flow.renderOrder = 2;
  scene.add(sea, lake, flow);
  return { hole: hole.value };
}
