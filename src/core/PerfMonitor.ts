import type { WebGLRenderer } from 'three';

export class PerfMonitor {
  private frames = 0;
  private time = 0;
  private el = document.getElementById('perf')!;

  update(dt: number, renderer: WebGLRenderer, tiles: number) {
    this.frames++;
    this.time += dt;
    if (this.time < 0.5) return;
    const { calls, triangles } = renderer.info.render;
    this.el.textContent = `${Math.round(this.frames / this.time)} FPS · ${calls} appels de dessin · ${Math.round(triangles / 1000)} k triangles · ${tiles} tuiles`;
    this.frames = this.time = 0;
  }
}
