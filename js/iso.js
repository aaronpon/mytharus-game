// Isometric projection constants & helpers.
export const TILE_W = 64;  // full diamond width
export const TILE_H = 32;  // full diamond height

// Grid (gx,gy float) -> world-space pixel (before camera offset).
export function gridToWorld(gx, gy) {
  return {
    x: (gx - gy) * (TILE_W / 2),
    y: (gx + gy) * (TILE_H / 2),
  };
}

// World-space pixel -> grid coords (float).
export function worldToGrid(wx, wy) {
  const a = wx / (TILE_W / 2);
  const b = wy / (TILE_H / 2);
  return {
    gx: (a + b) / 2,
    gy: (b - a) / 2,
  };
}

export class Camera {
  constructor() {
    this.x = 0;     // world-space pixel the camera is centered on
    this.y = 0;
    this.vw = 0;    // viewport size (css px)
    this.vh = 0;
    this.zoom = 1;
  }
  // center on a grid position
  follow(gx, gy) {
    const p = gridToWorld(gx, gy);
    this.x = p.x;
    this.y = p.y;
  }
  worldToScreen(wx, wy) {
    return {
      x: (wx - this.x) * this.zoom + this.vw / 2,
      y: (wy - this.y) * this.zoom + this.vh / 2,
    };
  }
  screenToWorld(sx, sy) {
    return {
      x: (sx - this.vw / 2) / this.zoom + this.x,
      y: (sy - this.vh / 2) / this.zoom + this.y,
    };
  }
}
