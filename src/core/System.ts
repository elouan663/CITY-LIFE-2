/** Tout élément animé (voitures, PNJ, missions...) implémente cette interface. */
export interface System {
  update(dt: number): void;
}
