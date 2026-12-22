# CITY LIFE 2.0

Prérequis : Node.js 22 LTS (ou 20.19+).

    npm install
    npm run dev     # lance le jeu
    npm run build   # vérifie le code et construit dist/
    npm run bake    # recalcule le réseau routier et le fond de la mini-carte (lancé tout seul avant dev et build)

## Organisation
- `src/core` : boucle de jeu, clavier, interface `System`
- `src/world` : ciel, lumière, ville, textures
- `src/entities` : joueur (puis voitures, PNJ)
- `src/camera` : caméra à la troisième personne

Pour ajouter une voiture, un PNJ ou une mission : créer une classe qui implémente `System`, puis l'ajouter à `this.systems` dans `Game.ts`.
Pour la grande carte : découper `city.ts` en quartiers chargés selon la position du joueur.

## Réseau routier
Le réseau (40,2 km : autoroute, nationales, routes de montagne, ponts, tunnels, ronds-points) est **calculé à l'avance** :

- `src/world/map/roadGen.ts` : le générateur (tracés, pentes, ouvrages). Il n'est pas chargé par le jeu.
- `src/world/map/roads.data.json` : son résultat, relu par `roads.ts` au démarrage (quelques millisecondes au lieu de plusieurs secondes). Ne pas le modifier à la main.
- `src/world/map/roads.ts` : lecture des données, recherche du tronçon le plus proche et talus autour des routes (pentes de remblai et de déblai).
- `src/world/map/roadIndex.ts` : index spatial et types.

Pour changer le tracé, une pente ou un seuil de pont ou de tunnel : modifier `roadGen.ts`, puis lancer `npm run bake` (ou simplement `npm run dev` / `npm run build`, qui recalculent seulement si le générateur ou `terrain.ts` ont changé). `node scripts/bake-roads.mjs --check` vérifie que le fichier est à jour.
Si `terrain.ts` change (relief, côte, rivière), le réseau est recalculé automatiquement au prochain `dev` ou `build`.

## Mini-carte et zones
La mini-carte (en bas à gauche, au-dessus de la barre des commandes) montre la vraie géographie de l'île : mer, lac, rivière, plages, forêts, herbe sèche, roche et neige, relief ombré, routes, autoroutes, ponts (liseré blanc), tunnels (pointillés), ville. Elle suit le joueur et tourne avec la caméra, comme dans GTA. Le nord est repéré par le « N ». Touche **N** : afficher ou masquer les zones sur la mini-carte.

- `src/ui/Minimap.ts` : l'élément dans la page (cadre, taille, nom de la zone, coordonnées X / Z). `RANGE` règle la portée (m), `SHOW_COORDINATES` les coordonnées.
- `src/ui/MinimapRenderer.ts` : le dessin (routes, ville, zones, flèche, nord, échelle). Couleurs et largeurs des routes en tête de fichier.
- `src/world/map/minimapSampler.ts` + `scripts/bake-minimap.mjs` : calculent le fond de carte `island-map.png` (2 m par pixel) avec **les mêmes formules que le terrain du jeu** (`terrain.ts`, couleurs du sol de `ground.ts`, forêts de `tiles.ts`). Il est recalculé tout seul quand `terrain.ts` change. Si les règles de couleur de `ground.ts` changent, les répercuter dans `minimapSampler.ts`.
- `src/world/map/zones.ts` : le système de zones (types, couleurs, formes, `zoneAt(x, z)`).
- `src/world/map/zoneData.ts` : **c'est ici qu'on déclare les zones**, une instruction chacune :

      defineZone({ id: 'port', name: 'Port de Saint-Elme', type: 'port', shape: rect(900, 80, 440, 400) });

  Formes : `rect(x, z, largeur, profondeur)`, `ellipse(x, z, rx, rz)`, `polygon([[x, z], …])`. Types prévus : centre-ville, résidentiel, commercial, industriel, port, désert et collines, montagnes, forêt, côte, village (ajouter un type dans `ZONE_TYPES`). Option `color` pour une couleur propre, `status: 'planned'` pour un emplacement réservé (pointillés). Les quatre emplacements déjà réservés dans `roads.ts` y sont repris. x va vers l'est, z vers le sud.

## Grande carte (touche M)
**M** ouvre et ferme une grande carte (88 % de l'écran) qui montre toute l'île : mêmes données et même dessin que la mini-carte (fond `island-map.png`, routes, ponts, tunnels, lacs, rivière, plages, zones). Molette : zoom (ancré sur le curseur) ; clic gauche maintenu : déplacer ; `+` / `−` : zoom ; **Échap** ou M : fermer ; bouton « Ma position » pour recentrer. Le curseur affiche ses coordonnées X / Z et la zone survolée. Un **clic gauche** sur la carte place le marqueur GPS (voir plus bas). Pendant que la carte est ouverte, le jeu est en pause (le personnage ne bouge pas et sa position est conservée) ; la mini-carte reste en place derrière et revient à la fermeture.

- `src/ui/BigMap.ts` : l'interface (ouverture animée, zoom, déplacement, pause via `onToggle`).
- `src/ui/BigMapRenderer.ts` : le dessin propre à la grande carte (joueur, noms de zones, échelle, boussole).
- `src/ui/MapPainter.ts` : le dessin commun aux deux cartes (fond, ville, zones, routes) ; `src/ui/mapImage.ts` : chargement unique de l'image de fond.
- Les touches M et N lisent le caractère tapé (valable en AZERTY et en QWERTY) ; le jeu, lui, utilise les positions physiques des touches (ZQSD / WASD, Maj, Espace).

## GPS et marqueurs
Sur la grande carte, un **clic gauche** (sans déplacer la souris de plus de 4 px) place un marqueur violet. Un seul marqueur est actif : un nouveau clic le déplace. La fiche en haut à gauche donne la zone (nom, ou « Hors zone »), les coordonnées X / Z, la distance restante et le bouton **Supprimer le GPS**. Le marqueur est conservé quand on ferme puis rouvre la carte.

- **Itinéraire** : calculé sur le réseau de `roads.ts` (plus la rue de la ville) : routes, ponts et tunnels existants, avec une préférence pour l'autoroute. Seuls les passages « à pied » entre la position (ou la destination) et la route la plus proche, ainsi que les 40 m sans asphalte entre la rue de la ville et le réseau, sont hors route ; ils sont tracés en pointillés et vérifiés (pas d'eau, pas de pente raide, pas d'immeuble). Sinon le GPS l'indique (marqueur dans l'eau, hors du réseau, accès impraticable, aucune route) au lieu de tracer un faux trajet.
- **Mini-carte** : trajet violet, épingle sur la destination (ou flèche sur le bord quand elle est hors de vue), et sous la carte une flèche de direction qui tourne avec la caméra, avec la distance restante. « Arrivé » s'affiche à moins de 15 m.
- **Performances** : l'itinéraire n'est recalculé que si le joueur s'est déplacé de plus de 8 m (au plus 4 fois par seconde, 1 à 7 ms) ; le graphe routier est préparé au calme après le démarrage.
- `src/world/map/roadGraph.ts` : graphe et A* ; `src/world/map/navigation.ts` : état du GPS (marqueur, itinéraire, messages) partagé par les deux cartes ; `src/ui/gpsDraw.ts` : couleurs et épingle.

