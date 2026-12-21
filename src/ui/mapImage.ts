// Chargement unique de l'image de fond (island-map.png), partagé par la mini-carte et la grande carte :
// l'image décodée occupe ~25 Mo, on ne veut pas la garder en double.
import mapUrl from '../world/map/island-map.png';
import meta from '../world/map/island-map.json';
import type { MapMeta } from './MapPainter';

export const mapMeta = meta as MapMeta;

let image: HTMLImageElement | undefined;
let ready = false;
const waiting = new Set<(img: HTMLImageElement) => void>();

/** Appelle `callback` dès que l'image est prête (tout de suite si elle l'est déjà). */
export function whenMapImage(callback: (img: HTMLImageElement) => void) {
  if (ready && image) { callback(image); return; }
  waiting.add(callback);
  if (image) return;
  image = new Image();
  image.decoding = 'async';
  image.onload = () => { ready = true; waiting.forEach(cb => cb(image!)); waiting.clear(); };
  image.src = mapUrl;
}
