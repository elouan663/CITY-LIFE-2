import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';

await RAPIER.init();
new Game().start();
