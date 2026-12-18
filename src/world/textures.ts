import * as THREE from 'three';

/** Texture générée par code, en attendant de vraies textures PBR. */
export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, rx = 1, ry = 1) {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  draw(canvas.getContext('2d')!);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function grain(base: string, rx: number, ry: number) {
  return canvasTexture(256, 256, c => {
    c.fillStyle = base;
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 6000; i++) {
      c.fillStyle = i % 2 ? '#ffffff14' : '#00000024';
      c.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }
  }, rx, ry);
}

export function facade(wall: string, columns: number, floors: number) {
  return canvasTexture(columns * 64, floors * 64, c => {
    c.fillStyle = wall;
    c.fillRect(0, 0, columns * 64, floors * 64);
    for (let x = 0; x < columns; x++)
      for (let y = 0; y < floors; y++) {
        const g = c.createLinearGradient(0, y * 64, 0, y * 64 + 50);
        g.addColorStop(0, '#9fc0d6');
        g.addColorStop(1, '#263746');
        c.fillStyle = '#ddd8cc';
        c.fillRect(x * 64 + 12, y * 64 + 10, 40, 44);
        c.fillStyle = g;
        c.fillRect(x * 64 + 15, y * 64 + 13, 34, 38);
        c.fillStyle = '#ddd8cc';
        c.fillRect(x * 64 + 31, y * 64 + 13, 2, 38);
      }
  });
}
