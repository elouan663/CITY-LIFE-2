// Toute la géographie de l'île : fonctions pures, sans Three.js.
export const SEA = -2;
export const LAKE = { x: 150, z: -2300, rx: 390, rz: 240, level: 24 };
export const RIVER: [number, number][] = [[-200, -2330], [-520, -2050], [-650, -1600], [-1050, -1250], [-1250, -800], [-1900, -650]];

const clamp = (v: number) => Math.min(1, Math.max(0, v));
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const hash = (x: number, z: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
export function noise(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z), u = smooth(0, 1, x - ix), v = smooth(0, 1, z - iz);
  return mix(mix(hash(ix, iz), hash(ix + 1, iz), u), mix(hash(ix, iz + 1), hash(ix + 1, iz + 1), u), v);
}
export function fbm(x: number, z: number, octaves = 4) {
  let sum = 0, amp = 0.5;
  for (let i = 0; i < octaves; i++, amp /= 2) { sum += noise(x, z) * amp; x = x * 2.03 + 17; z = z * 2.03 + 11; }
  return sum / (1 - amp * 2);
}

/** Distance approximative au rivage (positive sur terre). */
export function coast(x: number, z: number) {
  let r = Math.hypot(x / 1800, (z + 2000) / 2750) + (fbm(x / 600, z / 600) - 0.5) * 0.3 + (fbm(x / 130, z / 130, 3) - 0.5) * 0.06;
  // Criques
  for (const [cx, cz, size] of [[520, 690, 170], [-1650, -1500, 260], [1500, -3200, 280], [-900, -4200, 220]])
    r += 0.13 * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / size ** 2);
  return (1 - r) * 1900;
}
export const isCliff = (x: number, z: number) => z < -700 && noise(x / 500 + 40, z / 500) > 0.48;

export function river(x: number, z: number) {
  let best = Infinity, along = 0;
  for (let i = 1; i < RIVER.length; i++) {
    const [ax, az] = RIVER[i - 1], [bx, bz] = RIVER[i];
    const dx = bx - ax, dz = bz - az;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) { best = d; along = (i - 1 + t) / (RIVER.length - 1); }
  }
  return { d: best, level: mix(LAKE.level - 0.5, SEA, along) };
}

let carve = (_x: number, _z: number, h: number) => h;
export const setCarve = (fn: typeof carve) => { carve = fn; };
export const heightAt = (x: number, z: number) => carve(x, z, naturalHeight(x, z));

export function naturalHeight(x: number, z: number) {
  // Plaine sud plane (ville et futurs quartiers), collines au centre, montagnes au nord.
  const wild = smooth(0, 500, Math.max(Math.abs(x) - 750, -z - 500));
  const wx = x + (fbm(x / 700, z / 700) - 0.5) * 500, wz = z + (fbm(x / 700 + 9, z / 700) - 0.5) * 500;
  let h = wild * fbm(wx / 380, wz / 380) ** 2 * 110;
  const north = smooth(2100, 3600, -z);
  const ridge = 1 - Math.abs(fbm(wx / 620, wz / 620, 5) * 2 - 1);
  h += north * (30 + ridge ** 3 * 330);

  const q = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) + (fbm(x / 120, z / 120, 3) - 0.5) * 0.25;
  if (q < 1.8) h = q < 1.15 ? mix(LAKE.level - 12, LAKE.level + 2, smooth(0.7, 1.15, q))
    : mix(LAKE.level + 2, Math.max(h, LAKE.level + 2), smooth(1.15, 1.8, q));
  const r = river(x, z);
  if (r.d < 140) h = mix(r.level - 2, h, smooth(10, 140, r.d));

  const c = coast(x, z);
  if (isCliff(x, z)) {
    const top = Math.max(h, 18 + fbm(x / 90, z / 90) * 14);
    h = mix(h, top, 1 - smooth(60, 220, c));
    return mix(-12, h, smooth(-6, 10, c));
  }
  return mix(-12, mix(SEA + 0.3, h, smooth(15, 160, c)), smooth(-90, 12, c));
}

/** Niveau de l'eau à cet endroit (lac ou mer). */
export const waterAt = (x: number, z: number) =>
  Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) < 1.2 ? LAKE.level : SEA;
