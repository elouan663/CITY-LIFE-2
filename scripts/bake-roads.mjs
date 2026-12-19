// Précalcule le réseau routier : exécute src/world/map/roadGen.ts et écrit src/world/map/roads.data.json,
// relu par le jeu au démarrage (le calcul complet prend plusieurs secondes, la lecture quelques millisecondes).
//
//   node scripts/bake-roads.mjs            recalcule seulement si le générateur ou le terrain ont changé
//   node scripts/bake-roads.mjs --force    recalcule toujours
//   node scripts/bake-roads.mjs --check    échoue si roads.data.json n'est pas à jour (sans rien écrire)
//
// Lancé automatiquement avant `npm run dev` et `npm run build`.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'src/world/map');
const OUT = path.join(dir, 'roads.data.json');
const inputs = [path.join(dir, 'roadGen.ts'), path.join(dir, 'roadIndex.ts'), path.join(dir, 'terrain.ts'), fileURLToPath(import.meta.url)];
// Fins de ligne normalisées : la même empreinte sous Windows et sous Linux.
const hash = createHash('sha1').update(inputs.map(f => readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).join('\n--\n')).digest('hex');
const args = process.argv.slice(2);

const current = existsSync(OUT) ? (() => { try { return JSON.parse(readFileSync(OUT, 'utf8')); } catch { return null; } })() : null;
if (current?.hash === hash && !args.includes('--force')) {
  console.log(`Réseau routier à jour (${current.s.length / 3} tronçons).`);
  process.exit(0);
}
if (args.includes('--check')) {
  console.error('roads.data.json est périmé : lancer `npm run bake`.');
  process.exit(1);
}

console.log('Calcul du réseau routier…');
const t0 = performance.now();
const { module: gen } = await runnerImport(path.join(dir, 'roadGen.ts'), { root, configFile: false, logLevel: 'silent' });

const q = (n, decimals) => Math.round(n * 10 ** decimals) / 10 ** decimals;
const ids = new Map(), v = [], roads = [], s = [];
const vertex = (p) => {
  const key = `${p[0]}|${p[2]}`;
  let id = ids.get(key);
  if (id === undefined) { id = v.length / 3; ids.set(key, id); v.push(q(p[0], 2), q(p[1], 3), q(p[2], 2)); }
  return id;
};
let km = 0;
for (const seg of gen.segments) {
  const known = roads[seg.road];
  if (known && (known[0] !== seg.kind || known[1] !== seg.w)) throw new Error(`Route ${seg.road} : type ou largeur incohérents`);
  roads[seg.road] ??= [seg.kind, seg.w];
  s.push(seg.road * 16 + ((seg.bridge ? 1 : 0) | (seg.tunnel ? 2 : 0) | (seg.portal ? 4 : 0) | (seg.approach ? 8 : 0)), vertex(seg.a), vertex(seg.b));
  km += Math.hypot(seg.b[0] - seg.a[0], seg.b[2] - seg.a[2]) / 1000;
}
const rb = gen.ROUNDABOUTS.map(r => [q(r.x, 2), q(r.z, 2), q(r.y, 3)]);
const j = gen.JUNCTIONS.map(c => [q(c.x, 2), q(c.y, 3), q(c.z, 2), q(c.r, 2)]);
writeFileSync(OUT, `{\n"hash":"${hash}",\n"roads":${JSON.stringify(roads)},\n"v":${JSON.stringify(v)},\n"s":${JSON.stringify(s)},\n"rb":${JSON.stringify(rb)},\n"j":${JSON.stringify(j)}\n}\n`);
console.log(`Réseau routier écrit : ${s.length / 3} tronçons, ${km.toFixed(2)} km, ${v.length / 3} sommets (${((performance.now() - t0) / 1000).toFixed(1)} s).`);
