import type { Segment } from './roadIndex';

/**
 * La ville d'origine (city.ts) : sa rue et ses 16 immeubles ne sont pas dans les données des routes.
 * Mêmes valeurs que city.ts (rue de 12 m le long de x = 0 sur ±150 m ; immeubles de 11 × 15 m de part et d'autre).
 */
export const CITY_STREET: Segment[] = [-150, -90, -30, 30, 90].map(z => ({
  road: -1, kind: 'national', w: 12, a: [0, 0, z], b: [0, 0, z + 60], bridge: false, tunnel: false, portal: false,
}));
export const CITY_BUILDINGS = Array.from({ length: 16 }, (_, i) => ({ x: (i % 2 ? 1 : -1) * 18, z: -70 + Math.floor(i / 2) * 20, w: 11, d: 15 }));
