// World scenery: trees, rocks, plants and small props, sculpted once and baked to sprites.
//
// Two building blocks share one light (from the upper LEFT: top > left face > right face):
//   - Vox:  a small voxel grid (foliage, trunks, cacti, mushrooms) with per-cluster light and AO
//   - mesh: flat-shaded low-poly solids (rocks, ore nuggets, stumps, barrels)
// Everything here paints at "css px at zoom z" around an anchor on the tile centre, the same
// convention render.js uses, so a painter works on the live canvas too when no offscreen exists.
import { TILE_W, TILE_H } from "./iso.js?v=78";
import { hash2 } from "./noise.js?v=78";

const HW = TILE_W / 2, HH = TILE_H / 2;

function makeCanvas(w, h) {
  if (typeof document !== "undefined" && document.createElement) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
  }
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  return null;
}

// ---------- sprite cache ----------
// One canvas per key. A sprite is baked at the exact device scale it is shown at, so it blits 1:1.
// While the zoom is changing the old bake is drawn scaled; once the zoom settles, stale sprites are
// re-baked a few at a time so a pinch or wheel never stalls a frame.
const MAX_PX = 12e6;        // ~48 MB of RGBA, evicting least-recently-drawn first
const MAX_SCALE = 4;        // beyond this the art is upscaled (nobody can see the difference)
const SETTLE_MS = 140, REBAKE_MS = 4;
const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class SpriteCache {
  constructor() { this.map = new Map(); this.px = 0; this.frame = 0; this.stamp = -1; this.scale = 0; this.scaleAt = 0; this.spent = 0; this.t = 0; }

  // call with the frame clock; cheap and idempotent within a frame
  tick(stamp, scale) {
    if (stamp === this.stamp && scale === this.scale) return;
    this.stamp = stamp; this.frame++; this.spent = 0; this.t = nowMs();
    if (scale !== this.scale) { this.scale = scale; this.scaleAt = this.t; }
  }

  // l/t/r/b: art bounds around the anchor in px at zoom 1. paint(ctx, x, y, z) draws the art.
  get(key, z, dpr, l, t, r, b, paint) {
    let e = this.map.get(key);
    const want = Math.min(MAX_SCALE, z * dpr);
    if (e !== undefined && (e === null || e.s === want)) { if (e) e.used = this.frame; return e; }
    if (e && (this.t - this.scaleAt < SETTLE_MS || this.spent > REBAKE_MS)) { e.used = this.frame; return e; }
    const t0 = nowMs();
    const ax = Math.ceil(l * want) + 2, ay = Math.ceil(t * want) + 2;
    const w = ax + Math.ceil(r * want) + 2, h = ay + Math.ceil(b * want) + 2;
    const c = makeCanvas(w, h), g = c && c.getContext("2d");
    if (!g) { this.map.set(key, null); return null; }
    g.scale(dpr, dpr);
    paint(g, ax / dpr, ay / dpr, want / dpr);
    if (e) this.px -= e.w * e.h;
    e = { c, s: want, ax, ay, w, h, used: this.frame };
    this.map.set(key, e); this.px += w * h;
    if (this.px > MAX_PX) this.evict();
    this.spent += nowMs() - t0;
    return e;
  }

  evict() {
    const old = [...this.map].filter(([, e]) => e && e.used < this.frame - 1).sort((a, b) => a[1].used - b[1].used);
    for (const [k, e] of old) { if (this.px < MAX_PX * 0.75) break; this.map.delete(k); this.px -= e.w * e.h; }
  }
}

// ---------- colour ----------
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const css = (r, g, b) => `rgb(${clamp(Math.round(r), 0, 255)},${clamp(Math.round(g), 0, 255)},${clamp(Math.round(b), 0, 255)})`;
// dark -> light stops, sampled into 24 css strings
const RAMP_N = 24;
function ramp(...stops) {
  const cs = stops.map(rgb), out = [];
  for (let i = 0; i < RAMP_N; i++) {
    const t = (i / (RAMP_N - 1)) * (cs.length - 1), k = Math.min(cs.length - 2, t | 0), f = t - k;
    out.push(css(...[0, 1, 2].map((c) => cs[k][c] + (cs[k + 1][c] - cs[k][c]) * f)));
  }
  return out;
}
const tone = (rp, t) => rp[clamp(Math.round(t * (RAMP_N - 1)), 0, RAMP_N - 1)];
// shade a solid colour by a light level (1 = as authored): warm highlights, cool shadows
function lit(c, f) {
  const d = f - 1;
  return d >= 0 ? css(c[0] * f + 14 * d, c[1] * f + 9 * d, c[2] * (1 + d * 0.7)) : css(c[0] * f, c[1] * (f + 0.03), c[2] * (1 + d * 0.72) - d * 14);
}

// foliage + bark ramps (deep cool shade -> sunlit)
const LEAF = [
  ["#174a35", "#21683a", "#358c3d", "#55ad43", "#86cb50", "#b9e368"], // oak green
  ["#1a4a30", "#2a6e35", "#459238", "#6bb03e", "#9ccc4d", "#cde56c"], // warm lime
  ["#13443a", "#1c6040", "#2b8145", "#46a14c", "#74c05a", "#a8dc74"], // cool emerald
].map((s) => ramp(...s));
const POPLAR = [
  ["#12403a", "#1a5a3f", "#277644", "#3f9449", "#67b254", "#9bd06c"],
  ["#154237", "#205f3b", "#318040", "#4d9d45", "#79b950", "#abd568"],
  ["#103c3a", "#175243", "#226d49", "#378b50", "#5ca85d", "#8dc877"],
].map((s) => ramp(...s));
const DARKLEAF = [
  ["#10262a", "#1a3630", "#264c37", "#38653f", "#547f49", "#769b57"],
  ["#14262f", "#1f3839", "#2d4e43", "#40654b", "#5c7f55", "#7d9862"],
].map((s) => ramp(...s));
const PINE = ramp("#0f3230", "#174738", "#205e42", "#2e764c", "#468f5a", "#6aa972");
const SNOW = ramp("#7f9cc4", "#a3bcdc", "#c6d8ec", "#deeaf6", "#f1f7fc", "#ffffff");
const BARK = ramp("#2a1a16", "#432a1c", "#5f3e25", "#7b5431", "#976c40", "#b58850");
const DARKBARK = ramp("#150f10", "#221817", "#33241d", "#463226", "#5b4330", "#73573e");
const CHAR = ramp("#120e12", "#1e181b", "#2c2425", "#3d3230", "#51433d", "#69574c");
const CACTUS = ramp("#174438", "#20603d", "#2f7f42", "#489c4a", "#6fb957", "#a3d474");
const PETAL = ramp("#a84c82", "#d470a4", "#f09cc4", "#ffd0e4");
const BERRY = ramp("#7a1420", "#b82230", "#e2403c", "#ff7a62");
const CAPRED = ramp("#6b1420", "#97202a", "#c43431", "#e2533f", "#f58058");
const CAPVIO = ramp("#3c2050", "#573070", "#77478f", "#9763ae", "#ba8acb");
const CAPTAN = ramp("#5a3520", "#7d4d2a", "#a46c3a", "#c68e51", "#e2b478");
const STEM = ramp("#8d8272", "#b3a893", "#d6cbb4", "#efe6d2", "#fffaea");
const SPOT = ramp("#c9b8a8", "#f4ecdc", "#ffffff");

// ---------- voxel sculptor ----------
const U = 0.092;                       // voxel edge in tiles
const VW = HW * U, VH = HH * U, VZ = 3.45; // half-width, half-height, rise per voxel (px at zoom 1)
const LX = -0.46, LY = 0.32, LZ = 0.83; // direction TO the light (grid x, grid y, up)

class Vox {
  constructor(n, nz) { this.n = n; this.nz = nz; this.c = (n - 1) / 2; this.m = new Uint8Array(n * n * nz); this.t = new Float32Array(n * n * nz); this.mats = [null]; }
  mat(rp) { let i = this.mats.indexOf(rp); if (i < 0) { i = this.mats.length; this.mats.push(rp); } return i; }
  at(x, y, z) { return x < 0 || y < 0 || z < 0 || x >= this.n || y >= this.n || z >= this.nz ? 0 : this.m[(z * this.n + y) * this.n + x]; }
  // x,y are offsets from the tile centre in voxels
  put(x, y, z, m, t) {
    const i = Math.round(x + this.c), j = Math.round(y + this.c), k = Math.round(z);
    if (i < 0 || j < 0 || k < 0 || i >= this.n || j >= this.n || k >= this.nz) return;
    const q = (k * this.n + j) * this.n + i; this.m[q] = m; this.t[q] = t;
  }
  // a leafy cluster: an ellipsoid lit as a rounded mass, with a ragged rim
  blob(x, y, z, rx, rz, m, seed, base = 0.5, amp = 0.34, rag = 0.3, over = true) {
    for (let k = Math.floor(z - rz); k <= z + rz; k++) for (let j = Math.floor(y - rx); j <= y + rx; j++) for (let i = Math.floor(x - rx); i <= x + rx; i++) {
      const dx = (i - x) / rx, dy = (j - y) / rx, dz = (k - z) / rz, d = dx * dx + dy * dy + dz * dz;
      const h = hash2(i + 40, j + 40, seed + k * 7);
      if (d > 1 - rag * h) continue;
      if (!over && this.at(Math.round(i + this.c), Math.round(j + this.c), k)) continue;
      this.put(i, j, k, m, base + amp * (dx * LX + dy * LY + dz * LZ) + (h - 0.5) * 0.13);
    }
  }
  paint(g, X, Y, z, l = null) {
    const { n, nz, c } = this, a = VW * z, b = VH * z, e = VZ * z;
    g.lineJoin = "round"; g.lineWidth = Math.max(0.5, 0.35 * z);
    const quad = (x1, y1, x2, y2, x3, y3, x4, y4, col) => {
      g.fillStyle = col; g.strokeStyle = col; // the thin same-colour stroke closes anti-aliasing seams
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.lineTo(x3, y3); g.lineTo(x4, y4); g.closePath(); g.fill(); g.stroke();
    };
    for (let k = 0; k < nz; k++) for (let s = 0; s <= 2 * (n - 1); s++) for (let i = Math.max(0, s - n + 1); i <= Math.min(n - 1, s); i++) {
      const j = s - i, m = this.at(i, j, k); if (!m) continue;
      const top = !this.at(i, j, k + 1), left = !this.at(i, j + 1, k), right = !this.at(i + 1, j, k);
      if (!top && !left && !right) continue;
      const rp = this.mats[m], t = this.t[(k * n + j) * n + i];
      const x = X + (i - j) * a, y = Y + (i + j - 2 * c) * b - k * e;
      if (left) { // a neighbour overhanging this face shades it
        const ao = (this.at(i, j + 1, k + 1) ? 0.13 : 0) + (this.at(i - 1, j + 1, k) ? 0.05 : 0);
        quad(x - a, y, x, y + b, x, y + b - e, x - a, y - e, tone(rp, t - 0.05 - ao));
      }
      if (right) {
        const ao = (this.at(i + 1, j, k + 1) ? 0.11 : 0) + (this.at(i + 1, j - 1, k) ? 0.04 : 0);
        quad(x, y + b, x + a, y, x + a, y - e, x, y + b - e, tone(rp, t - 0.24 - ao));
      }
      if (top) {
        let ao = 0; // taller voxels behind-left/behind-right cast a little occlusion
        if (this.at(i - 1, j, k + 1)) ao += 0.09; if (this.at(i, j - 1, k + 1)) ao += 0.06;
        if (this.at(i + 1, j, k + 1)) ao += 0.05; if (this.at(i, j + 1, k + 1)) ao += 0.05;
        const tp = l && l(i, j, k) ? SNOW : rp;
        quad(x - a, y - e, x, y - b - e, x + a, y - e, x, y + b - e, tone(tp, (tp === SNOW ? 0.86 : t + 0.16) - ao));
      }
    }
  }
}

// a round-ish trunk with flared roots; returns nothing, writes voxels 0..h
function trunk(v, m, h, seed, { r = 1, lean = 0, leanY = 0, flare = true, base = 0.5 } = {}) {
  const at = (k) => { const t = (k / h) * (k / h); return [lean * t, leanY * t]; };
  for (let k = 0; k <= h; k++) {
    const [ox, oy] = at(k), R = r + (flare && k === 0 ? 0.75 : 0);
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
      const lim = flare && k === 0 ? (i === 0 || j === 0 ? R + 0.3 : R) : R;
      if (Math.abs(i) > lim || Math.abs(j) > lim || (r > 1.4 && Math.abs(i) + Math.abs(j) > r * 1.7)) continue;
      if (k === 0 && flare && Math.abs(i) + Math.abs(j) > 2) continue;
      const streak = hash2(i + 9, j + 9, seed) * 0.2 + hash2(i + 9, j + 9, seed + (k >> 1) * 5) * 0.12;
      v.put(i + ox, j + oy, k, m, base - 0.14 + streak + 0.12 * (k / h) - (k === 0 ? 0.05 : 0));
    }
  }
  return at(h);
}
// a branch: a voxel line with a rising end
function limb(v, m, x, y, z, dx, dy, dz, len, t = 0.45) {
  for (let i = 0; i <= len; i++) v.put(x + dx * i, y + dy * i, z + dz * i, m, t + (i / len) * 0.1);
}

const TREE_SEEDS = 5;
const seedOf = (gx, gy, n, s) => (hash2(gx, gy, s) * n) | 0;

function oak(seed) { // round, billowy crown
  const v = new Vox(15, 20), h = (a) => hash2(seed, a, 611), big = h(1);
  const bark = v.mat(BARK), leaf = v.mat(LEAF[seed % 3]), th = 3 + (seed % 2);
  trunk(v, bark, th + 3, seed);
  limb(v, bark, 1, 0, th - 1, 1, 0, 1, 2); limb(v, bark, 0, 1, th - 1, 0, 1, 1, 2);
  const cz = th + 4.3, R = 4.4 + big * 0.5;
  v.blob(0, 0, cz, R, 3.6, leaf, seed + 3, 0.34, 0.3);
  const ring = 5 + (seed % 2), a0 = h(2) * 6.28;
  for (let i = 0; i < ring; i++) {
    const a = a0 + (i / ring) * 6.283, d = R - 1.5 + hash2(seed, i, 612) * 0.6;
    v.blob(Math.cos(a) * d, Math.sin(a) * d, cz - 0.9 + hash2(seed, i, 613) * 2, 2.5 + hash2(seed, i, 614) * 0.5, 2.3, leaf, seed + i * 11, 0.46, 0.36);
  }
  v.blob(-0.6, 0.2, cz + 3.1, 2.9, 2.4, leaf, seed + 70, 0.56, 0.36);
  if (seed % 3) v.blob(1.6, -1.2, cz + 2.7, 2.1, 1.9, leaf, seed + 90, 0.5, 0.36);
  return v;
}
function poplar(seed) { // tall, tapering, stepped tiers
  const v = new Vox(13, 24), bark = v.mat(BARK), leaf = v.mat(POPLAR[seed % 3]), th = 3 + (seed % 2);
  trunk(v, bark, th + 6, seed);
  const tiers = 4, R0 = 4.1 + hash2(seed, 1, 621) * 0.5;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1), R = R0 * (1 - f * 0.6), z = th + 1.6 + t * 3.1;
    v.blob((hash2(seed, t, 622) - 0.5) * 0.8, (hash2(seed, t, 623) - 0.5) * 0.8, z + 0.5, R, 2.5, leaf, seed + t * 13, 0.42 + f * 0.1, 0.4, 0.34);
  }
  v.put(0, 0, th + 14, leaf, 0.85); v.put(0, 0, th + 13, leaf, 0.75);
  return v;
}
function broad(seed) { // low, wide umbrella
  const v = new Vox(17, 16), bark = v.mat(BARK), leaf = v.mat(LEAF[(seed + 1) % 3]), th = 3;
  trunk(v, bark, th + 2, seed);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) limb(v, bark, dx, dy, th - 1, dx, dy, 0.8, 3);
  const cz = th + 3.4;
  v.blob(0, 0, cz, 5.2, 2.5, leaf, seed + 3, 0.34, 0.3);
  const ring = 6, a0 = hash2(seed, 2, 631) * 6.28;
  for (let i = 0; i < ring; i++) {
    const a = a0 + (i / ring) * 6.283, d = 3.5 + hash2(seed, i, 632) * 0.6;
    v.blob(Math.cos(a) * d, Math.sin(a) * d, cz - 0.3 + hash2(seed, i, 633) * 1.2, 2.5 + hash2(seed, i, 634) * 0.4, 2.1, leaf, seed + i * 11, 0.46, 0.36);
  }
  v.blob(-0.8, 0.4, cz + 2, 3, 1.8, leaf, seed + 50, 0.56, 0.34);
  v.blob(1.9, -1.1, cz + 1.7, 2.1, 1.6, leaf, seed + 60, 0.52, 0.34);
  return v;
}
function spruce(seed, variant) { // stacked skirts of boughs, each with snow lying along its rim
  const s = 0.88 + hash2(seed, variant, 641) * 0.3, v = new Vox(15, 24);
  const bark = v.mat(DARKBARK), leaf = v.mat(PINE), sm = v.mat(SNOW), th = 1 + (variant % 2), step = 3, tiers = 4, R0 = 5.1 * s;
  trunk(v, bark, th + 3, seed, { r: 0.6, flare: false });
  for (let q = 0; q < tiers; q++) for (let k = 0; k < step + 1; k++) { // skirts overlap by one layer
    const R = R0 * (1 - q / (tiers + 0.35)) * (1 - k * 0.2) + 0.25, z = th + q * step + k;
    for (let j = -7; j <= 7; j++) for (let i = -7; i <= 7; i++) {
      const d = Math.hypot(i, j), h = hash2(i + 20, j + 20, seed * 31 + q);
      if (d > R - h * 0.45) continue;
      const side = (i * LX + j * LY) / (R + 0.5), rim = d > R - 1.15;
      const snow = k === 1 ? rim && h > 0.12 : k === 0 ? rim && h > 0.8 : k === 2 && h > 0.72;
      v.put(i, j, z, snow ? sm : leaf, snow ? 0.74 + 0.22 * side : 0.4 + 0.32 * side - (k === 0 ? 0.12 : 0) + (h - 0.5) * 0.1 + q * 0.03);
    }
  }
  const t = th + tiers * step + 1;
  v.put(0, 0, t, leaf, 0.6); v.put(0, 0, t + 1, sm, 0.85);
  v.snow = (i, j, k) => k >= th && hash2(i, j, seed * 17 + k) > 0.22;
  return v;
}
function gnarled(seed, variant) { // twisted dark-forest tree: crooked trunk, claw branches, torn crown
  const v = new Vox(17, 22), bark = v.mat(DARKBARK), leaf = v.mat(DARKLEAF[seed % 2]);
  const s = 0.85 + hash2(seed, 1, 651) * 0.4, th = Math.round((4 + (variant % 3) * 1.3) * s), lx = (hash2(seed, 2, 651) - 0.5) * 3.4, ly = (hash2(seed, 3, 651) - 0.5) * 2.4;
  const [ox, oy] = trunk(v, bark, th + 2, seed, { lean: lx, leanY: ly });
  limb(v, bark, 1, 0, th * 0.55, 1, -0.2, 0.55, 3, 0.4); limb(v, bark, 0, 1, th * 0.7, -0.2, 1, 0.6, 3, 0.45);
  const cz = th + 2.6;
  v.blob(ox, oy, cz, 3.5 * s, 1.9, leaf, seed + 5, 0.36, 0.34, 0.5);
  const n = 4 + (seed % 2), a0 = hash2(seed, 4, 651) * 6.28;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * 6.283, d = (2.9 + hash2(seed, i, 652)) * s;
    v.blob(ox + Math.cos(a) * d, oy + Math.sin(a) * d, cz - 0.4 + hash2(seed, i, 653) * 2.2, 1.9 + hash2(seed, i, 654) * 0.6, 1.6, leaf, seed + i * 11, 0.46, 0.4, 0.5);
  }
  v.blob(ox - 0.5, oy, cz + 2.3, 2.3 * s, 1.7, leaf, seed + 60, 0.54, 0.38, 0.45);
  return v;
}
function bare(seed) { // charred, leafless
  const v = new Vox(15, 20), bark = v.mat(CHAR), h = (a) => hash2(seed, a, 661) - 0.5;
  const th = 8 + (seed % 3), [ox, oy] = trunk(v, bark, th, seed, { lean: h(1) * 3, leanY: h(2) * 2, r: 0.9 });
  for (let k = 0; k < 3; k++) v.put(ox + (k ? 1 : 0), oy, th + k, bark, 0.6);
  const f = seed % 2 ? 1 : -1;
  limb(v, bark, f, 0, th * 0.5, f, 0, 0.7, 3); limb(v, bark, f * 3, 0, th * 0.5 + 2, f * 0.3, 0.3, 1, 3, 0.55);
  limb(v, bark, 0, f, th * 0.68, 0.1, f, 0.8, 3); limb(v, bark, 0, f * 3, th * 0.68 + 3, 0.4, f * 0.2, 1, 2, 0.55);
  limb(v, bark, -f, 0, th * 0.8, -f, -0.2, 0.9, 2, 0.5);
  return v;
}
function saguaro(variant, seed) {
  const v = new Vox(15, 18), m = v.mat(CACTUS), H = 7 + (variant % 2) + (seed % 2);
  const col = (x, y, z0, z1, r) => {
    for (let k = z0; k <= z1; k++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      if (r > 0 && k === z1 && (Math.abs(i) === r && Math.abs(j) === r)) continue; // rounded crown
      const rib = r ? ((i + j) & 1 ? 0.12 : -0.08) : 0.02;
      v.put(x + i, y + j, k, m, 0.46 + rib + 0.14 * (k / H) + (hash2(i, j, k * 3 + seed) - 0.5) * 0.06);
    }
  };
  col(0, 0, 0, H, 1);
  if (variant !== 2) { limb(v, m, -2, 1, 3, -1, 0, 0, 2, 0.4); col(-4, 1, 3, 6 + (seed % 2), 0); col(-3, 1, 3, 5 + (seed % 2), 0); }
  if (variant !== 1) { limb(v, m, 2, -1, 4, 1, 0, 0, 2, 0.4); col(4, -1, 4, 7, 0); col(3, -1, 4, 6, 0); }
  const p = v.mat(PETAL);
  if (variant === 0) { v.put(0, 0, H + 1, p, 0.8); v.put(-1, 0, H + 1, p, 0.6); v.put(0, 1, H + 1, p, 0.55); v.put(4, -1, 8, p, 0.7); }
  return v;
}
function shrub(seed, berries, dark) {
  const v = new Vox(13, 9), leaf = v.mat(dark ? DARKLEAF[seed % 2] : LEAF[seed % 3]), h = (a) => hash2(seed, a, 671);
  v.blob(0, 0, 1.2, 3.5, 2.6, leaf, seed, 0.36, 0.3);
  v.blob(-1.7 + h(1), 1.5, 1.6, 2.4, 2.3, leaf, seed + 9, 0.48, 0.36);
  v.blob(1.9, 0.6 - h(2), 1.4, 2.3, 2.1, leaf, seed + 19, 0.44, 0.36);
  v.blob(0.2, -1.4, 2.6, 2.5, 2.2, leaf, seed + 29, 0.54, 0.36);
  if (berries) {
    const b = v.mat(BERRY); let left = 9;
    for (let a = 0; a < 90 && left; a++) { // scatter on voxels the camera can see
      const i = (hash2(a, seed, 673) * 13) | 0, j = (hash2(a, seed, 674) * 13) | 0;
      let k = 8; while (k >= 0 && !v.at(i, j, k)) k--;
      if (k < 1 || v.mats[v.at(i, j, k)] === BERRY || v.at(i + 1, j + 1, k + 1)) continue;
      v.put(i - v.c, j - v.c, k, b, 0.62); left--;
    }
  }
  return v;
}
function toadstool(variant, seed) {
  const v = new Vox(13, 9), st = v.mat(STEM), cap = v.mat([CAPRED, CAPVIO, CAPTAN][variant % 3]), sp = v.mat(SPOT);
  const one = (x, y, h, R, dome) => {
    for (let k = 0; k <= h; k++) for (const [i, j] of R > 2 ? [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]] : [[0, 0]]) v.put(x + i, y + j, k, st, 0.56 - (k === h ? 0.22 : 0));
    for (let k = 0; k < dome; k++) {
      const q = R * Math.sqrt(1 - (k / dome) * (k / dome));
      for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (i * i + j * j <= q * q + 0.3) v.put(x + i, y + j, h + 1 + k, cap, 0.46 + 0.26 * ((i * LX + j * LY) / R) + 0.16 * (k / dome));
    }
  };
  one(seed % 2 ? 4 : -4, seed % 2 ? -1 : 2, 0, 1, 1); // a young one off to the side
  one(0, 0, 2, 2.6, 3);
  for (const [i, j, k] of [[-1, 2, 4], [1, 2, 3], [2, 0, 4], [-1, 0, 5], [0, -2, 4]]) v.put(i, j, k, sp, 0.8); // warts
  return v;
}

// ---------- low-poly solids ----------
// level of a facet from its grid-space normal (top ~1.05, left ~0.86, right ~0.6)
const facet = (nx, ny, nz) => 0.6 + 0.45 * Math.max(0, nz) + 0.24 * ny - 0.03 * nx - 0.1 * Math.max(0, -ny - nx);

class Solid {
  constructor(g, X, Y, z) { this.g = g; this.X = X; this.Y = Y; this.z = z; }
  // p = [gx tiles, gy tiles, height px]
  sx(p) { return this.X + (p[0] - p[1]) * HW * this.z; }
  sy(p) { return this.Y + (p[0] + p[1]) * HH * this.z - p[2] * this.z; }
  poly(ps, col, seam = true) {
    const g = this.g; g.fillStyle = col; g.beginPath();
    for (let i = 0; i < ps.length; i++) { const x = this.sx(ps[i]), y = this.sy(ps[i]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.closePath(); g.fill();
    if (seam) { g.strokeStyle = col; g.lineWidth = Math.max(0.4, 0.3 * this.z); g.lineJoin = "round"; g.stroke(); }
  }
  // flat-shaded facet; skipped when it faces away from the camera
  tri(a, b, c, rgbc, k = 1) {
    const S = 1 / 39; // px -> tile units, so normals are in real proportions
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = (b[2] - a[2]) * S, wx = c[0] - a[0], wy = c[1] - a[1], wz = (c[2] - a[2]) * S;
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const L = Math.hypot(nx, ny, nz) || 1;
    nx /= L; ny /= L; nz /= L;
    if (nx + ny + nz * 0.82 <= 0) return;
    this.poly([a, b, c], lit(rgbc, facet(nx, ny, nz) * k));
  }
  line(a, b, col, w) { const g = this.g; g.strokeStyle = col; g.lineWidth = Math.max(0.6, w * this.z); g.lineCap = "round"; g.beginPath(); g.moveTo(this.sx(a), this.sy(a)); g.lineTo(this.sx(b), this.sy(b)); g.stroke(); }
}

// a convex, irregular boulder: base ring -> shoulder -> crown -> flat-ish cap
function boulder(S, x, y, r, H, seed, body, cap = null, N = 7, capGap = 0.35) {
  const h = (i, s) => hash2(i, seed, s), rings = [[1, 0], [1.03, 0.42], [0.6, 0.93]], a0 = h(0, 71) * 0.9;
  const R = rings.map(([f, up], q) => Array.from({ length: N }, (_, i) => {
    const a = a0 + (i / N) * Math.PI * 2, j = 0.84 + h(i, 72) * 0.26 + (h(i, 73 + q) - 0.5) * 0.12;
    return [x + Math.cos(a) * r * f * j, y + Math.sin(a) * r * f * j, H * (up + (q ? (h(i, 80 + q) - 0.5) * 0.2 : 0))];
  }));
  const top = [x - r * 0.06, y - r * 0.02, H * 1.05];
  // far side first, then near: the hull is convex so back faces are simply culled
  for (let i = 0; i < N; i++) for (let q = 0; q < 2; q++) {
    const n = (i + 1) % N, a = R[q][i], b = R[q][n], c = R[q + 1][n], d = R[q + 1][i], k = 0.95 + h(i, 90 + q) * 0.12 - (q ? 0 : 0.05);
    const col = cap && q && h(i, 95) > capGap ? cap : body, low = capGap < 0.2 ? col : body; // a low gap means a full cap (snow)
    if (h(i, 97) > 0.5) { S.tri(a, b, c, low, k); S.tri(a, c, d, col, k * 1.03); } else { S.tri(a, b, d, low, k); S.tri(b, c, d, col, k * 0.97); }
  }
  for (let i = 0; i < N; i++) S.tri(R[2][i], R[2][(i + 1) % N], top, cap || body, 0.99 + h(i, 98) * 0.08);
  // sunlit arrises where the crown turns down toward the light
  const hi = lit(cap || body, 1.34);
  for (let i = 0; i < N; i++) { const a = R[2][i], b = R[2][(i + 1) % N], mx = (a[0] + b[0]) / 2 - x, my = (a[1] + b[1]) / 2 - y; if (my - mx * 0.7 > r * 0.12) S.line(a, b, hi, 0.55); }
  return { R, H, top };
}
// ore nugget: a small gem seated in the rock; x,y in px around the anchor
function nugget(g, X, Y, r, c, seed, gloss) {
  const N = 6, a0 = hash2(seed, 3, 77) * 1.2, P = Array.from({ length: N }, (_, i) => { const a = a0 + (i / N) * 6.283, q = r * (0.86 + hash2(seed, i, 78) * 0.3); return [X + Math.cos(a) * q, Y + Math.sin(a) * q * 0.88]; });
  const poly = (ps, col) => { g.fillStyle = col; g.beginPath(); ps.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fill(); };
  poly(P.map(([x, y]) => [X + (x - X) * 1.3, Y + (y - Y) * 1.3 + r * 0.12]), "rgba(12,10,16,0.55)"); // socket
  const hub = [X - r * 0.18, Y - r * 0.22];
  for (let i = 0; i < N; i++) { const a = P[i], b = P[(i + 1) % N], mx = (a[0] + b[0]) / 2 - X, my = (a[1] + b[1]) / 2 - Y; poly([a, b, hub], lit(c, clamp(1 - (mx * 0.5 + my * 0.8) / r * 0.5, 0.55, 1.45))); }
  poly([[hub[0] - r * 0.3, hub[1]], [hub[0], hub[1] - r * 0.32], [hub[0] + r * 0.24, hub[1] - r * 0.04], [hub[0] - r * 0.04, hub[1] + r * 0.2]], gloss);
}

// darken the foot of a finished sprite so it sits on the ground (only touches painted pixels)
let direct = false; // painting straight onto the live canvas: skip steps that blend with existing pixels
function footShade(g, X, Y, z, up, a = 0.3) {
  if (direct) return;
  const lg = g.createLinearGradient(0, Y + 8 * z, 0, Y - up * z);
  lg.addColorStop(0, `rgba(14,16,34,${a})`); lg.addColorStop(1, "rgba(14,16,34,0)");
  g.globalCompositeOperation = "source-atop"; g.fillStyle = lg; g.fillRect(X - 60 * z, Y - up * z, 120 * z, (up + 30) * z); g.globalCompositeOperation = "source-over";
}

const ROCK = {
  stone: ["#a3a8ac", "#8f959b"], mossy: ["#9a9f9c", "#868c8c"], snow: ["#93a3b4", "#8293a8"], sand: ["#c39a68", "#ad8455"],
  slate: ["#6a6472", "#5a5563"], basalt: ["#4a434e", "#3b353f"], coal: ["#5a5863", "#4a4853"], iron: ["#8a6e5e", "#76594b"], gold: ["#937a50", "#7c6443"],
};
const ORE = { coal: ["#26242e", "#aab4d4"], iron: ["#e2803a", "#ffd9ae"], gold: ["#ffc233", "#fffbd2"] };
const NUG = [[-8, -5.5, 3.6], [6.5, -6.5, 3.3], [-1.5, -13, 3.5], [-2, -2.2, 2.5], [10.5, -2.2, 2.3], [5, -14.2, 2.2]];

function paintRock(g, X, Y, z, kind, v, seed) {
  const S = new Solid(g, X, Y, z), cs = ROCK[kind].map(rgb), ore = ORE[kind];
  const cap = kind === "snow" ? rgb("#f2f8fd") : kind === "mossy" ? rgb("#64823a") : null;
  if (ore) {
    boulder(S, -0.02, -0.02, 0.32, 15, seed + 11, cs[0], null, 8);
    boulder(S, 0.24, 0.16, 0.13, 6, seed + 31, cs[1], null, 5);
    boulder(S, -0.2, 0.26, 0.11, 5, seed + 41, cs[1], null, 5);
    footShade(g, X, Y, z, 8, 0.34);
    const c = rgb(ore[0]);
    NUG.forEach(([dx, dy, r], i) => nugget(g, X + (dx + (hash2(seed, i, 61) - 0.5) * 2) * z, Y + (dy + (hash2(seed, i, 62) - 0.5) * 1.6) * z, r * z, c, seed * 7 + i, ore[1]));
    return;
  }
  if (v === 1) { // scattered cluster
    boulder(S, -0.02, -0.14, 0.21, 12, seed + 1, cs[0], cap, 7);
    boulder(S, -0.22, 0.14, 0.15, 8, seed + 2, cs[1], cap, 6);
    boulder(S, 0.18, 0.08, 0.17, 7, seed + 3, cs[0], cap, 6);
    boulder(S, 0.06, 0.26, 0.09, 4, seed + 4, cs[1], null, 5);
  } else if (v === 2) { // standing spire
    boulder(S, 0.02, -0.04, 0.19, 25, seed + 5, cs[0], cap, 6);
    boulder(S, -0.12, 0.13, 0.14, 13, seed + 6, cs[1], cap, 6);
    boulder(S, 0.19, 0.08, 0.11, 7, seed + 7, cs[0], null, 5);
  } else { // one big boulder with a companion
    boulder(S, -0.03, -0.03, 0.32, 15, seed + 8, cs[0], cap, 8, kind === "snow" ? 0.1 : 0.35);
    boulder(S, 0.24, 0.15, 0.13, 7, seed + 9, cs[1], null, 5);
    if (seed % 2) boulder(S, -0.14, 0.28, 0.08, 4, seed + 10, cs[1], null, 5);
  }
  if (kind === "basalt" && seed % 3 === 0) { // some still have a hot seam in the cracks
    const j = (i) => (hash2(seed, i, 63) - 0.5) * 3.4;
    g.strokeStyle = "#e8601f"; g.lineWidth = Math.max(0.8, 0.9 * z); g.lineJoin = "round"; g.beginPath();
    g.moveTo(X + (-9 + j(1)) * z, Y + (-2.6 + j(2) * 0.5) * z); g.lineTo(X + (-6 + j(3)) * z, Y + (-5.6 + j(4) * 0.5) * z); g.lineTo(X + (-3.4 + j(5)) * z, Y + (-4 + j(6) * 0.5) * z); g.lineTo(X + (-1 + j(7)) * z, Y + (-8 + j(8)) * z); g.stroke();
    g.strokeStyle = "#ffd27a"; g.lineWidth = Math.max(0.5, 0.35 * z); g.stroke();
  }
  footShade(g, X, Y, z, 8, 0.32);
}

// upright N-gon drum (stumps, barrels, pots): r in tiles, heights in px
function drum(S, x, y, r0, r1, h0, h1, c, N = 12, k = 1) {
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 6.2832, b = ((i + 1) / N) * 6.2832;
    const p = (t, r, h) => [x + Math.cos(t) * r, y + Math.sin(t) * r, h];
    const A = p(a, r0, h0), B = p(b, r0, h0), C = p(b, r1, h1), D = p(a, r1, h1), m = (a + b) / 2, nx = Math.cos(m), ny = Math.sin(m);
    if (nx + ny <= -0.05) continue;
    S.poly([A, B, C, D], lit(c, facet(nx, ny, 0) * k));
  }
}
const ringPts = (x, y, r, h, N = 12, seed = 0) => Array.from({ length: N }, (_, i) => { const a = (i / N) * 6.2832, q = r * (seed ? 0.93 + hash2(i, seed, 83) * 0.12 : 1); return [x + Math.cos(a) * q, y + Math.sin(a) * q, h]; });

function paintStump(g, X, Y, z, seed) {
  const S = new Solid(g, X, Y, z), bark = rgb("#7a5433");
  for (const a of [0.2, 1.5, 2.9, 5.4]) { const q = a + hash2(seed, a * 9, 84) * 0.6; drum(S, Math.cos(q) * 0.15, Math.sin(q) * 0.15, 0.075, 0.03, 0, 3, bark, 7, 0.88); } // roots
  drum(S, 0, 0, 0.19, 0.165, 0, 7, bark, 11);
  for (let i = 0; i < 5; i++) { const a = -0.2 + i * 0.5; S.line([Math.cos(a) * 0.185, Math.sin(a) * 0.185, 1], [Math.cos(a) * 0.17, Math.sin(a) * 0.17, 5.6], "rgba(44,26,18,0.5)", 0.6); }
  S.poly(ringPts(0, 0, 0.175, 7, 11), "#6b4829"); S.poly(ringPts(0, 0, 0.15, 7.2, 11, 3), "#e0b87c");
  S.poly(ringPts(0.005, 0, 0.105, 7.2, 11, 5), "#c89a5e"); S.poly(ringPts(0.005, 0, 0.085, 7.2, 11, 5), "#e6c288"); S.poly(ringPts(0.01, 0, 0.035, 7.2, 8), "#b88850");
  S.line([0.02, 0.01, 7.2], [0.12, 0.08, 7.2], "#9a6c3c", 0.5);
  footShade(g, X, Y, z, 5, 0.3);
}

function leafBlade(g, x, y, tx, ty, w, cl, cd) { // a two-tone tapering leaf from (x,y) to (tx,ty)
  const mx = (x + tx) / 2, my = (y + ty) / 2 - Math.abs(tx - x) * 0.28, L = Math.hypot(tx - x, ty - y) || 1, nx = -(ty - y) / L * w, ny = (tx - x) / L * w;
  for (const [s, c] of [[1, cd], [-1, cl]]) { g.fillStyle = c; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(mx + nx * s, my + ny * s, tx, ty); g.quadraticCurveTo(mx, my, x, y); g.fill(); }
}
function paintFern(g, X, Y, z, seed) {
  const n = 9;
  for (let i = 0; i < n; i++) { // back fronds first
    const f = i % 2 ? (i + 1) / 2 : -i / 2, a = -1.5708 + f * 0.36 + (hash2(seed, i, 85) - 0.5) * 0.2, L = (13 - Math.abs(f) * 0.8) * (0.85 + hash2(seed, i, 86) * 0.3), k = 1 - i / n * 0.35;
    leafBlade(g, X, Y + z, X + Math.cos(a) * L * z, Y + (Math.sin(a) * L * 0.95 + Math.abs(f) * 1.4) * z, 2 * z, lit(rgb("#6cba48"), k * 1.1), lit(rgb("#2f7f3c"), k));
  }
}
function paintPotPlant(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), pot = rgb("#b8673a");
  drum(S, 0, 0, 0.1, 0.145, 0, 6, pot, 12); drum(S, 0, 0, 0.165, 0.165, 6, 7.8, pot, 12, 1.12);
  S.poly(ringPts(0, 0, 0.165, 7.8), lit(pot, 1.15)); S.poly(ringPts(0, 0, 0.13, 7.6), "#3d2a1c");
  const y = Y - 7.6 * z;
  for (const [dx, dy, w, k] of [[-3, -14, 2.4, 0.8], [4, -13, 2.4, 0.75], [0.5, -17, 2.6, 0.95], [-8, -10, 2.4, 0.95], [8.5, -9, 2.4, 0.8], [-10, -4, 2.2, 1.05], [10, -3.4, 2.2, 0.85], [-4.5, -8, 2.5, 1.15], [4.6, -7, 2.5, 0.98], [-1, -11, 2.4, 1.2]])
    leafBlade(g, X, y, X + dx * z, y + dy * z, w * z, lit(rgb("#62b84a"), k), lit(rgb("#2f8240"), k));
}
function paintDeadbush(g, X, Y, z, seed) {
  const twig = (x, y, a, L, w, d) => {
    const ex = x + Math.cos(a) * L, ey = y + Math.sin(a) * L; g.lineCap = "round";
    g.strokeStyle = Math.cos(a) < 0.15 ? "#a87a48" : "#7b5433"; g.lineWidth = Math.max(0.7, w * z); g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke();
    if (d) { const j = hash2(seed, (a * 50) | 0, 87) * 0.3; twig(x + (ex - x) * 0.55, y + (ey - y) * 0.55, a - 0.55 - j, L * 0.5, w * 0.7, d - 1); twig(x + (ex - x) * 0.75, y + (ey - y) * 0.75, a + 0.5 + j, L * 0.45, w * 0.7, d - 1); }
  };
  for (let i = 0; i < 6; i++) twig(X, Y, -1.5708 + (i - 2.5) * 0.42 + (hash2(seed, i, 88) - 0.5) * 0.24, (8.5 + hash2(seed, i, 89) * 3 - Math.abs(i - 2.5)) * z, 1.3, 1);
}

// an axis-aligned block: centre x,y and size w,d in tiles, heights in px. The bread and butter of timber props.
function block(S, x, y, w, d, h0, h1, c, k = 1) {
  const a = w / 2, b = d / 2, P = (i, j, h) => [x + i * a, y + j * b, h];
  S.poly([P(-1, 1, h0), P(1, 1, h0), P(1, 1, h1), P(-1, 1, h1)], lit(c, 0.88 * k));
  S.poly([P(1, 1, h0), P(1, -1, h0), P(1, -1, h1), P(1, 1, h1)], lit(c, 0.62 * k));
  S.poly([P(-1, -1, h1), P(1, -1, h1), P(1, 1, h1), P(-1, 1, h1)], lit(c, 1.1 * k));
  S.line(P(-1, 1, h1), P(1, 1, h1), lit(c, 1.38 * k), 0.4);
}
const WOOD = rgb("#94683c"), WOOD_D = rgb("#7a5230"), WOOD_L = rgb("#b5854e");

function paintFence(g, X, Y, z, mask, seed) { // mask bits: +x, -x, +y, -y neighbours; rails run to the shared edge
  const S = new Solid(g, X, Y, z);
  const rail = (dx, dy) => { for (const [h, k] of [[3, 0.95], [8.4, 1.05]]) { if (dx) block(S, dx * 0.27, 0, 0.48, 0.055, h, h + 2.6, WOOD, k); else block(S, 0, dy * 0.27, 0.055, 0.48, h, h + 2.6, WOOD, k); } };
  if (mask & 2) rail(-1, 0); if (mask & 8) rail(0, -1);
  const top = 13 + hash2(seed, 5, 91) * 1.4;
  block(S, 0, 0, 0.13, 0.13, 0, top, WOOD_D);
  block(S, 0, 0, 0.16, 0.16, top, top + 1.5, WOOD_L); // weathered cap
  S.line([-0.03, 0.066, 2], [-0.03, 0.066, top - 2], "rgba(50,30,18,0.4)", 0.45);
  if (mask & 1) rail(1, 0); if (mask & 4) rail(0, 1);
  footShade(g, X, Y, z, 4, 0.26);
}
function paintCrate(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), w = 0.42, H = 13, e = w / 2 + 0.004, t = 0.06;
  block(S, 0, 0, w, w, 0, H, WOOD);
  for (const u of [-0.07, 0.07]) { S.line([u, e, 1], [u, e, H - 1], "rgba(52,30,16,0.5)", 0.5); S.line([e, u, 1], [e, u, H - 1], "rgba(40,24,16,0.5)", 0.5); S.line([-w / 2, u, H], [w / 2, u, H], "rgba(70,44,22,0.45)", 0.5); }
  const L = lit(WOOD_L, 0.98), R = lit(WOOD_L, 0.68), hb = 2.6; // battens framing both faces, plus a brace
  const fl = (u0, h0, u1, h1) => S.poly([[u0, e, h0], [u1, e, h0], [u1, e, h1], [u0, e, h1]], L), fr = (u0, h0, u1, h1) => S.poly([[e, u0, h0], [e, u1, h0], [e, u1, h1], [e, u0, h1]], R);
  S.poly([[-e, e, hb], [-e + t, e, hb], [e, e, H - hb], [e - t, e, H - hb]], L); S.poly([[e, e, hb], [e, e - t, hb], [e, -e, H - hb], [e, -e + t, H - hb]], R);
  for (const f of [fl, fr]) { f(-e, 0, e, hb); f(-e, H - hb, e, H); f(-e, 0, -e + t, H); f(e - t, 0, e, H); }
  S.line([-e, e, H], [e, e, H], lit(WOOD_L, 1.4), 0.5);
  footShade(g, X, Y, z, 5, 0.28);
}
function paintBarrel(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), st = rgb("#a06c3c"), iron = rgb("#5d6068"), N = 14;
  drum(S, 0, 0, 0.15, 0.185, 0, 4, st, N); drum(S, 0, 0, 0.185, 0.192, 4, 7.5, st, N, 1.05); drum(S, 0, 0, 0.192, 0.185, 7.5, 11, st, N, 1.05); drum(S, 0, 0, 0.185, 0.15, 11, 15, st, N);
  for (let i = 0; i < 6; i++) { const a = -0.55 + i * 0.52, c = Math.cos(a), s = Math.sin(a); S.line([c * 0.155, s * 0.155, 0.6], [c * 0.19, s * 0.19, 6], "rgba(58,34,18,0.42)", 0.45); S.line([c * 0.19, s * 0.19, 6], [c * 0.155, s * 0.155, 14.4], "rgba(58,34,18,0.42)", 0.45); }
  drum(S, 0, 0, 0.182, 0.19, 2.6, 4.4, iron, N, 1.05); drum(S, 0, 0, 0.19, 0.182, 10.6, 12.4, iron, N, 1.05);
  S.poly(ringPts(0, 0, 0.15, 15, N), lit(iron, 0.95)); S.poly(ringPts(0, 0, 0.128, 14.6, N), lit(st, 1.12));
  for (const u of [-0.045, 0.045]) S.line([-0.11, u, 14.6], [0.11, u, 14.6], "rgba(70,42,22,0.5)", 0.45);
  footShade(g, X, Y, z, 5, 0.28);
}
function paintPyramid(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), c = rgb("#d9b06c"), n = 8; let h = 0;
  for (let i = 0; i < n; i++) {
    const w = 1.7 * (1 - i / n) + 0.1, H = 4.4;
    block(S, 0, 0, w, w, h, h + H, c, 0.92 + i * 0.015 + (i % 2) * 0.03);
    const m = Math.max(2, Math.round(w * 5)), e = w / 2;
    for (let q = 1; q < m; q++) { const u = -e + ((q + (i % 2) * 0.5) / m) * w; if (u >= e) continue; S.line([u, e, h + 0.4], [u, e, h + H - 0.6], "rgba(120,82,40,0.4)", 0.45); S.line([e, u, h + 0.4], [e, u, h + H - 0.6], "rgba(70,46,34,0.42)", 0.45); }
    S.line([-e, e, h], [e, e, h], "rgba(80,52,30,0.4)", 0.6); S.line([e, e, h], [e, -e, h], "rgba(60,40,34,0.4)", 0.6);
    h += H;
  }
  block(S, 0, 0, 0.14, 0.14, h, h + 4, rgb("#f0cc58"), 1.12); // gilded capstone
  // dark doorway let into the left (camera-facing) flank, with a lintel
  const e = 0.9; S.poly([[-0.16, e, 0], [0.16, e, 0], [0.16, e, 12], [-0.16, e, 12]], lit(c, 0.98)); S.poly([[-0.1, e, 0], [0.1, e, 0], [0.1, e, 9.4], [-0.1, e, 9.4]], "#1d140e");
  footShade(g, X, Y + 20 * z, z, 14, 0.22);
}
function paintLampPost(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), iron = rgb("#4a4750");
  block(S, 0, 0, 0.17, 0.17, 0, 2, iron, 1.15); block(S, 0, 0, 0.07, 0.07, 2, 13, iron); block(S, 0, 0, 0.17, 0.17, 13, 14.2, iron, 1.2);
  block(S, 0, 0, 0.13, 0.13, 14.2, 19.4, rgb("#ffd77e"), 1.12);
  for (const [i, j] of [[-1, 1], [1, 1], [1, -1]]) S.line([i * 0.065, j * 0.065, 14.2], [i * 0.065, j * 0.065, 19.4], "#38343c", 0.7);
  block(S, 0, 0, 0.19, 0.19, 19.4, 20.6, iron, 1.2); block(S, 0, 0, 0.09, 0.09, 20.6, 22, iron, 1.2);
}
function paintCampfire(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), st = rgb("#8b8d92");
  g.fillStyle = "rgba(24,16,14,0.6)"; g.beginPath(); g.ellipse(X, Y, 11 * z, 5.5 * z, 0, 0, 7); g.fill();
  const ring = Array.from({ length: 9 }, (_, i) => (i / 9) * 6.2832 + 0.3).map((a) => [Math.cos(a) * 0.24, Math.sin(a) * 0.24]).sort((a, b) => a[0] + a[1] - b[0] - b[1]);
  ring.forEach(([x, y], i) => { if (i === 4) logs(); boulder(S, x, y, 0.07, 3.6, i + 3, st, null, 5); });
  function logs() { for (const [a, b] of [[[-0.17, 0.06, 1.6], [0.13, -0.08, 5]], [[0.17, 0.06, 1.6], [-0.1, -0.06, 5]], [[0.02, 0.19, 1.4], [0, -0.04, 6]]]) { S.line(a, b, "#3c2618", 3.4); S.line([a[0] - 0.012, a[1] + 0.012, a[2] + 0.6], [b[0] - 0.012, b[1] + 0.012, b[2] + 0.6], "#8a5c34", 1.6); } }
}
function paintMouth(g, X, Y, z) { // the mine entrance: a rocky knoll with a timbered portal facing down-left
  const S = new Solid(g, X, Y, z), a = rgb("#949aa1"), b = rgb("#7c838c");
  boulder(S, 0.02, -0.22, 0.46, 31, 21, a, null, 9);
  boulder(S, 0.4, -0.04, 0.27, 22, 23, b, null, 7);
  boulder(S, -0.42, -0.02, 0.24, 24, 26, b, null, 7);
  const e = 0.32, P = (u, h) => [u, e, h];
  S.poly([[-0.32, e, 0], [0.32, e, 0], [0.34, 0, 26], [-0.32, 0, 26]], lit(b, 0.78)); // rubble packed round the frame
  S.poly([P(-0.24, 0), P(0.24, 0), P(0.24, 21), P(-0.24, 21)], "#0b0a0f");
  S.poly([P(-0.24, 0), P(0.24, 0), P(0.14, 6), P(-0.17, 6)], "#332a26"); // floor fading into the dark
  for (const u of [-0.08, 0.08]) S.line(P(u, 0), P(u * 0.6, 6), "#8d939c", 0.7); // cart rails
  for (const u of [-0.27, 0.27]) block(S, u, e + 0.02, 0.085, 0.085, 0, 22, WOOD, 1.02);
  block(S, 0, e + 0.03, 0.74, 0.12, 22, 26, WOOD_L, 1.02);
  boulder(S, -0.42, 0.34, 0.11, 7, 31, b, null, 5); boulder(S, 0.44, 0.27, 0.14, 11, 32, a, null, 6);
  footShade(g, X, Y + 4 * z, z, 10, 0.3);
  S.line([0.27, e + 0.12, 20], [0.27, e + 0.12, 17.4], "#2c2420", 0.6); block(S, 0.27, e + 0.12, 0.07, 0.07, 12.8, 17.4, rgb("#ffcf6a"), 1.15); // lantern
}
function paintRift(g, X, Y, z) { // charred basalt crown split by a molten tear
  const S = new Solid(g, X, Y, z), c = rgb("#4b414b"), d = rgb("#3a323b");
  g.fillStyle = "rgba(20,10,12,0.55)"; g.beginPath(); g.ellipse(X, Y, 29 * z, 14 * z, 0, 0, 7); g.fill();
  for (const [x, y, r, h, s] of [[-0.24, -0.26, 0.17, 24, 1], [0.12, -0.32, 0.18, 30, 2], [-0.36, 0.02, 0.15, 17, 3], [0.36, -0.06, 0.16, 20, 4]]) boulder(S, x, y, r, h, s + 50, s % 2 ? c : d, null, 6);
  const tear = (w, h, col) => { g.fillStyle = col; g.beginPath(); g.moveTo(X, Y - h * z); g.lineTo(X + w * z, Y - h * 0.55 * z); g.lineTo(X + w * 0.6 * z, Y - h * 0.3 * z); g.lineTo(X + w * 0.9 * z, Y - 1 * z); g.lineTo(X, Y + 3 * z); g.lineTo(X - w * z, Y - 2 * z); g.lineTo(X - w * 0.7 * z, Y - h * 0.38 * z); g.lineTo(X - w * z, Y - h * 0.62 * z); g.closePath(); g.fill(); };
  tear(8.4, 25, "#a3240f"); tear(6.6, 22.5, "#f0601c"); tear(4.6, 19, "#ffb03c"); tear(2.4, 14.5, "#fff0b8");
  for (const [x, y, r, h, s] of [[-0.28, 0.26, 0.13, 9, 5], [0.04, 0.36, 0.12, 6, 6], [0.3, 0.22, 0.14, 11, 7]]) boulder(S, x, y, r, h, s + 50, s % 2 ? c : d, null, 6);
  footShade(g, X, Y, z, 6, 0.25);
}
function paintTomb(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), st = rgb("#9ba3ab"), th = 0.12;
  boulder(S, 0, 0.12, 0.3, 4, 61, rgb("#7a5c3e"), null, 9);
  const face = [[-0.2, 0], [0.2, 0], [0.2, 13], [0.15, 17], [0.06, 19], [-0.06, 19], [-0.15, 17], [-0.2, 13]], F = face.map(([u, h]) => [u, 0, h]), B = face.map(([u, h]) => [u, -th, h]);
  for (let i = 1; i < face.length - 1; i++) { const nx = (face[i + 1][1] - face[i][1]) / 39, nz = -(face[i + 1][0] - face[i][0]), L = Math.hypot(nx, nz) || 1; if (nx + nz > 0) S.poly([F[i], F[i + 1], B[i + 1], B[i]], lit(st, facet(nx / L, 0, nz / L))); }
  S.poly(F, lit(st, 0.92));
  for (let i = 4; i < 7; i++) S.line(F[i], F[i + 1], lit(st, 1.35), 0.6);
  const inset = (u0, h0, u1, h1) => { S.poly([[u0, 0, h0], [u1, 0, h0], [u1, 0, h1], [u0, 0, h1]], "#5a626d"); };
  inset(-0.025, 5.5, 0.025, 14.5); inset(-0.09, 10.4, 0.09, 12.4);
  S.line([0.12, 0, 13], [0.07, 0, 9.5], "#6d7580", 0.5); S.line([0.07, 0, 9.5], [0.11, 0, 7], "#6d7580", 0.5);
  footShade(g, X, Y, z, 6, 0.28);
}
function paintFountain(g, X, Y, z) { // everything but the moving water
  const S = new Solid(g, X, Y, z), st = rgb("#b9bfc4"), N = 16;
  const el = (dy, rx, col) => { g.fillStyle = col; g.beginPath(); g.ellipse(X, Y + dy * z, rx * z, rx * 0.5 * z, 0, 0, 7); g.fill(); };
  drum(S, 0, 0, 0.74, 0.74, -6, -2.5, st, N, 0.86); S.poly(ringPts(0, 0, 0.74, -2.5, N), lit(st, 0.94));
  drum(S, 0, 0, 0.66, 0.68, -2.5, 3, st, N, 0.97); S.poly(ringPts(0, 0, 0.7, 3, N), lit(st, 1.13));
  for (let i = 0; i < 9; i++) { const a = -0.72 + i * 0.393, c = Math.cos(a) * 0.675, s = Math.sin(a) * 0.675; S.line([c, s, -2.2], [c, s, 1.8], "rgba(70,78,92,0.42)", 0.6); }
  S.poly(ringPts(0, 0, 0.58, 3, N), "#5f7f98"); // inner wall in shade
  el(-1.4, 25.4, "#2a7cc4"); el(-1.2, 22, "#3b98dc"); el(-1.6, 14, "#62b6ea");
  g.strokeStyle = "rgba(255,255,255,0.55)"; g.lineWidth = Math.max(0.7, 0.7 * z); g.beginPath(); g.ellipse(X, Y - 3 * z, 31.4 * z, 15.7 * z, 0, 2.2, 4.3); g.stroke();
}
function paintFountainTop(g, X, Y, z) { // pedestal and bowls, drawn over the ripples
  const S = new Solid(g, X, Y, z), st = rgb("#b9bfc4"), N = 14;
  const el = (h, rx, col) => { g.fillStyle = col; g.beginPath(); g.ellipse(X, Y - h * z, rx * z, rx * 0.5 * z, 0, 0, 7); g.fill(); };
  drum(S, 0, 0, 0.17, 0.13, 0, 3, st, N, 0.95); drum(S, 0, 0, 0.1, 0.09, 3, 12, st, N);
  drum(S, 0, 0, 0.12, 0.29, 11, 15, st, N, 0.96); S.poly(ringPts(0, 0, 0.3, 15, N), lit(st, 1.14)); el(14.6, 11, "#3f9fe0"); el(14.8, 7, "#86cdf2");
  drum(S, 0, 0, 0.07, 0.06, 15, 21, st, N); drum(S, 0, 0, 0.07, 0.15, 20.4, 23, st, N); S.poly(ringPts(0, 0, 0.155, 23, N), lit(st, 1.16)); el(22.8, 5.4, "#6cc0ee");
}
function paintShelf(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), w = 0.84, e = w / 2, H = 23, f = e + 0.004;
  block(S, 0, 0, w, w, 0, H, WOOD_D); block(S, 0, 0, w + 0.06, w + 0.06, H, H + 1.6, WOOD, 1.02);
  S.poly([[-e + 0.06, f, 2.4], [e - 0.06, f, 2.4], [e - 0.06, f, H - 1.6], [-e + 0.06, f, H - 1.6]], "#2c1d14");
  const cols = ["#c8453c", "#3f93cf", "#e2b93c", "#5faa4c", "#a873c8", "#d9cdb0", "#b06a3a"].map(rgb);
  for (let r = 0; r < 3; r++) {
    const b = 3 + r * 6.2; let u = -e + 0.09;
    for (let i = 0; u < e - 0.16; i++) { // books and jars of uneven width and height
      const q = hash2(i, r, 93), bw = 0.055 + q * 0.06, bh = 3.4 + hash2(i, r, 94) * 1.5, c = cols[(hash2(i, r, 95) * cols.length) | 0];
      S.poly([[u, f, b + 1], [u + bw, f, b + 1], [u + bw, f, b + 1 + bh], [u, f, b + 1 + bh]], lit(c, 0.92)); S.line([u + 0.01, f, b + 1.2], [u + 0.01, f, b + 0.8 + bh], lit(c, 1.3), 0.4);
      u += bw + 0.014 + (q > 0.8 ? 0.05 : 0);
    }
    S.poly([[-e + 0.05, f + 0.02, b], [e - 0.05, f + 0.02, b], [e - 0.05, f + 0.02, b + 1], [-e + 0.05, f + 0.02, b + 1]], lit(WOOD_L, 1));
  }
  S.line([f, e - 0.1, 3], [f, -e + 0.1, 3], "rgba(30,18,14,0.4)", 0.6); S.line([f, e - 0.1, H - 2], [f, -e + 0.1, H - 2], "rgba(30,18,14,0.4)", 0.6);
  footShade(g, X, Y + 6 * z, z, 8, 0.25);
}
function paintTable(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), q = 0.29;
  for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) block(S, i * q, j * q, 0.09, 0.09, 0, 8, WOOD_D);
  block(S, 0, 0, 0.68, 0.68, 6.4, 8, WOOD_D, 0.95); block(S, 0, 0, 0.8, 0.8, 8, 10, WOOD_L, 0.97);
  for (const u of [-0.2, 0, 0.2]) S.line([-0.4, u, 10], [0.4, u, 10], "rgba(92,58,28,0.5)", 0.5);
}
function paintCounter(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), e = 0.45;
  block(S, 0, 0, 0.9, 0.9, 0, 11, WOOD_D);
  for (const [u0, u1] of [[-0.4, -0.03], [0.03, 0.4]]) { S.poly([[u0, e, 2], [u1, e, 2], [u1, e, 9.4], [u0, e, 9.4]], lit(WOOD, 0.95)); S.line([u0, e, 9.4], [u1, e, 9.4], "rgba(40,24,14,0.5)", 0.6); S.poly([[e, u0, 2], [e, u1, 2], [e, u1, 9.4], [e, u0, 9.4]], lit(WOOD, 0.66)); }
  block(S, 0, 0, 0.98, 0.98, 11, 13, WOOD_L); S.line([-0.49, 0, 13], [0.49, 0, 13], "rgba(92,58,28,0.4)", 0.5);
  footShade(g, X, Y + 8 * z, z, 8, 0.25);
}
function paintChair(g, X, Y, z, color) {
  const S = new Solid(g, X, Y, z), q = 0.19;
  for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) block(S, i * q, j * q, 0.07, 0.07, 0, 6.5, WOOD_D);
  block(S, 0, 0, 0.48, 0.48, 6.5, 8.2, color ? rgb(color) : WOOD_L, 0.98);
  for (const u of [-0.2, -0.067, 0.067, 0.2]) block(S, u, -0.2, 0.06, 0.06, 8.2, 16, WOOD_D);
  block(S, 0, -0.2, 0.5, 0.08, 15.4, 18, WOOD, 1.03);
}
function paintAnvil(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), st = rgb("#7d828c"), bark = rgb("#7a5433");
  drum(S, 0, 0, 0.21, 0.19, 0, 6.5, bark, 12); S.poly(ringPts(0, 0, 0.19, 6.5), "#c99a60");
  block(S, 0, 0, 0.26, 0.2, 6.5, 8.4, st, 0.85); block(S, 0, 0, 0.16, 0.13, 8.4, 11, st, 0.8);
  S.poly([[-0.2, 0.1, 11.6], [-0.2, 0.1, 14.6], [-0.42, 0, 14.4]], lit(st, 0.8)); S.poly([[-0.2, 0.1, 14.6], [-0.2, -0.1, 14.6], [-0.42, 0, 14.4]], lit(st, 1.2)); // horn
  block(S, 0.03, 0, 0.46, 0.22, 11, 14.8, st, 1.02);
}
function paintCauldron(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), ir = rgb("#565b66"), N = 14;
  for (const [x, y] of [[-0.12, 0.12], [0.14, 0.14], [0.12, -0.12]]) block(S, x, y, 0.06, 0.06, 0, 4, ir, 0.8);
  drum(S, 0, 0, 0.15, 0.25, 2, 6.5, ir, N, 0.85); drum(S, 0, 0, 0.25, 0.23, 6.5, 11.5, ir, N); drum(S, 0, 0, 0.26, 0.26, 11.5, 13.4, ir, N, 1.18);
  S.poly(ringPts(0, 0, 0.26, 13.4, N), lit(ir, 1.3)); S.poly(ringPts(0, 0, 0.215, 13.2, N), "#2f7a34"); S.poly(ringPts(-0.01, 0.01, 0.17, 13.2, N), "#5cc84a"); S.poly(ringPts(-0.05, 0.02, 0.07, 13.2, 9), "#a6f084");
  footShade(g, X, Y, z, 6, 0.3);
}
function paintForge(g, X, Y, z) {
  const S = new Solid(g, X, Y, z), st = rgb("#8d877e"), dk = rgb("#6d6760"), e = 0.42;
  block(S, 0, 0, 0.84, 0.84, 0, 12, st);
  for (const h of [4, 8]) { S.line([-e, e, h], [e, e, h], "rgba(48,42,42,0.45)", 0.5); S.line([e, e, h], [e, -e, h], "rgba(36,32,38,0.45)", 0.5); }
  for (const [u, h] of [[-0.2, 0], [0.16, 0], [-0.02, 4], [0.28, 4], [-0.24, 8], [0.12, 8]]) { S.line([u, e, h], [u, e, h + 4], "rgba(48,42,42,0.45)", 0.5); S.line([e, u, h], [e, u, h + 4], "rgba(36,32,38,0.45)", 0.5); }
  S.poly([[-0.34, -0.1, 12], [0.34, -0.1, 12], [0.34, 0.34, 12], [-0.34, 0.34, 12]], "#2a2022"); // coal bed
  for (let i = 0; i < 16; i++) { const x = -0.29 + hash2(i, 1, 96) * 0.58, y = -0.05 + hash2(i, 2, 96) * 0.34; S.poly([[x - 0.05, y, 12.2], [x, y - 0.05, 13], [x + 0.05, y, 12.2], [x, y + 0.05, 12.2]], ["#ff8a2a", "#ffc24a", "#d8431a", "#3a2a2c"][(hash2(i, 3, 96) * 4) | 0]); }
  block(S, 0, -0.28, 0.5, 0.26, 12, 30, dk, 1.05); block(S, 0, -0.28, 0.58, 0.32, 30, 32, st, 1.08); // flue
  S.poly([[-0.16, -0.146, 12.4], [0.16, -0.146, 12.4], [0.1, -0.146, 20], [-0.1, -0.146, 20]], "#1a1416");
  footShade(g, X, Y + 8 * z, z, 8, 0.25);
}
function paintRack(g, X, Y, z) {
  const S = new Solid(g, X, Y, z);
  block(S, 0, 0, 0.72, 0.26, 0, 2, WOOD_D); for (const u of [-0.32, 0.32]) block(S, u, 0, 0.07, 0.1, 2, 20, WOOD_D);
  block(S, 0, 0, 0.72, 0.09, 13, 15, WOOD);
  for (const [u, c] of [[-0.19, "#d9b04a"], [0, "#8f4a3a"], [0.19, "#6a7686"]]) { // blades hung point-down
    S.poly([[u - 0.035, 0.07, 14], [u, 0.07, 14], [u, 0.07, 2.4], [u - 0.03, 0.07, 4.4]], "#eef2f6"); S.poly([[u, 0.07, 14], [u + 0.035, 0.07, 14], [u + 0.03, 0.07, 4.4], [u, 0.07, 2.4]], "#a4aebb");
    S.line([u - 0.075, 0.08, 14.6], [u + 0.075, 0.08, 14.6], c, 1.7); S.line([u, 0.08, 15], [u, 0.08, 19], "#4a3020", 1.6); S.line([u, 0.08, 19.4], [u, 0.08, 19.5], c, 2);
  }
}
function paintBed(g, X, Y, z) { // head toward the upper left
  const S = new Solid(g, X, Y, z), red = rgb("#c4423c"), linen = rgb("#efe9da");
  block(S, -0.43, 0, 0.08, 0.86, 0, 15, WOOD_D, 1.04); block(S, 0, 0, 0.86, 0.82, 0, 5, WOOD_D);
  block(S, 0, 0, 0.8, 0.76, 5, 8, linen, 0.96);
  block(S, -0.27, 0, 0.2, 0.54, 8, 11, linen, 1.02);
  block(S, 0.13, 0, 0.58, 0.8, 4.4, 9, red); block(S, -0.12, 0, 0.12, 0.81, 4.4, 9.6, linen, 0.98);
  for (const u of [0.06, 0.22]) S.line([u, 0.4, 9], [u, -0.4, 9], "rgba(255,214,140,0.6)", 0.9);
  block(S, 0.45, 0, 0.07, 0.86, 0, 9.4, WOOD_D, 1.04);
  footShade(g, X, Y + 8 * z, z, 8, 0.22);
}
function paintSprout(g, X, Y, z) {
  g.fillStyle = "rgba(40,24,12,0.45)"; g.beginPath(); g.ellipse(X, Y, 4.4 * z, 2 * z, 0, 0, 7); g.fill();
  g.strokeStyle = "#7cc054"; g.lineWidth = Math.max(0.8, z); g.beginPath(); g.moveTo(X, Y); g.lineTo(X, Y - 3.4 * z); g.stroke();
  leafBlade(g, X, Y - 3 * z, X - 4.6 * z, Y - 6 * z, 1.7 * z, "#a4e070", "#5fb04a"); leafBlade(g, X, Y - 3 * z, X + 4.4 * z, Y - 6.4 * z, 1.7 * z, "#7cc85a", "#438f3e");
}

// ---------- drawing ----------
const reduceMotion = (() => { try { return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } })();

// which look a prop's surroundings call for (deep maps, mines and the volcano use local coordinates,
// so the world object decides there; the surface goes by biome)
function rockKind(world, bio, ore, v) {
  if (ORE[ore]) return ore;
  if (world) {
    if (world.isVolcano) return "basalt";
    if (world.isDeep) return { snow: "snow", desert: "sand", wild: "basalt", grass: v === 3 ? "mossy" : "stone" }[world.deepKind] || "stone";
  }
  if (ore !== undefined) return "slate";
  if (bio === "snow") return "snow"; if (bio === "desert") return "sand"; if (bio === "lava") return "basalt";
  return v === 3 ? "mossy" : "stone";
}

export class Scenery {
  constructor() { this.cache = new SpriteCache(); }

  // blit (or, with no offscreen canvas, paint directly). k = horizontal shear for sway, 0 = none
  _put(R, key, cx, cy, z, l, t, r, b, paint, k = 0) {
    const dpr = R.dpr || 1, ctx = R.ctx;
    this.cache.tick(R._now, z * dpr);
    const e = this.cache.get(key, z, dpr, l, t, r, b, paint);
    if (!e) { direct = true; ctx.save(); paint(ctx, cx, cy, z); ctx.restore(); direct = false; return; }
    const q = z / e.s; // css px per sprite px (exactly 1/dpr once settled)
    if (k) {
      ctx.save(); ctx.transform(1, 0, -k, 1, Math.round(cx * dpr) / dpr, Math.round(cy * dpr) / dpr);
      ctx.drawImage(e.c, -e.ax * q, -e.ay * q, e.w * q, e.h * q); ctx.restore();
    } else {
      const x = Math.round((cx - e.ax * q) * dpr) / dpr, y = Math.round((cy - e.ay * q) * dpr) / dpr; // whole device pixels: no shimmer while walking
      ctx.drawImage(e.c, x, y, e.w * q, e.h * q);
    }
  }
  _vox(R, key, cx, cy, z, l, t, make, k = 0) {
    this._put(R, key, cx, cy, z, l, t, l, 11, (g, X, Y, zz) => { const v = make(); v.paint(g, X, Y, zz, v.snow); footShade(g, X, Y, zz, 9, 0.3); }, k);
  }
  _sway(R, gx, gy, amp) { return reduceMotion ? 0 : (Math.sin((R._now || 0) * 1.15 + gx * 0.7 + gy * 0.45) + 0.4 * Math.sin((R._now || 0) * 2.3 + gx * 1.9)) * amp; }

  // soft additive-looking halo; level 0..1 modulates it without rebuilding a gradient
  glow(R, cx, cy, z, r, rgbs, level) {
    const ctx = R.ctx, pa = ctx.globalAlpha; ctx.globalAlpha = pa * clamp(level);
    this._put(R, `glow|${rgbs}|${r}`, cx, cy, z, r, r, r, r, (g, X, Y, zz) => {
      const lg = g.createRadialGradient(X, Y, 0, X, Y, r * zz); lg.addColorStop(0, `rgba(${rgbs},1)`); lg.addColorStop(0.45, `rgba(${rgbs},0.38)`); lg.addColorStop(1, `rgba(${rgbs},0)`);
      g.fillStyle = lg; g.beginPath(); g.arc(X, Y, r * zz, 0, 7); g.fill();
    });
    ctx.globalAlpha = pa;
  }

  tree(R, cx, cy, z, variant, bio, gx, gy, still = false) {
    const v = ((variant || 0) % 3 + 3) % 3, s = seedOf(gx, gy, TREE_SEEDS, 41), k = still ? 0 : this._sway(R, gx, gy, 0.0085);
    if (bio === "snow") this._vox(R, `pine|${v}|${s}`, cx, cy, z, 32, 84, () => spruce(s * 7 + v, v), k * 0.6);
    else if (bio === "wilderness") this._vox(R, `gnarl|${v}|${s}`, cx, cy, z, 42, 72, () => gnarled(s * 7 + v, v), k * 0.7);
    else this._vox(R, `tree|${v}|${s}`, cx, cy, z, 44, 82, () => (v === 1 ? poplar : v === 2 ? broad : oak)(s * 7 + v), k);
  }
  rock(R, cx, cy, z, variant, ore, bio, gx, gy) {
    const v = ((variant || 0) % 4 + 4) % 4, kind = rockKind(R.world, bio, ore, v), s = seedOf(gx, gy, 5, 45);
    this._put(R, `rock|${kind}|${ORE[kind] ? 0 : v}|${s}`, cx, cy, z, 28, 40, 28, 17, (g, X, Y, zz) => paintRock(g, X, Y, zz, kind, v, s * 13 + v));
    if (kind === "gold") { // an occasional glint, so gold is the one that catches the eye
      const t = ((R._now || 0) * 0.45 + hash2(gx, gy, 47) * 5) % 2.6;
      if (t < 0.5) this.glint(R, cx - 1.5 * z, cy - 14 * z, z, Math.sin((t / 0.5) * Math.PI) * 4.6);
    }
  }
  glint(R, x, y, z, r) {
    const c = R.ctx, a = r * z, b = a * 0.18; c.fillStyle = "#fffbe0"; c.beginPath();
    c.moveTo(x, y - a); c.lineTo(x + b, y - b); c.lineTo(x + a, y); c.lineTo(x + b, y + b); c.lineTo(x, y + a); c.lineTo(x - b, y + b); c.lineTo(x - a, y); c.lineTo(x - b, y - b); c.closePath(); c.fill();
  }
  rockColors(R, gx, gy, ore, bio, v) { const k = rockKind(R.world, bio, ore, v || 0), c = ROCK[k].map(rgb); return [lit(c[0], 1.05), lit(c[1], 0.9), ORE[k] ? ORE[k][0] : lit(c[0], 0.68), lit(c[0], 1.22)]; }
  bush(R, cx, cy, z, berries, bio, gx, gy) {
    const dark = bio === "wilderness" || (R.world && R.world.isDeep && R.world.deepKind === "wild"), s = seedOf(gx, gy, 4, 49);
    this._vox(R, `bush|${s}|${berries ? 1 : 0}|${dark ? 1 : 0}`, cx, cy, z, 34, 32, () => shrub(s * 5 + 1, berries, dark), this._sway(R, gx, gy, 0.01));
  }
  cactus(R, cx, cy, z, v, gx = 0, gy = 0) { const s = seedOf(gx, gy, 2, 51); v = (v || 0) % 3; this._vox(R, `cactus|${v}|${s}`, cx, cy, z, 28, 54, () => saguaro(v, s)); }
  mushroom(R, cx, cy, z, v, gx = 0, gy = 0) { const s = seedOf(gx, gy, 3, 53); v = (v || 0) % 3; this._vox(R, `shroom|${v}|${s}`, cx, cy, z, 28, 32, () => toadstool(v, s)); }
  deadtree(R, cx, cy, z, gx = 0, gy = 0) { const s = seedOf(gx, gy, 6, 55); this._vox(R, `bare|${s}`, cx, cy, z, 34, 64, () => bare(s)); }
  deadbush(R, cx, cy, z, gx = 0, gy = 0) { const s = seedOf(gx, gy, 4, 57); this._put(R, `dbush|${s}`, cx, cy, z, 16, 16, 16, 4, (g, X, Y, zz) => paintDeadbush(g, X, Y, zz, s)); }
  stump(R, cx, cy, z, gx = 0, gy = 0) { const s = seedOf(gx, gy, 2, 59); this._put(R, `stump|${s}`, cx, cy, z, 18, 16, 18, 10, (g, X, Y, zz) => paintStump(g, X, Y, zz, s)); }
  fern(R, cx, cy, z, gx, gy) { const s = seedOf(gx, gy, 3, 60); this._put(R, `fern|${s}`, cx, cy, z, 20, 20, 20, 8, (g, X, Y, zz) => paintFern(g, X, Y, zz, s), this._sway(R, gx, gy, 0.02)); }
  fence(R, cx, cy, z, mask, gx, gy) { const s = seedOf(gx, gy, 2, 61); this._put(R, `fence|${mask}|${s}`, cx, cy, z, 20, 26, 20, 12, (g, X, Y, zz) => paintFence(g, X, Y, zz, mask, s)); }

  // fixed-shape props by name
  prop(R, name, cx, cy, z, color) { const d = STATIC[name]; this._put(R, color ? name + color : name, cx, cy, z, d[1], d[2], d[1], d[3], color ? (g, X, Y, zz) => d[0](g, X, Y, zz, color) : d[0]); }

  // a field crop from its sprite: scaled, sunk into the soil, and greener until it is ripe
  crop(R, cx, cy, z, id, img, w, bury, stage, ripe) {
    const h = w * (img.height / img.width), up = h * (1 - bury), pad = w / 2 + 3;
    this._put(R, `crop|${id}|${stage}|${ripe ? 1 : 0}`, cx, cy, z, pad, up + 2, pad, 6, (g, X, Y, zz) => {
      g.save(); g.beginPath(); g.rect(X - pad * zz, Y - (up + 2) * zz, pad * 2 * zz, (up + 2) * zz); g.clip();
      g.imageSmoothingQuality = "high"; g.drawImage(img, X - (w / 2) * zz, Y - up * zz, w * zz, h * zz);
      if (!ripe && !direct) { g.globalCompositeOperation = "source-atop"; g.fillStyle = "rgba(88,164,58,0.42)"; g.fillRect(X - pad * zz, Y - (up + 2) * zz, pad * 2 * zz, (up + 2) * zz); }
      g.restore(); if (direct) return;
      g.globalCompositeOperation = "destination-over"; g.fillStyle = "rgba(34,20,10,0.42)"; g.beginPath(); g.ellipse(X, Y, w * 0.42 * zz, w * 0.17 * zz, 0, 0, 7); g.fill(); g.globalCompositeOperation = "source-over";
    });
  }
}

// name -> [painter, half-width, up, down] bounds in px at zoom 1
const STATIC = {
  counter: [paintCounter, 34, 32, 18], chair: [paintChair, 18, 28, 10], anvil: [paintAnvil, 20, 26, 10], cauldron: [paintCauldron, 14, 24, 9], forge: [paintForge, 30, 48, 16], rack: [paintRack, 26, 34, 14], bed: [paintBed, 34, 32, 18],
  crate: [paintCrate, 18, 24, 11], barrel: [paintBarrel, 14, 24, 9], pyramid: [paintPyramid, 62, 72, 32], lamppost: [paintLampPost, 9, 28, 6],
  campfire: [paintCampfire, 20, 14, 12], potplant: [paintPotPlant, 16, 30, 7], mouth: [paintMouth, 44, 56, 24], rift: [paintRift, 36, 48, 20], tomb: [paintTomb, 24, 30, 16],
  fountain: [paintFountain, 52, 32, 34], fountaintop: [paintFountainTop, 16, 34, 10], shelf: [paintShelf, 34, 44, 17], table: [paintTable, 30, 26, 16], sprout: [paintSprout, 8, 10, 4],
};
