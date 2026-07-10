// Ground + water renderer (the "ground pass" of Renderer.draw).
//
// Everything is baked into sprites and blitted; a frame does no vector drawing on land:
//   sheets   - per material, a 4x4-tile seamless patch cut into 16 diamonds (picked by gx&3, gy&3)
//   fringes  - where a "higher" material (grass, snow...) meets a lower one it creeps over the tile
//              edge with a wobbly lip. One sprite per (material, 8-neighbour mask, variant). Every
//              contour crosses tile corners at the same depth, so any variant joins any other.
//   shores   - shallows, foam and lapping rings around water, glowing rims around lava
//   tone map - one texel per tile (meadow light/shade, water depth, lava glow), drawn once per frame
//              over the visible ground, so colour drifts across tiles instead of repeating
// Fringes are visual only: they stay inside the tile they are drawn on and never hide which tile it is.
//
// Dependencies are passed in (not imported) so this module can't pull in a second, stale copy of
// world.js or noise.js through a mismatched ?v= query.

const HW = 32, HH = 16;            // half tile in world units (iso.js TILE_W/2, TILE_H/2)
const PERIOD = 4;                  // sheet patch size in tiles
const MAX_SCALE = 3.6;             // sprites are never baked above this many device px per unit
const MAX_PIXELS = 14e6;           // sprite memory bound per zoom level (~56 MB)
const TONE_STEP = 4;               // world units per tone-view pixel
const ZOOM_SETTLE_MS = 140;        // keep stretching the old sprites until the zoom stops moving
const BAKE_BUDGET_MS = 4;          // per-frame baking allowance while a new zoom level fills in

// material ids. Order is the creep priority: a material spills over every lower one it touches.
const LAVA = 0, WATER = 1, DOCK = 2, WOOD = 3, CAVE = 4, FARM = 5, TILLED = 6, TILLED_WET = 7,
  STONE = 8, DIRT = 9, SAND = 10, CHARCOAL = 11, GRASS = 12, DGRASS = 13, SNOW = 14, NMAT = 15, NONE = 255;

// base/lo/hi: ground tones. w: how far the fringe reaches (tiles). amp/freq: contour wobble.
// lip: thickness of the visible edge (units). side/rim: lip colour and far-edge light.
const MAT = [];
MAT[LAVA] = { base: "#f0701c" };
MAT[WATER] = { base: "#47a6e4" };
MAT[DOCK] = { base: "#a57c48", grid: 0 };
MAT[WOOD] = { base: "#a0764a", grid: 0 };
MAT[CAVE] = { base: "#24211f", lo: "#1d1a19", hi: "#2c2826", grid: 0.2 };
MAT[FARM] = { base: "#5f432a", lo: "#543a23", hi: "#6b4d32", grid: 0.26 };
MAT[TILLED] = { base: "#7d5835", lo: "#5f4025", hi: "#96704a", grid: 0.34 };
MAT[TILLED_WET] = { base: "#4b3320", lo: "#352213", hi: "#5f4530", grid: 0.38 };
MAT[STONE] = { base: "#a59c8c", grid: 0 };
MAT[DIRT] = { base: "#96734a", lo: "#896742", hi: "#a27f55", grid: 0.09, w: 0.1, amp: 0.05, freq: 2, lip: 0.8, side: "#6d5032", rim: "#b08d62" };
MAT[SAND] = { base: "#e2d197", lo: "#d8c587", hi: "#ebdca8", grid: 0.07, w: 0.15, amp: 0.07, freq: 1.5, lip: 1.1, side: "#bfa566", rim: "#f3e8bd" };
MAT[CHARCOAL] = { base: "#403733", lo: "#372f2c", hi: "#4a403b", grid: 0.2, w: 0.1, amp: 0.06, freq: 3, lip: 2, side: "#231c1a", rim: "#5a4d46" };
MAT[GRASS] = { base: "#59ae46", lo: "#52a441", hi: "#62b84c", grid: 0.085, w: 0.14, amp: 0.06, freq: 3.5, lip: 1.9, side: "#3a7f35", rim: "#83cf62" };
MAT[DGRASS] = { base: "#365434", lo: "#304c2f", hi: "#3e5f3a", grid: 0.12, w: 0.14, amp: 0.07, freq: 3.5, lip: 1.9, side: "#1e3320", rim: "#52774a" };
MAT[SNOW] = { base: "#eef3f8", lo: "#e2eaf2", hi: "#f8fbfe", grid: 0.055, w: 0.15, amp: 0.07, freq: 1.5, lip: 2.4, side: "#b4c6da", rim: "#ffffff" };

// neighbour bits. Edges: NW (gx-1), NE (gy-1), SE (gx+1), SW (gy+1); corners: N, E, S, W.
const E_NW = 1, E_NE = 2, E_SE = 4, E_SW = 8, C_N = 16, C_E = 32, C_S = 64, C_W = 128;
// a corner only matters when neither edge beside it is set
function reduceMask(m) {
  if (m & (E_NW | E_NE)) m &= ~C_N;
  if (m & (E_NE | E_SE)) m &= ~C_E;
  if (m & (E_SE | E_SW)) m &= ~C_S;
  if (m & (E_SW | E_NW)) m &= ~C_W;
  return m;
}

// sprite kinds (packed into integer cache keys)
const K_FRINGE = 1, K_SHORE = 2, K_RING = 3, K_CREST = 4, K_GLINT = 5, K_DETAIL = 6, K_DOCKSIDE = 7, K_RIM = 8, K_VEIN = 9, K_RIMFRINGE = 10;
const keyOf = (kind, mat, mask, variant) => (((kind << 4 | mat) << 8 | mask) << 3) | variant;

const TAU = Math.PI * 2;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function rng(seed) { let s = (seed * 2654435761) >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

// one zoom level's worth of sprites
class Level {
  constructor(S) { this.S = S; this.sheets = new Array(NMAT).fill(null); this.map = new Map(); this.pixels = 0; }
}

export class Terrain {
  constructor(deps) {
    this.T = deps.T; this.hash2 = deps.hash2; this.makeCanvas = deps.makeCanvas;
    this.ok = !!this.makeCanvas(2, 2);
    this.level = null;    // sprites being drawn from
    this.next = null;     // sprites being baked for a new zoom
    this.wantS = 0; this.wantAt = 0;
    this.deadline = 0; this.missed = false; this.frame = 0;
    this.tones = new WeakMap(); // world -> tone map
    this.scratch = [];
    const T = this.T, m = this.matOf = new Uint8Array(256).fill(GRASS);
    m[T.WATER] = WATER; m[T.SAND] = SAND; m[T.GRASS] = GRASS; m[T.DIRT] = DIRT; m[T.TILLED] = TILLED; m[T.STONE] = STONE;
    m[T.WOOD] = WOOD; m[T.DOCK] = DOCK; m[T.SNOW] = SNOW; m[T.DGRASS] = DGRASS; m[T.LAVA] = LAVA; m[T.CHARCOAL] = CHARCOAL;
    m[T.CAVE] = CAVE; m[T.FARMLAND] = FARM;
    this.piers = [];
    this.mats = new Uint8Array(0);
    this.nb = new Uint8Array(8); // neighbour materials of the current tile, in bit order
  }

  // flat colour for a tile type (used by the renderer when there is no offscreen canvas)
  baseColor(t, watered) { const m = this.matOf[t]; return MAT[m === TILLED && watered ? TILLED_WET : m].base; }

  // ---------- frame ----------
  // Draws tiles x0..x1 / y0..y1 (already clipped to the world and env.clip). `fish` is called for
  // open-water tiles. Returns false when sprites can't be made here, so the caller can fall back.
  draw(ctx, world, cam, dpr, x0, y0, x1, y1, wave, fish, clip) {
    if (!this.ok) return false;
    const z = cam.zoom, S = Math.min(MAX_SCALE, z * dpr);
    this._pickLevel(S);
    this.frame++;
    const { hash2, matOf, nb } = this, ground = world.ground, W = world.w;
    const hw = HW * z, hh = HH * z, vw = cam.vw, vh = cam.vh;
    const tone = this._tone(world), seen = tone.seen; let stale = false;
    this.ctx = ctx; this.dpr = dpr; this.devS = z * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0); // blit in device pixels: sprites are baked at device resolution
    // material of every tile in range, with a border of NONE so edge tests need no bounds checks
    const gw = Math.max(0, x1 - x0 + 1), gh = Math.max(0, y1 - y0 + 1), P = gw + 2;
    if (this.mats.length < P * (gh + 2)) this.mats = new Uint8Array(P * (gh + 2));
    const mats = this.mats.fill(NONE, 0, P * (gh + 2)), crops = world.crops;
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0, i = gy * W + x0, q = (gy - y0 + 1) * P + 1; gx <= x1; gx++, i++, q++) {
      const t = ground[i]; let m = matOf[t];
      if (seen[i] !== t) stale = true;
      if (m === TILLED && crops) { const c = crops.get(i); if (c && c.watered) m = TILLED_WET; }
      mats[q] = m;
    }
    // Pass 1, bases. Tile bounding boxes of one checkerboard colour pave the screen exactly, so inside a
    // single material every other tile is one opaque box and the tiles between them need no draw at all.
    // Pass 2, everything that lies on top.
    for (let pass = 0; pass < 2; pass++) for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        // same rounding as the entity pass, so props don't shimmer against the ground
        const cx = Math.round(((gx - gy) * HW - cam.x) * z + vw / 2), cy = Math.round(((gx + gy) * HH - cam.y) * z + vh / 2);
        if (cx + hw < -2 || cx - hw > vw + 2 || cy + hh < -2 || cy - hh > vh + 12 * z) continue;
        const q = (gy - y0 + 1) * P + gx - x0 + 1, m = mats[q], X = cx * dpr, Y = cy * dpr;
        if (pass === 0) {
          const box = mats[q - 1] === m && mats[q + 1] === m && mats[q - P] === m && mats[q + P] === m; // all four sides match
          if (box && (gx + gy) & 1 && this._inner(q - 1, m, P) && this._inner(q + 1, m, P) && this._inner(q - P, m, P) && this._inner(q + P, m, P)) continue;
          this._base(m, (gx & 3) | ((gy & 3) << 2), X, Y, box && !((gx + gy) & 1));
          continue;
        }
        // neighbours; anything outside the drawn piece counts as "same", so map edges stay clean
        let uniform = true;
        for (let k = 0; k < 8; k++) { const v = mats[q + (k === 0 ? -1 : k === 1 ? -P : k === 2 ? 1 : k === 3 ? P : k === 4 ? -P - 1 : k === 5 ? 1 - P : k === 6 ? P + 1 : P - 1)]; if (v === NONE || v === m) nb[k] = m; else { nb[k] = v; uniform = false; } }

        if (m === WATER) this._water(X, Y, gx, gy, wave, uniform);
        else if (m === LAVA) this._lava(X, Y, gx, gy, wave, uniform);
        else if (m >= DIRT) this._scatter(m, X, Y, gx, gy);
        if (m === WATER && uniform && fish) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); fish(cx, cy, z, gx, gy, wave); ctx.setTransform(1, 0, 0, 1, 0, 0); }

        if (!uniform && m !== DOCK && m !== WOOD && m !== CAVE) {
          const low = m < DIRT ? DIRT : m + 1; // only DIRT and up have a fringe
          const bed = m >= FARM && m <= TILLED_WET; // plots keep nearly their full diamond: you aim at single tiles there
          for (let k = low; k < NMAT; k++) {
            let mask = 0;
            for (let e = 0; e < 8; e++) if (nb[e] === k) mask |= 1 << e;
            if (mask) this._sprite(m === LAVA && this.rimmed ? K_RIMFRINGE : K_FRINGE, k, reduceMask(mask), ((hash2(gx, gy, 71) * 3) | 0) | (bed ? 4 : 0), X, Y);
          }
        }
      }
    }
    for (let k = 0; k < this.piers.length; k += 3) this._sprite(K_DOCKSIDE, DOCK, this.piers[k + 2], 0, this.piers[k], this.piers[k + 1]);
    this.piers.length = 0;
    if (stale) this._buildTone(world, tone);
    if (tone.any) { // one pass of colour variation over all visible tiles
      const v = this._toneView(tone, clip ? clip.x0 : 0, clip ? clip.y0 : 0, clip ? clip.x1 : W - 1, clip ? clip.y1 : world.h - 1), s = this.devS;
      const dx = Math.round(((v.x - cam.x) * z + vw / 2) * dpr), dy = Math.round(((v.y - cam.y) * z + vh / 2) * dpr);
      // the view is already smooth at quarter size; filtering it again only shows when hugely enlarged
      ctx.imageSmoothingEnabled = s > 2.2;
      ctx.drawImage(v.c, dx, dy, v.c.width * TONE_STEP * s, v.c.height * TONE_STEP * s);
      ctx.imageSmoothingEnabled = true;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.next && !this.missed) { this.level = this.next; this.next = null; } // new zoom fully baked
    return true;
  }

  // Zooming must not re-bake on every wheel tick: stretch the current sprites until the zoom rests,
  // then bake the new size over a few frames while the old sprites cover for what is missing.
  _pickLevel(S) {
    const now = performance.now();
    if (S !== this.wantS) { this.wantS = S; this.wantAt = now; }
    this.missed = false; this.deadline = Infinity;
    if (!this.level) { this.level = new Level(S); return; }
    if (this.level.S === S) { this.next = null; return; }
    if (this.next && this.next.S !== S) this.next = null;
    const ratio = S / this.level.S;
    if (!this.next && (now - this.wantAt > ZOOM_SETTLE_MS || ratio > 1.7 || ratio < 0.55)) this.next = new Level(S);
    if (this.next) this.deadline = now + BAKE_BUDGET_MS;
  }

  _inner(q, m, P) { const a = this.mats; return a[q - 1] === m && a[q + 1] === m && a[q - P] === m && a[q + P] === m; }

  _base(m, cell, X, Y, box) {
    let L = this.next || this.level, s = L.sheets[m];
    if (!s) {
      if (this.next && this.level.sheets[m] && performance.now() > this.deadline) { this.missed = true; L = this.level; s = L.sheets[m]; }
      else { s = L.sheets[m] = this._bakeSheet(m, L.S); L.pixels += (s.w * s.h + s.bw * s.bh) * PERIOD * PERIOD; }
    }
    // one small canvas per cell, not an atlas: browsers cap the source bytes a frame may reference before flushing
    const k = this.devS / L.S, c = (box ? s.box : s.cut)[cell], w = c.width, h = c.height;
    if (k === 1) this.ctx.drawImage(c, Math.round(X) - w / 2, Math.round(Y) - h / 2);
    else this.ctx.drawImage(c, X - w * k / 2 - 1.5, Y - h * k / 2 - 1.5, w * k + 3, h * k + 3); // stretched mid-zoom: a hair larger, so soft edges never show a seam
  }

  _sprite(kind, mat, mask, variant, X, Y) {
    const key = keyOf(kind, mat, mask, variant);
    let L = this.next || this.level, s = L.map.get(key);
    if (!s) {
      const old = this.next && this.level.map.get(key);
      if (old && performance.now() > this.deadline) { this.missed = true; L = this.level; s = old; }
      else {
        s = this._bake(kind, mat, mask, variant, L.S);
        if (L.pixels > MAX_PIXELS) this._evict(L);
        L.map.set(key, s); L.pixels += s.c.width * s.c.height;
      }
    }
    s.used = this.frame;
    const k = this.devS / L.S, w = s.c.width, h = s.c.height;
    if (k === 1) this.ctx.drawImage(s.c, Math.round(X) - s.ox, Math.round(Y) - s.oy);
    else this.ctx.drawImage(s.c, X - s.ox * k, Y - s.oy * k, w * k, h * k);
  }
  _evict(L) { // drop sprites not drawn in the last couple of frames
    for (const [k, s] of L.map) if (s.used < this.frame - 2) { L.map.delete(k); L.pixels -= s.c.width * s.c.height; }
  }

  // ---------- animated tiles ----------
  _water(X, Y, gx, gy, wave, uniform) {
    const { hash2, ctx, nb } = this, S = this.devS;
    const h = hash2(gx, gy, 41), v = (h * 4) | 0;
    // wave crests: light strokes that swell as a slow front passes, drifting a little downhill
    const p = Math.sin(wave * 1.15 + gx * 0.75 - gy * 0.45 + h * 2.2);
    if (p > -0.35) {
      ctx.globalAlpha = (p + 0.35) * 0.6;
      this._sprite(K_CREST, WATER, 0, v, X, Y + p * 1.6 * S);
    }
    if (h > 0.8) { // sun glint, brief
      const g = Math.sin(wave * (1.1 + h * 0.5) + h * 91);
      if (g > 0.82) { ctx.globalAlpha = (g - 0.82) * 5.5; this._sprite(K_GLINT, WATER, 0, v, X, Y); }
    }
    ctx.globalAlpha = 1;
    if (uniform) return;
    let land = 0, dock = 0;
    for (let q = 0; q < 8; q++) { const k = nb[q]; if (k === DOCK) { if (q < 2) dock |= 1 << q; } else if (k !== WATER) land |= 1 << q; }
    if (land) {
      const mask = reduceMask(land);
      this._sprite(K_SHORE, WATER, mask, 0, X, Y);
      // two foam rings lap the shore out of step: the outer one fades as the inner one arrives
      const f = wave * 0.9 + (gx + gy) * 0.22, o = Math.sin(f), n = Math.sin(f - 1.5);
      if (o > 0) { ctx.globalAlpha = o * 0.55; this._sprite(K_RING, WATER, mask, 1, X, Y); }
      if (n > 0) { ctx.globalAlpha = n * 0.75; this._sprite(K_RING, WATER, mask, 0, X, Y); }
      ctx.globalAlpha = 1;
    }
    if ((dock & E_NW) && nb[3] !== WATER) dock |= 4; // the pier reaches the bank here: stop its face at the shore
    if ((dock & E_NE) && nb[2] !== WATER) dock |= 8;
    if (dock) this.piers.push(X, Y, dock); // drawn after the tiles: the face hangs past this diamond
  }

  _lava(X, Y, gx, gy, wave, uniform) {
    const { hash2, ctx, nb } = this, S = this.devS, h = hash2(gx, gy, 7);
    const glow = 0.5 + 0.5 * Math.sin(wave * 1.3 + gx * 0.8 + gy * 0.6 + h * 2);
    if (glow > 0.4) { ctx.globalAlpha = (glow - 0.4) * 1.5; this._sprite(K_VEIN, LAVA, (gx & 3) | ((gy & 3) << 2), 0, X, Y); }
    ctx.globalAlpha = 1;
    if (!uniform) {
      let land = 0, one = -1;
      for (let q = 0; q < 8; q++) if (nb[q] !== LAVA) { land |= 1 << q; one = one === -1 || one === nb[q] ? nb[q] : -2; }
      this.rimmed = one >= DIRT; // a single bank material: its fringe sprite carries the glowing rim
      if (land && !this.rimmed) this._sprite(K_RIM, LAVA, reduceMask(land), 0, X, Y);
    }
    if (h > 0.82) { // rising ember
      const t = (wave * 0.5 + h * 7) % 1, r = 2.6 * S * (1 - t * 0.5);
      ctx.globalAlpha = 0.9 * (1 - t); ctx.fillStyle = "#ffd76a";
      ctx.fillRect(X + ((h - 0.91) * 150 + Math.sin(t * 5 + h * 9) * 2) * S - r / 2, Y - t * 20 * S - r / 2, r, r);
      ctx.globalAlpha = 1;
    }
  }

  // sparse ground dressing: which tiles get one, and which sprite
  _scatter(m, X, Y, gx, gy) {
    const h = this.hash2(gx, gy, 555), p = SCATTER[m];
    if (h >= p) return;
    const ox = (this.hash2(gx, gy, 33) - 0.5) * 22 * this.devS, oy = (this.hash2(gx, gy, 37) - 0.5) * 10 * this.devS;
    this._sprite(K_DETAIL, m, (this.hash2(gx, gy, 45) * 4) | 0, (h / p * 8) | 0, X + ox, Y + oy);
  }

  // ---------- tone map ----------
  _tone(world) {
    let t = this.tones.get(world);
    if (!t || t.seen.length !== world.ground.length) {
      t = { c: this.makeCanvas(world.w, world.h), seen: new Uint8Array(world.ground.length), any: false, noise: null };
      this.tones.set(world, t); this._buildTone(world, t);
    }
    return t;
  }
  // the tone map projected to the ground plane at 1/TONE_STEP size, for the current map piece
  _toneView(tone, x0, y0, x1, y1) {
    const o = tone.view; if (o && o.x0 === x0 && o.y0 === y0 && o.x1 === x1 && o.y1 === y1) return o;
    const x = (x0 - y1 - 1) * HW, y = (x0 + y0 - 1) * HH, k = 1 / TONE_STEP, w = x1 - x0 + 1, h = y1 - y0 + 1;
    const c = this.makeCanvas(Math.ceil((w + h) * HW * k), Math.ceil((w + h) * HH * k)), g = c.getContext("2d");
    g.setTransform(HW * k, HH * k, -HW * k, HH * k, -x * k, -y * k);
    g.drawImage(tone.c, x0, y0, w, h, x0 - 0.5, y0 - 0.5, w, h);
    return (tone.view = { c, x, y, x0, y0, x1, y1 });
  }
  _buildTone(world, tone) {
    tone.view = null;
    const w = world.w, h = world.h, n = w * h, { matOf, hash2 } = this, g = tone.c.getContext("2d");
    if (!tone.noise) { // broad meadow patches + a finer octave
      tone.noise = new Float32Array(n);
      const sm = (t) => t * t * (3 - 2 * t);
      const vn = (x, y, s) => { const xi = Math.floor(x), yi = Math.floor(y), fx = sm(x - xi), fy = sm(y - yi); const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s); return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy; };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) tone.noise[y * w + x] = (vn(x / 6.5, y / 6.5, 901) * 0.68 + vn(x / 2.7, y / 2.7, 902) * 0.32 - 0.5) * 2;
    }
    tone.seen.set(world.ground);
    // distance (tiles) from water to the nearest bank, and from ground to the nearest lava
    const depth = new Uint8Array(n).fill(9), heat = new Uint8Array(n).fill(9);
    for (let i = 0; i < n; i++) { const m = matOf[world.ground[i]]; if (m !== WATER) depth[i] = 0; if (m === LAVA) heat[i] = 0; }
    for (let pass = 0; pass < 5; pass++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      for (const f of [depth, heat]) {
        if (f[i] !== 9) continue;
        if ((x && f[i - 1] === pass) || (x < w - 1 && f[i + 1] === pass) || (y && f[i - w] === pass) || (y < h - 1 && f[i + w] === pass)) f[i] = pass + 1;
      }
    }
    const img = g.createImageData(w, h), px = img.data; let any = false;
    for (let i = 0; i < n; i++) {
      const m = matOf[world.ground[i]], v = tone.noise[i], up = clamp01(v), dn = clamp01(-v);
      let r = 0, gr = 0, b = 0, a = 0;
      if (m === WATER) { r = 14; gr = 62; b = 150; a = Math.min(0.46, Math.max(0, depth[i] - 1) * 0.17); }
      else if (m === GRASS) { if (v > 0) { r = 214; gr = 222; b = 74; a = up * 0.42; } else { r = 8; gr = 84; b = 66; a = dn * 0.38; } }
      else if (m === DGRASS) { if (v > 0) { r = 128; gr = 140; b = 70; a = up * 0.32; } else { r = 10; gr = 18; b = 34; a = dn * 0.5; } }
      else if (m === SNOW) { if (v > 0) { r = 255; gr = 252; b = 240; a = up * 0.5; } else { r = 120; gr = 158; b = 208; a = dn * 0.4; } }
      else if (m === SAND) { if (v > 0) { r = 255; gr = 242; b = 196; a = up * 0.4; } else { r = 196; gr = 140; b = 72; a = dn * 0.36; } }
      else if (m === STONE || m === DIRT) { if (v > 0) { r = 255; gr = 240; b = 205; a = up * 0.16; } else { r = 50; gr = 44; b = 60; a = dn * 0.2; } }
      else if (m === CHARCOAL || m === CAVE) { r = 8; gr = 5; b = 10; a = dn * 0.4; }
      const x = i % w; // a strong tint would bleed half a tile into a different neighbour
      if ((m === GRASS || m === DGRASS) && ((x && matOf[world.ground[i - 1]] !== m) || (x < w - 1 && matOf[world.ground[i + 1]] !== m) || (i >= w && matOf[world.ground[i - w]] !== m) || (i < n - w && matOf[world.ground[i + w]] !== m))) a *= 0.4;
      if (m !== LAVA && heat[i] < 3 && m !== WATER) { const k = heat[i] === 1 ? 0.15 : 0.04; r += (255 - r) * (k / (k + a)); gr += (96 - gr) * (k / (k + a)); b += (20 - b) * (k / (k + a)); a = a + k * (1 - a); }
      px[i * 4] = r; px[i * 4 + 1] = gr; px[i * 4 + 2] = b; px[i * 4 + 3] = a * 255;
      if (a > 0) any = true;
    }
    g.putImageData(img, 0, 0); tone.any = any;
  }

  // ---------- baking ----------
  _scratch(i, w, h) { // reused work canvases, cleared on every take
    let c = this.scratch[i];
    if (!c || c.width < w || c.height < h) c = this.scratch[i] = this.makeCanvas(Math.max(w, c ? c.width : 0), Math.max(h, c ? c.height : 0));
    const g = c.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; g.clearRect(0, 0, c.width, c.height);
    return g;
  }
  // the tile diamond, grown past its true edge so neighbours overlap (rounding + antialiasing never leave a gap)
  // `grow` 0: see-through overlays keep to the true edge, or the doubled strip would show as a line
  _diamond(g, cx, cy, S, grow = 1) {
    const e = grow ? 2.6 * Math.max(1, this.dpr || 1) : 0.6, hw = HW * S + e, hh = HH * S + e / 2;
    g.beginPath(); g.moveTo(cx, cy - hh); g.lineTo(cx + hw, cy); g.lineTo(cx, cy + hh); g.lineTo(cx - hw, cy); g.closePath();
  }
  _cell(S) { const e = Math.ceil(2.6 * Math.max(1, this.dpr || 1)) + 1; return { w: 2 * Math.ceil(HW * S + e), h: 2 * Math.ceil(HH * S + e) }; }

  // Paint one seamless PERIOD x PERIOD patch and cut it into 16 diamonds.
  _bakeSheet(m, S) {
    const { w, h } = this._cell(S), M = MAT[m];
    const pad = 8 * S, pw = Math.ceil(PERIOD * 2 * HW * S + pad * 2), ph = Math.ceil(PERIOD * 2 * HH * S + pad * 2);
    const ox = pw / 2, oy = pad, p = this._scratch(0, pw, ph);
    p.fillStyle = M.base; p.fillRect(0, 0, pw, ph);
    const P = new Painter(p, S, ox, oy, m * 97 + 11);
    (PAINT[m] || PAINT[GRASS])(P, M);
    if (M.grid) { // quiet tile lines
      P.flat(); const pale = m === SNOW || m === SAND;
      p.strokeStyle = m === SNOW ? "#5c7fa8" : m === SAND ? "#7a5a20" : "#04140a"; p.globalAlpha = M.grid * (pale ? 2 : 1.5); p.lineWidth = Math.max(1, S * 0.8) / (HH * 2.24 * S);
      p.beginPath(); for (let k = 0; k <= PERIOD; k++) { p.moveTo(k, -0.7); p.lineTo(k, PERIOD + 0.7); p.moveTo(-0.7, k); p.lineTo(PERIOD + 0.7, k); } p.stroke();
      p.globalAlpha = 1;
    }
    p.setTransform(1, 0, 0, 1, 0, 0);
    const e = Math.ceil(Math.max(1, this.dpr || 1)), bw = Math.min(w, 2 * Math.ceil(HW * S + e)), bh = Math.min(h, 2 * Math.ceil(HH * S + e));
    const cut = [], box = []; // the tile's diamond, and its whole bounding box (opaque)
    for (let v = 0; v < PERIOD; v++) for (let u = 0; u < PERIOD; u++) {
      const sx = ox + (u - v) * HW * S, sy = oy + (u + v + 1) * HH * S; // this tile's centre inside the patch
      const c = this.makeCanvas(w, h), g = c.getContext("2d");
      this._diamond(g, w / 2, h / 2, S); g.clip(); g.drawImage(p.canvas, w / 2 - sx, h / 2 - sy);
      const b = this.makeCanvas(bw, bh); b.getContext("2d", { alpha: false }).drawImage(p.canvas, bw / 2 - sx, bh / 2 - sy);
      cut.push(c); box.push(b);
    }
    return { cut, box, w, h, bw, bh };
  }

  // Fill `mask`'s contour (tile space, 0..1 on each axis) reaching `extra` further in than the material's own width.
  _contour(g, S, cx, cy, mask, M, seed, extra) {
    const w0 = M.w + extra, amp = M.amp, R = M.round || 0.24;
    g.setTransform(HW * S, HH * S, -HW * S, HH * S, cx, cy - HH * S);
    // (a: along the edge, d: distance from it) -> tile space, per edge
    const at = [(a, d) => [d, a], (a, d) => [a, d], (a, d) => [1 - d, a], (a, d) => [a, 1 - d]];
    for (let e = 0; e < 4; e++) {
      if (!(mask & (1 << e))) continue;
      const r = rng(seed * 31 + e * 7 + 3), p1 = r() * TAU, p2 = r() * TAU, k = 0.8 + r() * 0.5;
      g.beginPath(); g.moveTo(...at[e](-0.12, -0.12)); g.lineTo(...at[e](-0.12, w0));
      const N = 22;
      for (let i = 0; i <= N; i++) { // the wobble is pinned to zero at both tile corners
        const a = i / N, pin = Math.min(1, Math.sin(Math.PI * a) * 1.6);
        g.lineTo(...at[e](a, Math.max(0.02, w0 + amp * pin * (Math.sin(a * M.freq * TAU * 0.5 * k + p1) * 0.65 + Math.sin(a * M.freq * TAU * 1.3 + p2) * 0.35))));
      }
      g.lineTo(...at[e](1.12, w0)); g.lineTo(...at[e](1.12, -0.12)); g.closePath(); g.fill();
    }
    // corners: [corner bit, edge pair, tile-space mapping from (x,y) measured inward from the corner]
    const cs = [[C_N, E_NW | E_NE, (x, y) => [x, y]], [C_E, E_NE | E_SE, (x, y) => [1 - x, y]], [C_S, E_SE | E_SW, (x, y) => [1 - x, 1 - y]], [C_W, E_SW | E_NW, (x, y) => [x, 1 - y]]];
    for (const [bit, pair, f] of cs) {
      if ((mask & pair) === pair) { // two edges meet: round the inside of the bend
        const q = w0 + R;
        g.beginPath(); g.moveTo(...f(-0.12, -0.12)); g.lineTo(...f(q, -0.12)); g.lineTo(...f(q, w0)); g.quadraticCurveTo(...f(w0, w0), ...f(w0, q)); g.lineTo(...f(-0.12, q)); g.closePath(); g.fill();
      } else if (mask & bit) { // only the diagonal: a small rounded nub that joins the neighbours' fringes
        const q = w0 * 0.56;
        g.beginPath(); g.moveTo(...f(-0.12, -0.12)); g.lineTo(...f(w0, -0.12)); g.lineTo(...f(w0, 0));
        g.bezierCurveTo(...f(w0, q), ...f(q, w0), ...f(0, w0)); g.lineTo(...f(-0.12, w0)); g.closePath(); g.fill();
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
  // a solid-colour silhouette of the contour, on scratch canvas `slot`
  _shape(slot, w, h, S, color, mask, M, seed, extra) {
    const g = this._scratch(slot, w, h); g.fillStyle = color;
    this._contour(g, S, w / 2, h / 2, mask, M, seed, extra);
    return g;
  }

  _paintRim(g, w, h, S, mask) { // lava cooling, then glowing, against the bank
    const SH = { w: 0.13, amp: 0.05, freq: 2.5 };
    g.globalAlpha = 0.22;
    for (let k = 3; k >= 1; k--) g.drawImage(this._shape(1, w, h, S, "#7a1c08", mask, SH, 3, 0.06 + k * 0.05).canvas, 0, 0);
    g.globalAlpha = 0.95; g.drawImage(this._shape(1, w, h, S, "#ffd45a", mask, SH, 3, 0.045).canvas, 0, 1.2 * S);
    g.globalAlpha = 1;
  }

  _bake(kind, mat, mask, variant, S) {
    if (kind === K_DETAIL || kind === K_CREST || kind === K_GLINT) {
      const w = Math.ceil((kind === K_CREST ? 58 : 38) * S), h = Math.ceil(24 * S), c = this.makeCanvas(w, h), g = c.getContext("2d");
      const ox = Math.round(w / 2), oy = Math.round(h * (kind === K_DETAIL ? 0.62 : 0.5));
      g.translate(ox, oy); g.scale(S, S);
      if (kind === K_CREST) paintCrest(g, variant); else if (kind === K_GLINT) paintGlint(g, variant); else { if (mask & 1) g.scale(-1, 1); paintDetail(g, mat, variant, mask); }
      return { c, ox, oy, used: 0 };
    }
    const { w, h } = this._cell(S), cx = w / 2, cy = h / 2, trim = kind !== K_VEIN && kind !== K_DOCKSIDE;
    const c = trim ? null : this.makeCanvas(w, h), g = trim ? this._scratch(2, w, h) : c.getContext("2d");
    g.save();
    if (kind !== K_DOCKSIDE) { this._diamond(g, cx, cy, S, kind === K_FRINGE || kind === K_RIMFRINGE ? 1 : 0); g.clip(); }
    const M = (kind === K_FRINGE || kind === K_RIMFRINGE) && (variant & 4) ? { ...MAT[mat], w: 0.055, amp: 0.025, round: 0.1, lip: MAT[mat].lip * 0.7 } : MAT[mat];
    if (kind === K_RIM || kind === K_RIMFRINGE) this._paintRim(g, w, h, S, mask);
    if (kind === K_FRINGE || kind === K_RIMFRINGE) {
      const seed = mat * 13 + mask * 5 + variant * 101;
      const cut = (color) => this._shape(1, w, h, S, color, mask, M, seed, 0).canvas;
      g.globalAlpha = 0.2; g.drawImage(cut("#0b1220"), 0, (M.lip + 1.7) * S);           // contact shadow on the lower ground
      g.globalAlpha = 1; const side = cut(M.side);                                        // the lip, visible where the edge faces us
      for (let k = 1; k <= Math.ceil(M.lip * S); k++) g.drawImage(side, 0, Math.min(k, M.lip * S));
      g.drawImage(cut(M.rim), 0, -0.9 * S);                                               // light catching the far edge
      const top = this._shape(1, w, h, S, "#000", mask, M, seed, 0);
      top.globalCompositeOperation = "source-in";
      const lv = this.next && this.next.S === S ? this.next : this.level, sh = lv.sheets[mat] || (lv.sheets[mat] = this._bakeSheet(mat, S));
      // the scratch canvas may be larger than the cell; only the cell is textured
      top.drawImage(sh.cut[(variant & 3) * 5], 0, 0);
      g.drawImage(top.canvas, 0, 0, w, h, 0, 0, w, h);
    } else if (kind === K_SHORE) {
      const SH = { w: 0.13, amp: 0.045, freq: 2 };
      for (let k = 6; k >= 1; k--) { g.globalAlpha = 0.13; g.drawImage(this._shape(1, w, h, S, "#8fe6ee", mask, SH, 5, 0.03 + k * 0.085).canvas, 0, 0); } // shallows
      g.globalAlpha = 0.85; g.drawImage(this._shape(1, w, h, S, "#e9fbff", mask, SH, 5, 0.055).canvas, 0, 0.8 * S); // standing foam
      g.globalAlpha = 0.28; g.drawImage(this._shape(1, w, h, S, "#0d3d6e", mask, SH, 5, 0.01).canvas, 0, 2.6 * S);   // bank's shade on the water
    } else if (kind === K_RING) {
      const SH = { w: 0.13, amp: 0.06, freq: 2.6 }, d = variant ? 0.27 : 0.15;
      const f = this._shape(1, w, h, S, "#f2fdff", mask, SH, 9 + variant, d + 0.035);
      f.globalCompositeOperation = "destination-out"; f.fillStyle = "#000";
      this._contour(f, S, cx, cy, mask, SH, 9 + variant, d);
      g.drawImage(f.canvas, 0, 0);
    } else if (kind === K_VEIN) {
      const pad = 8 * S, pw = Math.ceil(PERIOD * 2 * HW * S + pad * 2), ph = Math.ceil(PERIOD * 2 * HH * S + pad * 2), p = this._scratch(0, pw, ph);
      const u = mask & 3, v = mask >> 2;
      lavaCracks(new Painter(p, S, pw / 2, pad, 5), "#ffe98a", 0.045, "#ffb03a", 0.12);
      p.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(p.canvas, cx - (pw / 2 + (u - v) * HW * S), cy - (pad + (u + v + 1) * HH * S));
    } else if (kind === K_DOCKSIDE) { // the pier's near face and its shade on the water
      const H = 5 * S;
      const run = (x, end) => {
        g.save(); if (end) { this._diamond(g, cx, cy, S); g.clip(); }
        g.fillStyle = "rgba(10,44,84,0.34)"; g.beginPath(); g.moveTo(cx, cy - HH * S); g.lineTo(cx + x, cy); g.lineTo(cx + x, cy + H * 2.1); g.lineTo(cx, cy - HH * S + H * 2.1); g.fill();
        g.fillStyle = x < 0 ? "#5d4022" : "#7a5630"; g.beginPath(); g.moveTo(cx, cy - HH * S - 2 * S); g.lineTo(cx + x, cy - 2 * S); g.lineTo(cx + x, cy + H); g.lineTo(cx, cy - HH * S + H); g.fill();
        g.fillStyle = "rgba(30,18,8,0.55)"; for (let k = 0; k < 2; k++) { const f = 0.25 + k * 0.5; g.fillRect(cx + x * f - 1.5 * S, cy - HH * S * (1 - f) - S, 3 * S, H + 3 * S); } // posts
        g.restore();
      };
      if (mask & E_NW) run(-HW * S, mask & 4);
      if (mask & E_NE) run(HW * S, mask & 8);
    }
    g.restore();
    if (!trim) return { c, ox: cx, oy: cy, used: 0 };
    // most overlays hug one or two edges: keep only the part of the cell they can reach
    const d = Math.min(1.1, REACH[kind] + (kind === K_FRINGE ? M.w + M.amp : 0)), lo = -0.1, hi = 1.1, down = (kind === K_FRINGE || kind === K_RIMFRINGE) ? M.lip + 2.5 : 3.5;
    let l = w, t = h, r = 0, b = 0;
    const grow = (u0, u1, v0, v1) => { l = Math.min(l, cx + (u0 - v1) * HW * S); r = Math.max(r, cx + (u1 - v0) * HW * S); t = Math.min(t, cy + (u0 + v0 - 1) * HH * S - S * 1.5); b = Math.max(b, cy + (u1 + v1 - 1) * HH * S + down * S); };
    if (mask & E_NW) grow(lo, d, lo, hi); if (mask & E_NE) grow(lo, hi, lo, d); if (mask & E_SE) grow(1 - d, hi, lo, hi); if (mask & E_SW) grow(lo, hi, 1 - d, hi);
    if (mask & C_N) grow(lo, d, lo, d); if (mask & C_E) grow(1 - d, hi, lo, d); if (mask & C_S) grow(1 - d, hi, 1 - d, hi); if (mask & C_W) grow(lo, d, 1 - d, hi);
    l = Math.max(0, Math.floor(l)); t = Math.max(0, Math.floor(t)); r = Math.min(w, Math.ceil(r)); b = Math.min(h, Math.ceil(b));
    const o = this.makeCanvas(Math.max(1, r - l), Math.max(1, b - t)); o.getContext("2d").drawImage(g.canvas, -l, -t);
    return { c: o, ox: cx - l, oy: cy - t, used: 0 };
  }
}
// how far into the tile each trimmed overlay reaches (tiles)
const REACH = []; REACH[K_FRINGE] = 0.02; REACH[K_SHORE] = 0.74; REACH[K_RING] = 0.52; REACH[K_RIM] = REACH[K_RIMFRINGE] = 0.42;

// ---------- material painting ----------
// Works in tile space over [0,PERIOD]^2; every feature near a border is repeated on the far side so the patch wraps.
class Painter {
  constructor(g, S, ox, oy, seed) { this.g = g; this.S = S; this.ox = ox; this.oy = oy; this.rnd = rng(seed); }
  flat() { this.g.setTransform(HW * this.S, HH * this.S, -HW * this.S, HH * this.S, this.ox, this.oy); } // lie on the ground
  wrap(u, v, r, fn) { // call fn at every wrapped copy whose reach touches the patch
    const m = r + 0.75;
    for (let a = -PERIOD; a <= PERIOD; a += PERIOD) for (let b = -PERIOD; b <= PERIOD; b += PERIOD) {
      const x = u + a, y = v + b;
      if (x > -m && x < PERIOD + m && y > -m && y < PERIOD + m) fn(x, y);
    }
  }
  // soft-toned irregular patches lying on the ground
  mottle(colors, count, rMin, rMax, alpha) {
    const { g, rnd } = this; this.flat(); g.globalAlpha = alpha;
    for (let i = 0; i < count; i++) {
      const u = rnd() * PERIOD, v = rnd() * PERIOD, r = rMin + rnd() * (rMax - rMin), k = 0.55 + rnd() * 0.6, a = rnd() * Math.PI, p = rnd() * TAU;
      g.fillStyle = colors[(rnd() * colors.length) | 0];
      this.wrap(u, v, r * 1.3, (x, y) => {
        g.beginPath();
        for (let q = 0; q < 14; q++) { const t = q / 14 * TAU, rr = r * (1 + 0.2 * Math.sin(t * 3 + p)); const ex = Math.cos(t) * rr, ey = Math.sin(t) * rr * k; g.lineTo(x + ex * Math.cos(a) - ey * Math.sin(a), y + ex * Math.sin(a) + ey * Math.cos(a)); }
        g.closePath(); g.fill();
      });
    }
    g.globalAlpha = 1;
  }
  // upright marks, drawn in screen units at a ground position
  marks(count, reach, fn) {
    const { g, S, rnd } = this;
    for (let i = 0; i < count; i++) {
      const u = rnd() * PERIOD, v = rnd() * PERIOD, a = rnd(), b = rnd();
      this.wrap(u, v, reach, (x, y) => { g.setTransform(S, 0, 0, S, this.ox + (x - y) * HW * S, this.oy + (x + y) * HH * S); fn(g, a, b); });
    }
  }
}

function grassPaint(P, M, blades) {
  P.mottle([M.lo, M.hi, M.lo, M.hi, M.base], 90, 0.14, 0.42, 0.55);
  P.g.lineCap = "round";
  P.marks(150, 0.15, (g, a, b) => { // small blade pairs
    g.strokeStyle = b > 0.5 ? blades[0] : blades[1]; g.globalAlpha = 0.5; g.lineWidth = 0.9;
    g.beginPath(); g.moveTo(-1.2, 0); g.lineTo(-1.9 - a, -2.2 - a); g.moveTo(0.6, 0.2); g.lineTo(0.9 + a, -2.6 - b); g.stroke();
  });
  P.g.globalAlpha = 1;
}
// boards lying along the gx axis: `n` per tile, broken at staggered joints
function planks(P, n, tones, gap, nail) {
  const { g, rnd } = P; P.flat();
  g.fillStyle = gap; g.fillRect(-0.8, -0.8, PERIOD + 1.6, PERIOD + 1.6);
  const bw = 1 / n, q = 0.022;
  for (let r = -n; r < PERIOD * n + n; r++) {
    const row = (r + PERIOD * n) % (PERIOD * n), h = rng(row * 17 + 5), off = h() * 2;
    for (let s = -4; s < PERIOD + 1; s += 2) {
      const tone = tones[(rng(row * 31 + ((s + PERIOD * 2) % PERIOD) * 7)() * tones.length) | 0], x = s + off, y = r * bw;
      g.fillStyle = tone; g.fillRect(x + q, y + q, 2 - q * 2, bw - q * 2);
      g.fillStyle = "rgba(255,232,190,0.16)"; g.fillRect(x + q, y + q, 2 - q * 2, 0.03);
      g.fillStyle = "rgba(50,28,10,0.16)"; g.fillRect(x + 0.2, y + bw * (0.35 + h() * 0.15), 0.9, 0.018); g.fillRect(x + 0.9, y + bw * 0.68, 0.8, 0.018);
      if (nail) { g.fillStyle = "rgba(48,30,14,0.6)"; g.fillRect(x + 0.07, y + bw * 0.42, 0.035, 0.035); g.fillRect(x + 1.9, y + bw * 0.42, 0.035, 0.035); }
    }
  }
}
function furrows(P, M, wet) {
  const { g } = P, n = 4; P.flat();
  for (let r = -n; r < PERIOD * n + n; r++) {
    const y = r / n, b = 1 / n;
    g.fillStyle = M.lo; g.fillRect(-0.8, y, PERIOD + 1.6, b * 0.42);
    g.fillStyle = M.base; g.fillRect(-0.8, y + b * 0.42, PERIOD + 1.6, b * 0.3);
    g.fillStyle = M.hi; g.fillRect(-0.8, y + b * 0.66, PERIOD + 1.6, b * 0.2);
  }
  P.marks(120, 0.1, (q, a, b) => { q.globalAlpha = 0.7; q.fillStyle = b > 0.5 ? M.hi : M.lo; q.beginPath(); q.ellipse(0, 0, 0.9 + a * 1.1, 0.6 + a * 0.6, 0, 0, TAU); q.fill(); });
  if (wet) P.marks(46, 0.1, (q, a) => { q.globalAlpha = 0.34; q.fillStyle = "#9cc4e0"; q.beginPath(); q.ellipse(0, 0, 2 + a * 2, 0.7, -0.46, 0, TAU); q.fill(); }); // damp sheen
  P.g.globalAlpha = 1;
}
function pebbles(P, count, tones) {
  P.marks(count, 0.12, (g, a, b) => {
    const r = 0.8 + a * 1.1;
    g.fillStyle = "rgba(30,20,10,0.28)"; g.beginPath(); g.ellipse(0.5, 0.6, r, r * 0.65, 0, 0, TAU); g.fill();
    g.fillStyle = tones[(b * tones.length) | 0]; g.beginPath(); g.ellipse(0, 0, r, r * 0.65, 0, 0, TAU); g.fill();
  });
}
// jittered-grid cells; the gaps between them are the cracks
function cellsOf(n, seed) {
  const r = rng(seed), pts = [], at = (i, j) => pts[((j + n * 2) % n) * n + ((i + n * 2) % n)];
  for (let i = 0; i < n * n; i++) pts.push([0.2 + r() * 0.6, 0.2 + r() * 0.6]);
  return (i, j) => { const p = at(i, j); return [(i + p[0]) * PERIOD / n, (j + p[1]) * PERIOD / n]; };
}
function eachPlate(n, seed, fn) { // quads between four jittered points, wrapped
  const at = cellsOf(n, seed);
  for (let j = -2; j < n + 2; j++) for (let i = -2; i < n + 2; i++) fn([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], rng(((j + n * 2) % n) * 57 + ((i + n * 2) % n) * 13 + seed));
}
function plate(g, q, inset, round) { // shrink toward the centre and round the corners
  const mx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, my = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  const p = q.map(([x, y]) => { const d = Math.hypot(x - mx, y - my) || 1, k = 1 - inset / d; return [mx + (x - mx) * k, my + (y - my) * k]; });
  g.beginPath();
  for (let i = 0; i < 4; i++) { const a = p[i], b = p[(i + 1) % 4], c = p[(i + 3) % 4]; g.lineTo(a[0] + (c[0] - a[0]) * round, a[1] + (c[1] - a[1]) * round); g.quadraticCurveTo(a[0], a[1], a[0] + (b[0] - a[0]) * round, a[1] + (b[1] - a[1]) * round); }
  g.closePath();
}
function lavaCracks(P, core, cw, halo, hw) {
  const { g } = P; P.flat(); g.lineJoin = "round"; g.lineCap = "round";
  for (const [col, w, a] of [[halo, hw, 0.6], [core, cw, 1]]) {
    g.strokeStyle = col; g.lineWidth = w; g.globalAlpha = a;
    eachPlate(6, 5, (q, r) => { if (r() < 0.75) { plate(g, q, 0.03, 0.3); g.stroke(); } });
  }
  g.globalAlpha = 1;
}

const PAINT = [];
PAINT[GRASS] = (P, M) => grassPaint(P, M, ["#3f8f39", "#86d064"]);
PAINT[DGRASS] = (P, M) => grassPaint(P, M, ["#233c25", "#587d4e"]);
PAINT[DIRT] = (P, M) => { P.mottle([M.lo, M.hi], 70, 0.12, 0.4, 0.5); pebbles(P, 46, ["#b09a7a", "#7a5c3a", "#a88a62"]); };
PAINT[SAND] = (P, M) => {
  P.mottle([M.lo, M.hi], 46, 0.2, 0.55, 0.4);
  const { g, rnd } = P; P.flat(); g.lineCap = "round"; // wind ripples: paired light and shade, broken into runs
  for (let k = 0; k < 26; k++) {
    const u = rnd() * PERIOD, v = rnd() * PERIOD, L = 0.7 + rnd() * 0.9, p = rnd() * TAU;
    P.wrap(u, v, L + 0.1, (x, y) => {
      for (const [col, o] of [["rgba(176,142,82,0.2)", 0], ["rgba(255,248,216,0.4)", 0.035]]) {
        g.strokeStyle = col; g.lineWidth = 0.028; g.beginPath();
        for (let i = 0; i <= 10; i++) { const t = i / 10 * L, w = Math.sin(t * 4 + p) * 0.035; g.lineTo(x + t * 0.75 + w + o, y - t * 0.65 + w + o); }
        g.stroke();
      }
    });
  }
};
PAINT[SNOW] = (P, M) => {
  P.mottle([M.lo, M.hi, M.hi], 44, 0.25, 0.65, 0.5);
  P.marks(40, 0.1, (g, a, b) => { g.globalAlpha = 0.9; g.fillStyle = b > 0.35 ? "#ffffff" : "#c3d5e8"; const r = 0.7 + a * 0.5; g.beginPath(); g.moveTo(0, -r); g.lineTo(r, 0); g.lineTo(0, r); g.lineTo(-r, 0); g.fill(); });
  P.g.globalAlpha = 1;
};
PAINT[CHARCOAL] = (P, M) => {
  const { g } = P; P.flat(); g.fillStyle = "#292220"; g.fillRect(-0.8, -0.8, PERIOD + 1.6, PERIOD + 1.6);
  eachPlate(7, 23, (q, r) => { g.fillStyle = [M.base, M.lo, M.hi, M.base][(r() * 4) | 0]; plate(g, q, 0.02, 0.2); g.fill(); });
  P.marks(26, 0.1, (q, a, b) => { q.fillStyle = b > 0.7 ? "rgba(255,132,48,0.75)" : "rgba(120,106,98,0.5)"; q.fillRect(0, 0, 1 + a, 1 + a * 0.6); });
};
PAINT[CAVE] = (P, M) => {
  const { g } = P; P.flat(); g.fillStyle = "#161413"; g.fillRect(-0.8, -0.8, PERIOD + 1.6, PERIOD + 1.6);
  eachPlate(6, 41, (q, r) => { g.fillStyle = [M.base, M.lo, M.hi][(r() * 3) | 0]; plate(g, q, 0.018, 0.22); g.fill(); });
  pebbles(P, 24, ["#38332f", "#2c2826"]);
};
PAINT[FARM] = (P, M) => { // packed, ready to hoe: crumbly, no furrows
  P.mottle([M.lo, M.hi, M.lo], 90, 0.08, 0.24, 0.6);
  P.marks(110, 0.1, (g, a, b) => { const r = 0.8 + a * 1.2; g.fillStyle = "rgba(24,14,6,0.4)"; g.beginPath(); g.ellipse(0.4, 0.6, r, r * 0.6, 0, 0, TAU); g.fill(); g.fillStyle = b > 0.4 ? M.hi : "#7a5a3c"; g.beginPath(); g.ellipse(0, 0, r, r * 0.6, 0, 0, TAU); g.fill(); });
};
PAINT[TILLED] = (P, M) => furrows(P, M, false);
PAINT[TILLED_WET] = (P, M) => furrows(P, M, true);
PAINT[DOCK] = (P) => planks(P, 3, ["#a9804c", "#9d7543", "#b38a55", "#967040"], "#4a3118", true);
PAINT[WOOD] = (P) => planks(P, 4, ["#a57a4c", "#9c7145", "#ad8354", "#a1764a"], "#6e4c2b", false);
PAINT[STONE] = (P) => { // dressed flagstones: three courses per tile, so joints still mark the tile grid
  const { g } = P, tones = ["#aca393", "#a39a8a", "#b5ac9c", "#9b9283", "#a89f8f"]; P.flat();
  g.fillStyle = "#756c5e"; g.fillRect(-0.8, -0.8, PERIOD + 1.6, PERIOD + 1.6);
  const rows = PERIOD * 3, bh = 1 / 3, q = 0.018;
  for (let r = -3; r < rows + 3; r++) {
    const row = (r + rows) % rows, R = rng(row * 77 + 9), cuts = []; let x = R() * 0.4;
    const x0 = x; while (x < x0 + PERIOD - 0.62) { cuts.push(x); x += 0.36 + R() * 0.3; } cuts.push(x);
    const list = cuts.map((a, i) => [a, i + 1 < cuts.length ? cuts[i + 1] : x0 + PERIOD, tones[(R() * tones.length) | 0]]);
    for (const [a, b, tone] of list) for (const o of [-PERIOD, 0, PERIOD]) {
      const X = a + o + q, Y = r * bh + q, L = b - a - q * 2, H = bh - q * 2;
      if (X > PERIOD + 0.8 || X + L < -0.8) continue;
      const box = (x2, y2, l2, h2) => { const k = 0.035; g.beginPath(); g.moveTo(x2 + k, y2); g.lineTo(x2 + l2 - k, y2); g.lineTo(x2 + l2, y2 + k); g.lineTo(x2 + l2, y2 + h2 - k); g.lineTo(x2 + l2 - k, y2 + h2); g.lineTo(x2 + k, y2 + h2); g.lineTo(x2, y2 + h2 - k); g.lineTo(x2, y2 + k); g.closePath(); g.fill(); };
      g.fillStyle = "#8a8173"; box(X, Y, L, H);                                    // shaded near side
      g.fillStyle = "#c3baa9"; box(X, Y, L - 0.022, H - 0.022);                    // lit far side
      g.fillStyle = tone; box(X + 0.02, Y + 0.02, L - 0.042, H - 0.042);           // face
    }
  }
};
PAINT[WATER] = (P) => { P.mottle(["#4fafe9", "#40a0e0"], 40, 0.25, 0.6, 0.35); };
PAINT[LAVA] = (P) => { // glowing melt with cooled plates drifting on it
  const { g } = P; P.mottle(["#ff8f2a", "#e65c14", "#ff7a1e"], 50, 0.2, 0.5, 0.6); P.flat();
  eachPlate(6, 5, (q, r) => {
    if (r() > 0.75) return;
    g.fillStyle = "#b5360e"; plate(g, q, 0.07, 0.3); g.fill();
    g.fillStyle = r() > 0.5 ? "#6b1f10" : "#571a10"; plate(g, q, 0.12, 0.3); g.fill();
  });
};

// ---------- loose sprites (units, origin on the ground) ----------
const SCATTER = new Float32Array(NMAT); // share of tiles that carry one
SCATTER[GRASS] = 0.3; SCATTER[DGRASS] = 0.36; SCATTER[SNOW] = 0.2; SCATTER[SAND] = 0.2; SCATTER[CHARCOAL] = 0.18; SCATTER[DIRT] = 0.12;

function blades(g, n, h, spread, cols, seed) {
  const r = rng(seed);
  g.fillStyle = "rgba(10,30,12,0.16)"; g.beginPath(); g.ellipse(0.8, 0.6, spread * 1.3, spread * 0.5, 0, 0, TAU); g.fill();
  for (let i = 0; i < n; i++) { // tapered blades, outer ones leaning away
    const f = n > 1 ? i / (n - 1) * 2 - 1 : 0, x = f * spread * 0.7, L = h * (0.7 + r() * 0.4) * (1 - Math.abs(f) * 0.25), y = (r() - 0.3) * 1.2;
    g.fillStyle = cols[i % cols.length]; g.beginPath(); g.moveTo(x - 0.8, y); g.quadraticCurveTo(x - 0.4 + f, y - L * 0.6, x + f * 2.6, y - L); g.quadraticCurveTo(x + 0.7 + f, y - L * 0.5, x + 0.8, y); g.fill();
  }
}
function stone(g, x, y, r, top, side) {
  g.fillStyle = "rgba(10,14,24,0.18)"; g.beginPath(); g.ellipse(x + 1, y + 0.7, r * 1.15, r * 0.6, 0, 0, TAU); g.fill();
  g.fillStyle = side; g.beginPath(); g.ellipse(x, y, r, r * 0.62, 0, 0, TAU); g.fill();
  g.fillStyle = top; g.beginPath(); g.ellipse(x - r * 0.12, y - r * 0.28, r * 0.78, r * 0.42, 0, 0, TAU); g.fill();
}
function flower(g, x, y, col, h) {
  g.strokeStyle = "#3c8a36"; g.lineWidth = 0.9; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - h); g.stroke();
  g.fillStyle = col; for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + 0.4; g.beginPath(); g.ellipse(x + Math.cos(a) * 1.2, y - h + Math.sin(a) * 0.9, 1.15, 0.9, 0, 0, TAU); g.fill(); }
  g.fillStyle = col === "#f4d84e" ? "#c98a1e" : "#f7d95c"; g.beginPath(); g.arc(x, y - h, 0.75, 0, TAU); g.fill();
}
function paintDetail(g, m, v, alt = 0) { // alt 0..3: mirrored / rearranged copies, so repeats don't show
  if (m === GRASS) {
    const c = ["#46993c", "#7ecb5c", "#58ad45"];
    if (v < 4) blades(g, 3 + (v & 1) * 2, 5.4 + v * 0.5, 2.6 + (v & 1), c, v + 1);
    else if (v === 4) { blades(g, 3, 4.6, 2.2, c, 9); flower(g, 3.6, 1.4 - alt, "#f4d84e", 3.6); if (alt !== 1) flower(g, -3.4 + alt, 1.8, "#f4d84e", 2.8); if (alt === 3) flower(g, 7, 0.6, "#fff6d0", 2.4); }
    else if (v === 5) { flower(g, 0, 0, "#ffffff", 3.4); if (alt) flower(g, 4 - alt * 0.6, 1.4 + alt * 0.4, "#ffffff", 2.6); if (alt !== 2) flower(g, -3 - alt, 2 - alt, "#ffffff", 2.2); }
    else if (v === 6) { blades(g, 3, 4.2, 2, c, 5); flower(g, -3, 1, alt > 1 ? "#cf98ea" : "#ee86ba", 3.6); if (alt !== 2) flower(g, 2.6 + alt, 2 - alt, alt ? "#ee86ba" : "#cf98ea", 3); }
    else { g.fillStyle = "rgba(58,140,56,0.55)"; for (let k = 0; k < 6; k++) { const a = k * 2.4; g.beginPath(); g.ellipse(Math.cos(a) * (2 + k * 0.7), Math.sin(a) * (1 + k * 0.35), 1.7, 1.05, 0, 0, TAU); g.fill(); } } // clover
  } else if (m === DGRASS) {
    const c = ["#22402a", "#4f7a48", "#2f5535"];
    if (v < 5) blades(g, 5, 5.8 + v * 0.5, 3.6, c, v + 21);
    else if (v === 5) { stone(g, 0, 0, 2.6, "#6f7a72", "#454e4a"); stone(g, 3.6, 1.2, 1.6, "#6f7a72", "#454e4a"); }
    else { g.fillStyle = v === 6 ? "rgba(150,116,60,0.6)" : "rgba(122,140,92,0.5)"; for (let k = 0; k < 4; k++) { g.beginPath(); g.ellipse(k * 3.1 - 5, (k & 1) * 2.4 - 1, 1.6, 0.8, k, 0, TAU); g.fill(); } } // fallen leaves
  } else if (m === SNOW) {
    if (v < 4) { // wind-packed drift, lit from the upper left
      const w = 7 + v * 2; g.fillStyle = "rgba(118,152,196,0.2)"; g.beginPath(); g.ellipse(1.8, 1.1, w * 1.05, w * 0.34, 0, 0, TAU); g.fill();
      g.fillStyle = "#eaf1f8"; g.beginPath(); g.ellipse(0, 0, w * 0.96, w * 0.32, 0, 0, TAU); g.fill();
      g.fillStyle = "#fcfeff"; g.beginPath(); g.ellipse(-w * 0.1, -w * 0.07, w * 0.76, w * 0.24, 0, 0, TAU); g.fill();
    } else if (v < 6) { stone(g, 0, 0, 2.4, "#f6fafd", "#8fa1b8"); if (v === 5) stone(g, 4.4, 1.6, 1.6, "#f6fafd", "#8fa1b8"); }
    else { g.fillStyle = "rgba(128,160,202,0.5)"; for (let k = 0; k < 3; k++) { g.beginPath(); g.ellipse(k * 5 - 5, (k & 1) * 1.6 - k * 1.4, 1.5, 0.85, -0.4, 0, TAU); g.fill(); } } // tracks
  } else if (m === SAND) {
    if (v < 3) { stone(g, 0, 0, 1.8 + v * 0.4, "#cdbb91", "#97835a"); stone(g, 3.8, 1.3, 1.2, "#d8c79e", "#a08c62"); }
    else if (v < 5) blades(g, 3, 4.6 + (v & 1), 2.2, ["#b09a4c", "#cdb868", "#99853f"], v);
    else if (v === 5) { stone(g, 0, 0, 1.7, "#fff3e6", "#dba58e"); } // shell
    else { g.lineCap = "round"; for (const [c, o] of [["rgba(164,128,70,0.26)", 0], ["rgba(255,248,216,0.5)", 1]]) { g.strokeStyle = c; g.lineWidth = 1; g.beginPath(); g.moveTo(-9, 1.5 + o); g.quadraticCurveTo(-2, -3 + o, 9, -2.5 + o); g.stroke(); } }
  } else if (m === CHARCOAL) {
    if (v < 4) { // ember seam
      g.lineJoin = "round"; g.lineCap = "round"; const pts = [[-8, 0.5], [-3, 1.8 - v * 0.7], [1, -0.4], [5, 1.4], [8, -0.8 + v * 0.5]];
      for (const [c, w] of [["rgba(255,92,20,0.28)", 3.2], ["#ff7a2a", 1.1]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); for (const p of pts) g.lineTo(p[0], p[1]); g.stroke(); }
    } else { stone(g, 0, 0, 2 + (v & 1), "#6a5d57", "#2a2220"); stone(g, 4, 1.5, 1.4, "#5d514b", "#2a2220"); }
  } else if (m === DIRT) { stone(g, 0, 0, 1.4 + v * 0.12, "#b9a78c", "#75604a"); if (v & 1) stone(g, 3.4, -1.2, 1.2, "#b9a78c", "#75604a"); }
}
function paintCrest(g, v) {
  const r = rng(v * 19 + 3); g.lineCap = "round";
  for (let k = 0; k < 3; k++) {
    const x = (r() - 0.5) * 26, y = (k - 1) * 6.5 + (r() - 0.5) * 3, L = 5 + r() * 6;
    g.strokeStyle = k === 1 ? "rgba(226,247,255,0.8)" : "rgba(196,234,252,0.55)"; g.lineWidth = k === 1 ? 1.3 : 1;
    g.beginPath(); g.moveTo(x - L, y + 1); g.quadraticCurveTo(x - L * 0.5, y - 1.6, x, y); g.quadraticCurveTo(x + L * 0.5, y + 1.5, x + L, y - 0.4); g.stroke();
  }
}
function paintGlint(g, v) {
  const x = (v - 1.5) * 6, y = (v & 1) * 4 - 2; g.fillStyle = "#ffffff";
  for (const [a, b] of [[4.2, 0.7], [0.7, 2.6]]) { g.beginPath(); g.moveTo(x - a, y); g.lineTo(x, y - b); g.lineTo(x + a, y); g.lineTo(x, y + b); g.fill(); }
}
