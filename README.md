# CITY LIFE 2.0

Prérequis : Node.js 22 LTS (ou 20.19+).

    npm install
    npm run dev     # lance le jeu
    npm run build   # vérifie le code et construit dist/

## Organisation
- `src/core` : boucle de jeu, clavier, interface `System`
- `src/world` : ciel, lumière, ville, textures
- `src/entities` : joueur (puis voitures, PNJ)
- `src/camera` : caméra à la troisième personne

Pour ajouter une voiture, un PNJ ou une mission : créer une classe qui implémente `System`, puis l'ajouter à `this.systems` dans `Game.ts`.
Pour la grande carte : découper `city.ts` en quartiers chargés selon la position du joueur.
