import { TILE_W, TILE_H, gridToWorld } from "./iso.js";
import { T, CROPS } from "./world.js";
import { hash2 } from "./noise.js";

// ---- bright voxel palette ----
const PAL = {
  bg: "#2b8a4a",
  grassTop: ["#5cbd47", "#54b441", "#63c451", "#4fae3d"],
  grassGrid: "rgba(38,110,40,0.45)",
  tuft: ["#3f9a34", "#6fce58"],
  flower: ["#e8d24a", "#e87ab0", "#dfe3ec", "#c98ce0"],
  waterTop: "#3f93dd",
  waterDeep: "#2f7ec7",
  waterShore: "#6fb6e8",
  waterGrid: "rgba(28,86,150,0.4)",
  sandTop: "#dccd8c",
  dirtTop: "#9a7448",
  dirtGrid: "rgba(110,80,45,0.45)",
  tilledTop: "#7a5634",
  tilledWet: "#553a20",
  tilledGrid: "rgba(60,40,22,0.65)",
};

// face shading with a warm-top / cool-shadow tint for a richer voxel look
function face(hex, which) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (which === "top") { r += 8; g += 10; }                 // warm, bright
  else if (which === "left") { r *= 0.8; g *= 0.82; b *= 0.9; }   // cool mid
  else { r *= 0.6; g *= 0.62; b *= 0.72; }                  // cool dark
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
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
  box(cx, cy, z, H, baseHex, s = 1, edge = false) {
    const ctx = this.ctx;
    const hw = (TILE_W / 2) * z * s, hh = (TILE_H / 2) * z * s, h = H * z;
    const Tt = [cx, cy - hh - h], Rt = [cx + hw, cy - h], Bt = [cx, cy + hh - h], Lt = [cx - hw, cy - h];
    const B_ = [cx, cy + hh], R_ = [cx + hw, cy], L_ = [cx - hw, cy];

    ctx.fillStyle = face(baseHex, "left");
    ctx.beginPath();
    ctx.moveTo(L_[0], L_[1]); ctx.lineTo(B_[0], B_[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Lt[0], Lt[1]);
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = face(baseHex, "right");
    ctx.beginPath();
    ctx.moveTo(B_[0], B_[1]); ctx.lineTo(R_[0], R_[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]);
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = face(baseHex, "top");
    ctx.beginPath();
    ctx.moveTo(Tt[0], Tt[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Lt[0], Lt[1]);
    ctx.closePath(); ctx.fill();

    if (edge) { // crisp voxel silhouette
      ctx.strokeStyle = "rgba(20,40,20,0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(L_[0], L_[1]); ctx.lineTo(B_[0], B_[1]); ctx.lineTo(R_[0], R_[1]);
      ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Tt[0], Tt[1]); ctx.lineTo(Lt[0], Lt[1]);
      ctx.closePath(); ctx.stroke();
    }
  }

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
    const shimmer = (env.timeMin || 0) * 0.6;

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
          // lighter near shore, deeper inland; gentle shimmer
          const shore = !world.isWater(gx + 1, gy) || !world.isWater(gx - 1, gy) ||
                        !world.isWater(gx, gy + 1) || !world.isWater(gx, gy - 1);
          const lift = Math.sin(shimmer + gx * 0.8 + gy * 0.6) > 0.6;
          this.flat(cx, cy, z, shore ? PAL.waterShore : (lift ? PAL.waterTop : PAL.waterDeep), PAL.waterGrid);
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
          this._detail(cx, cy, z, gx, gy); // grass tufts / flowers
        }
      }
    }

    // (floor tile highlight removed — actions read clearly from the swing + FX)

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
      let cx = s.x; const cy = s.y;
      if (e.kind === "prop") {
        if (e.data.shakeT > 0) cx += Math.sin(e.data.shakeT * 60) * 2 * z; // hit shake
        this._prop(cx, cy, z, e.data, e.gx, e.gy);
      }
      else if (e.kind === "crop") this._crop(cx, cy, z, e.data);
      else if (e.kind === "bed") this._bed(cx, cy, z);
      else if (e.kind === "bin") this._bin(cx, cy, z);
      else if (e.kind === "player") this._player(cx, cy, z, player);
    }

    // ---- particles (wood chips / stone / harvest) ----
    if (env.particles) {
      for (const p of env.particles) {
        const s = cam.worldToScreen(p.wx, p.wy);
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.max));
        ctx.fillStyle = p.color;
        const sz = p.size * z;
        ctx.fillRect(s.x - sz / 2, s.y - p.z * z - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
    }

    // ---- day/night ambient overlay ----
    const amb = env.ambient;
    if (amb.a > 0.001) {
      ctx.fillStyle = `rgba(${amb.r},${amb.g},${amb.b},${amb.a})`;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
    }
  }

  _detail(cx, cy, z, gx, gy) {
    const r = hash2(gx, gy, 555);
    if (r > 0.82) { // grass tuft
      const ctx = this.ctx;
      ctx.strokeStyle = PAL.tuft[(r * 10 | 0) & 1];
      ctx.lineWidth = Math.max(1, z);
      for (let k = -1; k <= 1; k++) {
        const ox = (cx) + k * 3 * z + (hash2(gx, gy, k + 9) - 0.5) * 4 * z;
        ctx.beginPath();
        ctx.moveTo(ox, cy + 2 * z);
        ctx.lineTo(ox + (hash2(gx, gy, k) - 0.5) * 3 * z, cy - 4 * z);
        ctx.stroke();
      }
    } else if (r < 0.05) { // flower
      const ctx = this.ctx;
      ctx.fillStyle = PAL.flower[(r * 80 | 0) % PAL.flower.length];
      ctx.beginPath();
      ctx.arc(cx, cy - 3 * z, 1.8 * z, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#3f9a34";
      ctx.fillRect(cx - 0.5 * z, cy - 3 * z, z, 4 * z);
    }
  }

  _shadow(cx, cy, z, rx) {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.16)";
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * z, rx * 0.5 * z, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  _prop(cx, cy, z, p, gx, gy) {
    if (p.type === "tree") {
      this._shadow(cx, cy, z, 12);
      this.box(cx, cy, z, 13, "#6e4a28", 0.2, true); // trunk
      // fuller rounded canopy from offset cubes + a highlight clump
      const a = ["#54b441", "#4aa53a"][gy & 1], b = ["#62c850", "#57bd45"][gx & 1];
      this.box(cx, cy - 11 * z, z, 14, a, 0.86, true);
      this.box(cx - 6 * z, cy - 16 * z, z, 11, b, 0.5, true);
      this.box(cx + 6 * z, cy - 15 * z, z, 11, a, 0.5, true);
      this.box(cx, cy - 24 * z, z, 12, b, 0.62, true);
      this.box(cx - 2 * z, cy - 33 * z, z, 7, "#6fce58", 0.36, true); // sun highlight
    } else if (p.type === "rock") {
      this._shadow(cx, cy, z, 10);
      this.box(cx, cy, z, 9, "#9aa0a2", 0.58, true);
      this.box(cx - 5 * z, cy + 2 * z, z, 5, "#868c8e", 0.3, true);
      this.box(cx + 4 * z, cy + 1 * z, z, 4, "#aeb4b5", 0.26, true);
    } else if (p.type === "bush") {
      this._shadow(cx, cy, z, 8);
      this.box(cx, cy, z, 8, "#3f9a34", 0.62, true);
      this.box(cx - 3 * z, cy - 4 * z, z, 5, "#4fae3d", 0.4, true);
      if (p.berries) {
        const ctx = this.ctx;
        ctx.fillStyle = "#d23b32";
        for (let bi = 0; bi < 4; bi++) {
          const ang = bi * 1.6;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(ang) * 5 * z, cy - 7 * z + Math.sin(ang) * 3 * z, 1.7 * z, 0, Math.PI * 2);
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
    this.box(cx, cy, z, h, "#4ea53a", 0.34, true);
    this.box(cx, cy - h * z, z, 3, "#6fce58", 0.3); // leafy top
    if (ripe) this.box(cx, cy - (h + 2) * z, z, 5, def.color, 0.34, true);
  }

  _bed(cx, cy, z) {
    this._shadow(cx, cy, z, 15);
    this.box(cx, cy, z, 5, "#7a4f33", 0.92, true);
    this.box(cx, cy - 5 * z, z, 4, "#c23b3b", 0.8);
    this.box(cx - 9 * z, cy - 9 * z, z, 4, "#e6e2d2", 0.32, true);
  }

  _bin(cx, cy, z) {
    this._shadow(cx, cy, z, 12);
    this.box(cx, cy, z, 16, "#8a5e34", 0.72, true);
    this.box(cx, cy - 16 * z, z, 3, "#a8763f", 0.72, true);
  }

  _player(cx, cy, z, pl) {
    const bob = pl.moving ? Math.abs(Math.sin(pl.animT * 9)) * 2 * z : 0;
    this._shadow(cx, cy, z, 7);
    const by = cy - bob;
    this.box(cx, by, z, 9, "#2e3550", 0.34, true);       // trousers
    this.box(cx, by - 9 * z, z, 7, "#3d6cc0", 0.34, true); // jacket
    this.box(cx, by - 16 * z, z, 7, "#e0b48a", 0.34, true); // head
    this.box(cx, by - 23 * z, z, 3, "#e8c33a", 0.34, true); // hair

    // face
    this._face(cx, by, z, pl.facing);

    // ---- held tool / item in hand (animated while swinging, static when idle) ----
    const side = pl.facing === 1 ? -1 : 1;
    const hx = cx + side * 5 * z, hy = by - 9 * z;
    if (pl.swingT > 0 && pl.swingTool) {
      const prog = 1 - pl.swingT / pl.swingMax;
      const ang = -1.1 + Math.sin(prog * Math.PI) * 2.0; // wind-up -> strike
      this._heldTool(hx, hy, z, pl.swingTool, side * ang);
    } else if (pl.equip) {
      if (pl.equip.kind === "item") this._heldItem(hx, hy, z, pl.equip.color);
      else if (pl.equip.tool && pl.equip.tool !== "hand") this._heldTool(hx, hy, z, pl.equip.tool, side * 0.5);
    }
  }

  _face(cx, by, z, facing) {
    const ctx = this.ctx;
    if (facing === 3) return;                 // facing away — back of head
    const fy = by - 14.5 * z;
    const ox = facing === 1 ? -1.4 * z : facing === 2 ? 1.4 * z : 0;
    const eye = (ex) => {
      ctx.fillStyle = "#fbf6ee";
      ctx.fillRect(cx + ex - 1.5 * z, fy - 1.5 * z, 3 * z, 3 * z);
      ctx.fillStyle = "#26303a";
      const pp = facing === 1 ? -0.7 * z : facing === 2 ? 0.7 * z : 0;
      ctx.fillRect(cx + ex + pp - 0.8 * z, fy - 0.3 * z, 1.7 * z, 1.8 * z);
    };
    if (facing === 0) { eye(-3.2 * z); eye(3.2 * z); }
    else if (facing === 1) { eye(ox - 2.6 * z); eye(ox + 1.6 * z); }
    else { eye(ox - 1.6 * z); eye(ox + 2.6 * z); }
    // eyebrows
    ctx.strokeStyle = "#7a5a32"; ctx.lineWidth = Math.max(1, 1.1 * z); ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx + ox - 4 * z, fy - 2.6 * z); ctx.lineTo(cx + ox - 1.4 * z, fy - 3.0 * z);
    ctx.moveTo(cx + ox + 1.4 * z, fy - 3.0 * z); ctx.lineTo(cx + ox + 4 * z, fy - 2.6 * z);
    ctx.stroke();
    // smile
    ctx.strokeStyle = "#8a4a3a"; ctx.lineWidth = Math.max(1, 1.2 * z);
    ctx.beginPath();
    ctx.moveTo(cx + ox - 1.8 * z, fy + 3.4 * z);
    ctx.quadraticCurveTo(cx + ox, fy + 4.8 * z, cx + ox + 1.8 * z, fy + 3.4 * z);
    ctx.stroke();
    // cheeks
    ctx.fillStyle = "rgba(228,120,120,0.32)";
    ctx.beginPath();
    ctx.arc(cx + ox - 4 * z, fy + 2.2 * z, 1.3 * z, 0, Math.PI * 2);
    ctx.arc(cx + ox + 4 * z, fy + 2.2 * z, 1.3 * z, 0, Math.PI * 2);
    ctx.fill();
  }

  _heldTool(ox, oy, z, tool, angle) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(angle);
    const len = 15 * z;
    if (tool === "can") {
      ctx.fillStyle = "#8aa0b2"; ctx.fillRect(-4 * z, -9 * z, 9 * z, 9 * z);
      ctx.fillStyle = "#9fb3c4"; ctx.fillRect(4 * z, -8 * z, 6 * z, 2.2 * z);
      ctx.strokeStyle = "rgba(20,40,40,0.3)"; ctx.lineWidth = 1; ctx.strokeRect(-4 * z, -9 * z, 9 * z, 9 * z);
      ctx.restore(); return;
    }
    if (tool === "seed") {
      ctx.fillStyle = "#6e4a28"; ctx.beginPath(); ctx.arc(0, -4 * z, 4.6 * z, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#6fce58"; ctx.fillRect(-1.4 * z, -9 * z, 2.8 * z, 3 * z);
      ctx.restore(); return;
    }
    ctx.strokeStyle = "#6e4a28"; ctx.lineWidth = 3 * z;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len); ctx.stroke();
    if (tool === "axe") {
      ctx.fillStyle = "#cfd3d6";
      ctx.beginPath();
      ctx.moveTo(0, -len); ctx.lineTo(7 * z, -len + 1.5 * z); ctx.lineTo(7 * z, -len + 8 * z); ctx.lineTo(0, -len + 6.5 * z);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(20,40,40,0.3)"; ctx.lineWidth = 1; ctx.stroke();
    } else if (tool === "pick") {
      ctx.strokeStyle = "#cfd3d6"; ctx.lineWidth = 3 * z;
      ctx.beginPath(); ctx.moveTo(-7 * z, -len + 4 * z); ctx.quadraticCurveTo(0, -len - 1.5 * z, 7 * z, -len + 4 * z); ctx.stroke();
    } else { // hoe / generic blade
      ctx.fillStyle = "#cfd3d6";
      ctx.fillRect(-1.4 * z, -len, 7 * z, 3.2 * z);
    }
    ctx.restore();
  }

  // a voxel cube carried at the side (bigger than before, but clear of the face)
  _heldItem(ox, oy, z, color) {
    this.box(ox + 2 * z, oy + 6 * z, z, 6, color, 0.26, true);
  }
}
