import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

export function createEnvironment(scene: THREE.Scene) {
  const sky = new Sky();
  sky.scale.setScalar(12000);
  const u = sky.material.uniforms;
  u.turbidity.value = 4;
  u.rayleigh.value = 1.5;
  u.sunPosition.value.set(40, 35, 25);
  sky.renderOrder = 3; // en dernier : seulement là où rien ne le cache
  scene.add(sky);
  scene.fog = new THREE.Fog(0xbfd1dc, 250, 4500);
  scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x6b5f4d, 1.6));

  const sun = new THREE.DirectionalLight(0xffe8c4, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, far: 180 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  return { sun, sky };
}
