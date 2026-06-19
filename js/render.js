import { TILE_W, TILE_H, gridToWorld } from "./iso.js";
import { T, CROPS } from "./world.js";
import { hash2 } from "./noise.js";

// ---- bright voxel palette (matches the reference art) ----
const PAL = {
  bg: "#1b6f3a",
  grassTop: ["#5fbf4a", "#58b945", "#63c24e"],
  grassGrid: "rgba(40,120,40,0.55)",
  waterTop: "#3f8ed6",
  waterTop2: "#4a99de",
  waterGrid: "rgba(30,90,150,0.5)",
  sandTop: "#d8c98a",
  dirtTop: "#9a7448",
  dirtGrid: "rgba(110,80,45,0.5)",
  tilledTop: "#7a5634",
  tilledWet: "#5b3d22",
  tilledGrid: "rgba(60,40,22,0.7)",
  // voxel face shading factors
};

// face shade: top brightest, left mid, right darkest
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = Math.min(255, Math.max(0, Math.round(r * f)));
  g = Math.min(255, Math.max(0, Math.round(g * f)));
  b = Math.min(255, Math.max(0, Math.round(b * f)));
  return `rgb(${r},${g},${b})`;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
  }

  resize(cam) {
    const w = window.innerWidth, h = window.innerHeight;
    this.canvas.width = w * this.dpr;
    this.canvas.height = h * this.dpr;
    cam.vw = w; cam.vh = h;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  // ---------- voxel box ----------
  // cx,cy = screen pos of the tile-top centre at GROUND level; H = pixel height; s = footprint scale (0..1)
  box(cx, cy, z, H, baseHex, s = 1) {
    const ctx = this.ctx;
    const hw = (TILE_W / 2) * z * s;
    const hh = (TILE_H / 2) * z * s;
    const h = H * z;
    // ground corners
    const T_ = [cx, cy - hh], R_ = [cx + hw, cy], B_ = [cx, cy + hh], L_ = [cx - hw, cy];
    // top corners
    const Tt = [cx, cy - hh - h], Rt = [cx + hw, cy - h], Bt = [cx, cy + hh - h], Lt = [cx - hw, cy - h];

    const top = shade(baseHex, 1.0);
    const left = shade(baseHex, 0.78);
    const right = shade(baseHex, 0.6);

    // left face
    ctx.fillStyle = left;
    ctx.beginPath();
    ctx.moveTo(L_[0], L_[1]); ctx.lineTo(B_[0], B_[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Lt[0], Lt[1]);
    ctx.closePath(); ctx.fill();
    // right face
    ctx.fillStyle = right;
    ctx.beginPath();
    ctx.moveTo(B_[0], B_[1]); ctx.lineTo(R_[0], R_[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]);
    ctx.closePath(); ctx.fill();
    // top face
    ctx.fillStyle = top;
    ctx.beginPath();
    ctx.moveTo(Tt[0], Tt[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Lt[0], Lt[1]);
    ctx.closePath(); ctx.fill();
  }

  // flat ground diamond + grid line
  flat(cx, cy, z, fill, grid, s = 1) {
    const ctx = this.ctx;
    const hw = (TILE_W / 2) * z * s, hh = (TILE_H / 2) * z * s;
    ctx.beginPath();
    ctx.moveTo(cx, cy - hh); ctx.lineTo(cx + hw, cy); ctx.lineTo(cx, cy + hh); ctx.lineTo(cx - hw, cy);
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    if (grid) { ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.stroke(); }
  }

  // ---------- main frame ----------
  draw(world, cam, player, env) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = PAL.bg;
    ctx.fillRect(0, 0, cam.vw, cam.vh);

    const z = cam.zoom;

    // visible grid bounds
    const corners = [
      cam.screenToWorld(0, 0), cam.screenToWorld(cam.vw, 0),
      cam.screenToWorld(0, cam.vh), cam.screenToWorld(cam.vw, cam.vh),
    ];
    let minGx = Infinity, maxGx = -Infinity, minGy = Infinity, maxGy = -Infinity;
    for (const c of corners) {
      const a = c.x / (TILE_W / 2), b = c.y / (TILE_H / 2);
      const gx = (a + b) / 2, gy = (b - a) / 2;
      minGx = Math.min(minGx, gx); maxGx = Math.max(maxGx, gx);
      minGy = Math.min(minGy, gy); maxGy = Math.max(maxGy, gy);
    }
    const x0 = Math.max(0, (minGx | 0) - 2), x1 = Math.min(world.w - 1, (maxGx | 0) + 2);
    const y0 = Math.max(0, (minGy | 0) - 2), y1 = Math.min(world.h - 1, (maxGy | 0) + 8);

    // ---- ground pass ----
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const i = world.idx(gx, gy);
        const t = world.ground[i];
        const wpt = gridToWorld(gx, gy);
        const s = cam.worldToScreen(wpt.x, wpt.y);
        const cx = Math.round(s.x), cy = Math.round(s.y);

        if (t === T.WATER) {
          const tint = ((gx + gy) & 1) ? PAL.waterTop : PAL.waterTop2;
          this.flat(cx, cy, z, tint, PAL.waterGrid);
        } else if (t === T.SAND) {
          this.flat(cx, cy, z, PAL.sandTop, PAL.grassGrid);
        } else if (t === T.DIRT) {
          this.flat(cx, cy, z, PAL.dirtTop, PAL.dirtGrid);
        } else if (t === T.TILLED) {
          const c = world.crops.get(i);
          this.flat(cx, cy, z, c && c.watered ? PAL.tilledWet : PAL.tilledTop, PAL.tilledGrid);
        } else {
          const v = (hash2(gx, gy, 1) * PAL.grassTop.length) | 0;
          this.flat(cx, cy, z, PAL.grassTop[v], PAL.grassGrid);
        }
      }
    }

    // ---- highlight targeted tile ----
    if (env.target && world.inBounds(env.target.x, env.target.y)) {
      const wpt = gridToWorld(env.target.x, env.target.y);
      const s = cam.worldToScreen(wpt.x, wpt.y);
      const hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
      ctx.strokeStyle = env.targetValid ? "rgba(255,255,255,0.95)" : "rgba(220,70,60,0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - hh); ctx.lineTo(s.x + hw, s.y); ctx.lineTo(s.x, s.y + hh); ctx.lineTo(s.x - hw, s.y);
      ctx.closePath(); ctx.stroke();
    }

    // ---- entity pass (depth-sorted) ----
    const ents = [];
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const i = world.idx(gx, gy);
        const p = world.props[i];
        if (p) ents.push({ d: gx + gy, gx, gy, kind: "prop", data: p });
        const cr = world.crops.get(i);
        if (cr) ents.push({ d: gx + gy + 0.1, gx, gy, kind: "crop", data: cr });
      }
    }
    ents.push({ d: world.bed.x + world.bed.y, gx: world.bed.x, gy: world.bed.y, kind: "bed" });
    ents.push({ d: world.bin.x + world.bin.y, gx: world.bin.x, gy: world.bin.y, kind: "bin" });
    ents.push({ d: player.gx + player.gy + 0.05, gx: player.gx, gy: player.gy, kind: "player" });

    ents.sort((a, b) => a.d - b.d);
    for (const e of ents) {
      const wpt = gridToWorld(e.gx, e.gy);
      const s = cam.worldToScreen(wpt.x, wpt.y);
      const cx = s.x, cy = s.y;
      if (e.kind === "prop") this._prop(cx, cy, z, e.data, e.gx, e.gy);
      else if (e.kind === "crop") this._crop(cx, cy, z, e.data);
      else if (e.kind === "bed") this._bed(cx, cy, z);
      else if (e.kind === "bin") this._bin(cx, cy, z);
      else if (e.kind === "player") this._player(cx, cy, z, player);
    }

    // ---- day/night ambient overlay ----
    const amb = env.ambient;
    if (amb.a > 0.001) {
      ctx.fillStyle = `rgba(${amb.r},${amb.g},${amb.b},${amb.a})`;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
    }
  }

  _shadow(cx, cy, z, rx) {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * z, rx * 0.5 * z, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  _prop(cx, cy, z, p, gx, gy) {
    if (p.type === "tree") {
      this._shadow(cx, cy, z, 11);
      // trunk
      this.box(cx, cy, z, 12, "#7a5230", 0.22);
      // stacked foliage cubes (voxel canopy)
      const greens = ["#57b23f", "#4ea53a"];
      this.box(cx, cy - 12 * z, z, 16, greens[gy & 1], 0.82);
      this.box(cx, cy - 26 * z, z, 12, greens[(gy + 1) & 1], 0.6);
    } else if (p.type === "rock") {
      this._shadow(cx, cy, z, 9);
      this.box(cx, cy, z, 8, "#9aa0a2", 0.55);
      this.box(cx - 5 * z, cy + 2 * z, z, 5, "#868c8e", 0.32);
    } else if (p.type === "bush") {
      this._shadow(cx, cy, z, 8);
      this.box(cx, cy, z, 7, "#3f9a34", 0.6);
      if (p.berries) {
        const ctx = this.ctx;
        ctx.fillStyle = "#d23b32";
        for (let b = 0; b < 4; b++) {
          const a = b * 1.6;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(a) * 5 * z, cy - 6 * z + Math.sin(a) * 3 * z, 1.6 * z, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  _crop(cx, cy, z, c) {
    const def = CROPS[c.crop];
    const frac = c.stage / (def.stages - 1);
    const ripe = c.stage >= def.stages - 1;
    const h = 3 + frac * 12;
    this.box(cx, cy, z, h, "#4ea53a", 0.34);
    if (ripe) this.box(cx, cy - h * z, z, 5, def.color, 0.3);
  }

  _bed(cx, cy, z) {
    this._shadow(cx, cy, z, 14);
    this.box(cx, cy, z, 5, "#7a4f33", 0.9);        // frame
    this.box(cx, cy - 5 * z, z, 4, "#c23b3b", 0.78); // red mattress
    // pillow
    this.box(cx - 9 * z, cy - 9 * z, z, 4, "#e6e2d2", 0.32);
  }

  _bin(cx, cy, z) {
    this._shadow(cx, cy, z, 11);
    this.box(cx, cy, z, 16, "#8a5e34", 0.7);
    this.box(cx, cy - 16 * z, z, 3, "#a8763f", 0.7); // rim
  }

  _player(cx, cy, z, pl) {
    const bob = pl.moving ? Math.abs(Math.sin(pl.animT * 9)) * 2 * z : 0;
    this._shadow(cx, cy, z, 7);
    const by = cy - bob;
    // legs/body voxel
    this.box(cx, by, z, 9, "#2e3550", 0.34);   // dark trousers/body
    this.box(cx, by - 9 * z, z, 7, "#3d6cc0", 0.34); // blue jacket
    // head
    this.box(cx, by - 16 * z, z, 7, "#e0b48a", 0.34); // skin
    // hair / cap (yellow like reference)
    this.box(cx, by - 23 * z, z, 3, "#e8c33a", 0.34);
    // facing tick (eyes) on the top-front of the head
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(20,20,20,0.85)";
    const ey = by - 14 * z;
    if (pl.facing === 0) { ctx.fillRect(cx - 3 * z, ey, 1.6 * z, 1.6 * z); ctx.fillRect(cx + 1.5 * z, ey, 1.6 * z, 1.6 * z); }
    else if (pl.facing === 1) ctx.fillRect(cx - 4 * z, ey, 1.6 * z, 1.6 * z);
    else if (pl.facing === 2) ctx.fillRect(cx + 2.5 * z, ey, 1.6 * z, 1.6 * z);
  }
}
