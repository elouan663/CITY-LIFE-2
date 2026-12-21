import { defineConfig } from 'vite';
// Limite d'avertissement relevée : le moteur physique (Rapier, en WebAssembly) et le code du jeu pèsent ensemble environ 3 Mo.
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 3500 } });
