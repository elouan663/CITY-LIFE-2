// LES ZONES DE L'ÎLE : c'est ici qu'on les déclare (voir zones.ts pour le détail des options).
// Chaque zone apparaît aussitôt sur la mini-carte : teinte, contour, nom, et nom affiché sous la carte
// quand le joueur y entre. La touche N affiche ou masque les zones sur la mini-carte ; la grande carte (touche M) les montre toujours.
//
// Les coordonnées sont celles du jeu : x vers l'est, z vers le sud (le nord est donc vers les z négatifs).
// Astuce : la mini-carte affiche la position X / Z du joueur, et ?x=…&z=… dans l'URL téléporte à un endroit.
import { ZONES as RESERVED } from './roads';
import { defineZone, ellipse, type ZoneType } from './zones';

// 1. Emplacements déjà réservés dans le réseau routier (roads.ts) : ce sont de simples ellipses, en attendant
//    les vrais quartiers. Quand un quartier est construit, déclarer sa vraie zone plus bas (avec le même
//    `id`, elle remplace la zone réservée) puis retirer la ligne correspondante ici.
const RESERVED_TYPES: Record<string, { id: string; type: ZoneType }> = {
  'Résidentiel': { id: 'residentiel', type: 'residential' },
  'Commerces': { id: 'commerces', type: 'commercial' },
  'Port et industrie': { id: 'port', type: 'port' },
  'Village': { id: 'village', type: 'village' },
};
for (const z of RESERVED) {
  const t = RESERVED_TYPES[z.name];
  defineZone({ id: t.id, name: z.name, type: t.type, shape: ellipse(z.x, z.z, z.rx, z.rz), status: 'planned' });
}

// 2. Zones à créer : décommenter, ajuster les coordonnées et les noms.
//
// import { polygon, rect } from './zones';   // (à ajouter à l'import ci-dessus)
//
// defineZone({ id: 'centre-ville',  name: 'Centre-ville',        type: 'downtown',    shape: rect(0, 0, 300, 300) });
// defineZone({ id: 'zone-indus',    name: 'Zone industrielle',   type: 'industrial',  shape: rect(900, -300, 500, 400) });
// defineZone({ id: 'plage-sud',     name: 'Plage du sud',        type: 'coast',       shape: polygon([[-400, 640], [400, 700], [380, 760], [-420, 720]]) });
// defineZone({ id: 'desert-est',    name: 'Collines de l\'est',   type: 'desert',      shape: ellipse(1100, -1500, 400, 300) });
// defineZone({ id: 'massif-nord',   name: 'Massif du nord',      type: 'mountain',    shape: ellipse(0, -3800, 900, 700), color: '#b0a49a' });
// defineZone({ id: 'foret-ouest',   name: 'Forêt de l\'ouest',    type: 'forest',      shape: ellipse(-1100, -1500, 450, 350) });
