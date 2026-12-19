// Précalcule le fond de la mini-carte : échantillonne la géographie réelle de l'île (terrain.ts) et écrit
//   src/world/map/island-map.png   image à palette, nord en haut, une couleur par classe de terrain et niveau d'ombre
//   src/world/map/island-map.json  position et échelle de l'image dans le monde
//
//   node scripts/bake-minimap.mjs            recalcule seulement si terrain.ts ou l'échantillonneur ont changé
//   node scripts/bake-minimap.mjs --force    recalcule toujours
//   node scripts/bake-minimap.mjs --check    échoue si l'image n'est pas à jour (sans rien écrire)
//
// Lancé automatiquement avant `npm run dev` et `npm run build`.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { runnerImport } from 'vite';

const MPP = 2; // mètres par pixel : le terrain du jeu est lui-même échantillonné tous les ~6 m
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'src/world/map');
const PNG = path.join(dir, 'island-map.png'), META = path.join(dir, 'island-map.json');
const inputs = [path.join(dir, 'terrain.ts'), path.join(dir, 'minimapSampler.ts'), fileURLToPath(import.meta.url)];
const hash = createHash('sha1').update(inputs.map(f => readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).join('\n--\n') + `|${MPP}`).digest('hex');
const args = process.argv.slice(2);

const current = existsSync(META) ? (() => { try { return JSON.parse(readFileSync(META, 'utf8')); } catch { return null; } })() : null;
if (current?.hash === hash && existsSync(PNG) && !args.includes('--force')) {
  console.log(`Fond de mini-carte à jour (${current.w}×${current.h} px, ${MPP} m/px).`);
  process.exit(0);
}
if (args.includes('--check')) {
  console.error("island-map.png n'est pas à jour : lancer `npm run bake`.");
  process.exit(1);
}

console.log('Calcul du fond de mini-carte…');
const t0 = performance.now();
const opts = { root, configFile: false, logLevel: 'silent' };
const { module: terrain } = await runnerImport(path.join(dir, 'terrain.ts'), opts);
const { module: sampler } = await runnerImport(path.join(dir, 'minimapSampler.ts'), opts);

// Emprise réelle : tout ce qui n'est pas du large (terre et eau peu profonde), plus une marge.
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (let x = -3200; x <= 3200; x += 20)
  for (let z = -6200; z <= 2200; z += 20)
    if (terrain.coast(x, z) > -110) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
const MARGIN = 120;
const x0 = Math.floor((minX - MARGIN) / MPP / 10) * MPP * 10, z0 = Math.floor((minZ - MARGIN) / MPP / 10) * MPP * 10;
const w = Math.ceil((maxX + MARGIN - x0) / MPP), h = Math.ceil((maxZ + MARGIN - z0) / MPP);

// Hauteurs sur la grille (avec une bordure d'un pixel pour les pentes). Au large (côte < -92) le terrain vaut -12.
const W = w + 2, heights = new Float32Array(W * (h + 2));
for (let j = -1; j <= h; j++)
  for (let i = -1; i <= w; i++) {
    const x = x0 + (i + 0.5) * MPP, z = z0 + (j + 0.5) * MPP;
    heights[(j + 1) * W + i + 1] = terrain.coast(x, z) < -92 ? -12 : terrain.naturalHeight(x, z);
  }
const pixels = new Uint8Array(w * h);
for (let j = 0; j < h; j++)
  for (let i = 0; i < w; i++) {
    const k = (j + 1) * W + i + 1, x = x0 + (i + 0.5) * MPP, z = z0 + (j + 0.5) * MPP;
    pixels[j * w + i] = sampler.classify(x, z, heights[k], (heights[k + 1] - heights[k - 1]) / (2 * MPP), (heights[k + W] - heights[k - W]) / (2 * MPP));
  }

// ---- PNG à palette (8 bits) : pas de dépendance, uniquement zlib ----
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
const palette = sampler.buildPalette();
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 3; // 8 bits, couleur indexée
// Filtre « Up » (1 ligne) : les cartes varient peu d'une ligne à l'autre, d'où une bien meilleure compression.
const raw = Buffer.alloc((w + 1) * h);
for (let j = 0; j < h; j++) {
  raw[j * (w + 1)] = 2;
  for (let i = 0; i < w; i++) raw[j * (w + 1) + 1 + i] = (pixels[j * w + i] - (j ? pixels[(j - 1) * w + i] : 0)) & 255;
}
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', palette), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);

writeFileSync(PNG, png);
writeFileSync(META, JSON.stringify({ hash, x0, z0, mpp: MPP, w, h }) + '\n');
console.log(`Fond de mini-carte écrit : ${w}×${h} px, ${MPP} m/px, ${(png.length / 1024).toFixed(0)} Ko, x ${x0}…${x0 + w * MPP}, z ${z0}…${z0 + h * MPP} (${((performance.now() - t0) / 1000).toFixed(1)} s).`);
