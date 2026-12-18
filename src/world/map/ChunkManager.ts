import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createTile, type Tile } from './tiles';

export const TILE = 300; // la tuile (0, 0) correspond exactement à la ville actuelle
const LOAD = 1; // rayon de chargement, en tuiles (3 × 3)
const KEEP = 2; // au-delà, on décharge (la marge évite les allers-retours)

export class ChunkManager {
  private tiles = new Map<string, Tile>();
  private queue: [number, number][] = [];
  private center = '';
  private lastDetail = new THREE.Vector3(Infinity, 0, 0);

  constructor(private scene: THREE.Scene, private physics: RAPIER.World) {}

  get count() { return this.tiles.size; }

  private load(ix: number, iz: number) {
    const key = `${ix},${iz}`;
    if (!this.tiles.has(key)) this.tiles.set(key, createTile(ix, iz, this.scene, this.physics));
  }

  /** À appeler à chaque image. Ne construit qu’une tuile à la fois pour éviter les à-coups. */
  update(p: THREE.Vector3) {
    const cx = Math.round(p.x / TILE), cz = Math.round(p.z / TILE);
    const key = `${cx},${cz}`;
    if (key !== this.center) {
      const first = this.center === '';
      this.center = key;
      this.load(cx, cz); // le sol sous les pieds est toujours prêt
      this.queue = [];
      for (let dx = -LOAD; dx <= LOAD; dx++)
        for (let dz = -LOAD; dz <= LOAD; dz++) this.queue.push([cx + dx, cz + dz]);
      if (first) for (const [x, z] of this.queue.splice(0)) this.load(x, z);
      for (const [k, tile] of this.tiles) {
        const [x, z] = k.split(',').map(Number);
        if (Math.max(Math.abs(x - cx), Math.abs(z - cz)) >= KEEP) {
          tile.unload();
          this.tiles.delete(k);
        }
      }
    }
    const next = this.queue.shift();
    if (next) this.load(...next);
    // Détails recalculés seulement après 8 m ou quand une tuile arrive.
    if (next || this.lastDetail.distanceToSquared(p) > 64) {
      this.lastDetail.copy(p);
      for (const tile of this.tiles.values()) tile.update?.(p);
    }
  }
}
