export class Input {
  private keys = new Set<string>();
  constructor() {
    addEventListener('keydown', e => { this.keys.add(e.code); if (e.code === 'Space') e.preventDefault(); });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }
  // e.code désigne la position physique : KeyW = Z en AZERTY, W en QWERTY.
  down(code: string) { return this.keys.has(code); }
  axis(neg: string, pos: string) { return Number(this.down(pos)) - Number(this.down(neg)); }
}
