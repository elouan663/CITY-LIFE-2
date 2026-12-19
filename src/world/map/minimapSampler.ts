// Fond de la mini-carte : classe de terrain et ombrage en tout point de l'île.
// Ce module n'est PAS chargé par le jeu : `npm run bake` l'exécute pour écrire island-map.png.
//
// Il reprend les formules du jeu, pas une approximation :
//  - relief, côte, lac et rivière : terrain.ts (naturalHeight, coast, waterAt, river) ;
//  - sable, forêt, herbe sèche, roche, neige : mêmes fonctions et mêmes seuils que les couleurs du sol (ground.ts) ;
//  - forêts : le même masque que celui qui sème les arbres (tiles.ts).
// Si ces règles changent dans le jeu, il faut les répercuter ici (le précalcul se relance tout seul
// quand terrain.ts ou ce fichier changent).
import { LAKE, SEA, coast, fbm, isCliff, noise, river, smooth } from './terrain';

export const SHADES = 12; // niveaux d'ombrage par classe (indice de palette = classe × SHADES + niveau)
export const CLASSES = ['sea', 'lake', 'river', 'sand', 'grass', 'dry', 'forest', 'rock', 'snow'] as const;
export type MapClass = typeof CLASSES[number];

/** Couleurs de base (RVB) : plus claires et plus nettes que le jeu, pour rester lisibles en petit. */
export const BASE_COLORS: Record<MapClass, [number, number, number]> = {
  sea: [38, 104, 140], // la profondeur assombrit (voir waterColor)
  lake: [58, 138, 170],
  river: [78, 160, 190],
  sand: [226, 212, 160],
  grass: [142, 174, 98],
  dry: [196, 184, 116],
  forest: [66, 112, 70],
  rock: [140, 135, 126],
  snow: [238, 242, 245],
};
const SHALLOW: [number, number, number] = [96, 178, 190]; // eau peu profonde : turquoise clair

/** Palette complète : 3 octets par entrée, `CLASSES.length × SHADES` entrées. */
export function buildPalette() {
  const palette = new Uint8Array(CLASSES.length * SHADES * 3);
  CLASSES.forEach((cls, ci) => {
    for (let s = 0; s < SHADES; s++) {
      const t = s / (SHADES - 1);
      let rgb: number[];
      if (cls === 'sea' || cls === 'lake') {
        // Niveau d'eau = profondeur : 0 près du bord, SHADES - 1 au large.
        const deep = BASE_COLORS[cls], mixT = Math.min(1, t * 1.15);
        rgb = [0, 1, 2].map(k => SHALLOW[k] + (deep[k] * (cls === 'sea' ? 0.55 : 0.8) - SHALLOW[k]) * mixT);
      } else if (cls === 'river') rgb = BASE_COLORS.river;
      else {
        const k = 0.7 + 0.55 * t; // ombrage du relief : lumière venant du nord-ouest
        rgb = BASE_COLORS[cls].map(v => v * k);
      }
      rgb.forEach((v, c) => (palette[(ci * SHADES + s) * 3 + c] = Math.max(0, Math.min(255, Math.round(v)))));
    }
  });
  return palette;
}

const LIGHT = (() => { const l = [-0.55, 0.62, -0.55], n = Math.hypot(l[0], l[1], l[2]); return l.map(v => v / n); })();

/**
 * Indice de palette d'un point.
 * @param h hauteur naturelle ; @param gx @param gz pente du terrain (dh/dx, dh/dz, en m/m)
 */
export function classify(x: number, z: number, h: number, gx: number, gz: number) {
  const lakeQ = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz);
  const inLake = lakeQ < 1.2, level = inLake ? LAKE.level : SEA; // waterAt()
  if (h < level) {
    const depth = level - h;
    return (inLake ? 1 : 0) * SHADES + Math.min(SHADES - 1, Math.floor(depth / (inLake ? 1.3 : 1.1)));
  }
  const r = river(x, z);
  if (r.d < 15 && h < r.level + 1) return 2 * SHADES; // ruban d'eau de la rivière (±16 m)

  const ny = 1 / Math.hypot(gx, 1, gz); // composante verticale de la normale (comme ground.ts)
  const dot = (-gx * LIGHT[0] + LIGHT[1] - gz * LIGHT[2]) * ny;
  const shade = Math.round(Math.max(0, Math.min(1, 0.55 + 2.2 * (dot - LIGHT[1]))) * (SHADES - 1));

  const shore = coast(x, z);
  const snow = smooth(250, 290, h + noise(x / 40, z / 40) * 30);
  const rock = Math.max(smooth(0.12, 0.3, 1 - ny), smooth(150, 230, h));
  const sand = shore < 70 && !isCliff(x, z) ? 1 - smooth(45, 70, shore) : 0;
  const forest = smooth(0.5, 0.65, fbm(x / 420 + 5, z / 420));
  const dry = smooth(0.45, 0.7, fbm(x / 260, z / 260));
  const cls = snow > 0.5 ? 'snow' : rock > 0.5 ? 'rock' : sand > 0.5 ? 'sand' : forest > 0.5 ? 'forest' : dry > 0.5 ? 'dry' : 'grass';
  return CLASSES.indexOf(cls) * SHADES + shade;
}
