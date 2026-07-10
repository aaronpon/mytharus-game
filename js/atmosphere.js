// Lighting & atmosphere: cast shadows, cloud shadows, time-of-day grading with light pools, biome
// ambience and the vignettes. render.js calls three hooks per frame — paintBackdrop (behind the map),
// drawGroundLight (after the ground, before entities) and drawAtmosphere (after entities, before UI) —
// plus contactShadow from Renderer._shadow.
//
// Everything is anchored in WORLD pixels and is a pure function of (world position, time), so nothing
// swims when the camera pans. Sprites are pre-rendered once into small bounded caches; the per-frame
// path makes no gradients, uses no filters and allocates nothing in the hot loops.
import { TILE_W, TILE_H } from "./iso.js?v=78";
import { hash2 } from "./noise.js?v=78";

// ---- settings ----
// heavy: cast shadows, clouds, particles and light pools (off = contact shadows, vignette, flat grade).
// dayNight: OFF by default — the cycle was removed at the player's request, so the game stays in full
//           daylight. Set it here (or env.dayNight = true for one frame's env) to grade by env.timeMin.
const settings = { heavy: true, dayNight: false };
export function setAtmosphere(opts) { return Object.assign(settings, opts || {}); }

let still = false; // prefers-reduced-motion: clouds, particles and flicker hold their pose
try {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  still = mq.matches;
  if (mq.addEventListener) mq.addEventListener("change", (e) => { still = e.matches; });
} catch { /* no window / matchMedia */ }

// ---- canvas helpers ----
function makeCanvas(w, h) {
  try {
    if (typeof document !== "undefined" && document.createElement) {
      const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
    }
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  } catch { /* fall through */ }
  return null;
}
const sprites = new Map(); // key -> sprite record, or null when canvases are unavailable
function sprite(key, build) {
  let s = sprites.get(key);
  if (s === undefined) {
    if (sprites.size > 80) sprites.clear();
    s = build(); sprites.set(key, s);
  }
  return s;
}
// radial falloff sprite; stops = [[offset, alpha], ...] in one colour
function radial(key, rgb, stops, size = 64) {
  const hit = sprites.get(key);
  return hit !== undefined ? hit : sprite(key, () => {
    const c = makeCanvas(size, size), g = c && c.getContext("2d");
    if (!g) return null;
    const m = size / 2, gr = g.createRadialGradient(m, m, 0, m, m, m);
    for (const [o, a] of stops) gr.addColorStop(o, `rgba(${rgb},${a})`);
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
    return c;
  });
}
const SOFT = [[0, 1], [0.25, 0.72], [0.5, 0.36], [0.75, 0.11], [1, 0]];
const CONTACT = [[0, 0.42], [0.55, 0.27], [0.8, 0.1], [1, 0]];
const PUFF = [[0, 1], [0.45, 0.85], [0.75, 0.35], [1, 0]];
const VIGNETTE = [[0, 0], [0.62, 0], [0.8, 0.05], [1, 0.22]];
// a screen-sized buffer that is only reallocated when the canvas changes size
function buffer(rec, w, h) {
  if (!rec.c) { rec.c = makeCanvas(w, h); rec.g = rec.c && rec.c.getContext("2d"); }
  else if (rec.c.width !== w || rec.c.height !== h) { rec.c.width = w; rec.c.height = h; }
  return rec.g;
}
const shadowBuf = {}, lightBuf = {}, airBuf = {}, roomBuf = { key: "" };

// A big blend costs by area, so each layer notes which blocks were painted and only those are laid down.
// Block edges land on whole device pixels, so runs meet without seams.
function touch(rec, cell, x, y, w, h) { // rect in buffer px
  const cols = Math.ceil(rec.c.width / cell), rows = Math.ceil(rec.c.height / cell);
  const x0 = Math.max(0, Math.floor(x / cell)), x1 = Math.min(cols - 1, Math.floor((x + w) / cell));
  const y0 = Math.max(0, Math.floor(y / cell)), y1 = Math.min(rows - 1, Math.floor((y + h) / cell));
  for (let r = y0; r <= y1; r++) for (let c = x0; c <= x1; c++) rec.hit[r * cols + c] = 1;
}
function resetTouched(rec, cell) {
  const n = Math.ceil(rec.c.width / cell) * Math.ceil(rec.c.height / cell);
  if (!rec.hit || rec.hit.length !== n) rec.hit = new Uint8Array(n); else rec.hit.fill(0);
}
function blitTouched(ctx, rec, cell, scale) { // scale = buffer px per css px
  const W = rec.c.width, H = rec.c.height, cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (!rec.hit[r * cols + c]) continue;
    let e = c + 1; while (e < cols && rec.hit[r * cols + e]) e++;
    const x = c * cell, y = r * cell, w = Math.min(W, e * cell) - x, h = Math.min(H, y + cell) - y;
    ctx.drawImage(rec.c, x, y, w, h, x / scale, y / scale, w / scale, h / scale);
    c = e;
  }
}

// ---- shadows ----
const SHADOW_CELL = 80, AIR_CELL = 40;
const SUN_X = 0.86, SUN_Y = 0.3;     // where a point 1 unit up lands on the ground (light from upper left)
const SHADOW_RGB = "18,24,52";       // cool ink, so shade reads as sky-lit rather than dirty
const CAST_RES = 0.3;                // sprite px per world px: the upscale is what softens the edge

// Shadow of a stack of voxel boxes [x offset, base height, box height, tile scale], projected on the ground.
const casts = new Map(); // bounded by the number of caster shapes below plus one per house footprint
function castSprite(key, boxes) {
  const hit = casts.get(key);
  if (hit !== undefined) return hit;
  const build = () => {
    const polys = [];
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [ox, base, H, s] of boxes) {
      const hw = s * TILE_W / 2, hh = s * TILE_H / 2, pts = [];
      for (const ht of [base, base + H]) {
        const X = ox + ht * SUN_X, Y = ht * SUN_Y;
        pts.push([X - hw, Y], [X, Y - hh], [X + hw, Y], [X, Y + hh]);
      }
      const h = hull(pts); polys.push(h);
      for (const [x, y] of h) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    const pad = 8; x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    const c = makeCanvas(Math.ceil((x1 - x0) * CAST_RES), Math.ceil((y1 - y0) * CAST_RES)), g = c && c.getContext("2d");
    if (!g) return null;
    g.scale(CAST_RES, CAST_RES); g.translate(-x0, -y0);
    g.fillStyle = `rgb(${SHADOW_RGB})`;
    for (const h of polys) { g.beginPath(); for (const [x, y] of h) g.lineTo(x, y); g.closePath(); g.fill(); }
    return { c, x: x0, y: y0, w: c.width / CAST_RES, h: c.height / CAST_RES };
  };
  const s = build(); casts.set(key, s); return s;
}
function hull(p) { // monotone chain
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (pts) => {
    const o = [];
    for (const q of pts) {
      while (o.length > 1) {
        const a = o[o.length - 2], b = o[o.length - 1];
        if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break;
        o.pop();
      }
      o.push(q);
    }
    o.pop(); return o;
  };
  return half(p).concat(half(p.slice().reverse()));
}

// Box stacks per caster, matched to the shapes render.js draws. Trees have one per variant.
const OAK = [
  [[0, 0, 18, 0.34], [0, 18, 13, 0.78], [0, 23, 10, 0.86], [0, 30, 10, 0.54], [-2, 38, 6, 0.3]],
  [[0, 0, 22, 0.34], [0, 22, 12, 0.62], [0, 31, 11, 0.5], [0, 40, 9, 0.36], [0, 47, 6, 0.22]],
  [[0, 0, 16, 0.34], [0, 16, 11, 0.92], [0, 20, 9, 0.9], [0, 26, 9, 0.66]],
];
const CAST = {
  pine: [[0, 0, 8, 0.16], [0, 7, 3, 0.52], [0, 14, 3, 0.43], [0, 21, 3, 0.33], [0, 28, 3, 0.22], [0, 34, 5, 0.12]],
  gnarled: [[0, 0, 20, 0.22], [0, 18, 9, 0.62], [0, 23, 7, 0.7], [0, 28, 7, 0.42]],
  deadtree: [[0, 0, 26, 0.12], [-5, 14, 4, 0.12], [5, 18, 4, 0.12]],
  cactus: [[0, 0, 22, 0.2], [0, 9, 6, 0.44]],
  rock: [[0, 0, 11, 0.58]],
  spire: [[0, 0, 9, 0.42], [0, 9, 8, 0.3], [2, 16, 5, 0.2]],
  bush: [[0, 0, 9, 0.5]],
  fence: [[0, 0, 11, 0.1]],
  low: [[0, 0, 7, 0.34]],
  pyramid: [[0, 0, 9, 1.7], [0, 9, 9, 1.25], [0, 18, 9, 0.8], [0, 27, 8, 0.4]],
  shack: [[0, 0, 26, 0.9], [0, 26, 10, 0.5]],
  block: [[0, 0, 15, 0.62]],
  basin: [[0, 0, 7, 1.0], [0, 7, 18, 0.24]],
  person: [[0, 0, 13, 0.2], [0, 12, 16, 0.27]],
  rider: [[0, 0, 14, 0.36], [0, 13, 22, 0.27]],
  small: [[0, 0, 10, 0.24]],
  beast: [[0, 0, 15, 0.42]],
  big: [[0, 0, 30, 0.46]],
  flyer: [[0, 16, 5, 0.34]],
};
const MOB_CAST = { chicken: "small", bat: "flyer", bear: "big", yeti: "big", pharaoh: "big", obsidian: "big", treant: "big" };
const PROP_CAST = {
  cactus: "cactus", deadtree: "deadtree", bush: "bush", fence: "fence", mushroom: "low", plant: "low", stump: "low",
  pyramid: "pyramid", shack: "shack", altar: "block", crate: "block", barrel: "block",
};
function castFor(e, biome) {
  const d = e.data;
  switch (e.kind) {
    case "prop":
      if (d.type === "tree") {
        if (biome === "snow") return castSprite("pine", CAST.pine);
        if (biome === "wilderness") return castSprite("gnarled", CAST.gnarled);
        const v = (d.variant || 0) % 3; return castSprite(v === 1 ? "oak1" : v === 2 ? "oak2" : "oak0", OAK[v]);
      }
      if (d.type === "rock") { const k = (d.variant || 0) % 4 === 2 && biome !== "snow" ? "spire" : "rock"; return castSprite(k, CAST[k]); }
      { const k = PROP_CAST[d.type]; return k ? castSprite(k, CAST[k]) : null; }
    case "building": return houseCast(d.foot || 3, d.foot || 3, d.model === "church");
    case "player": return castSprite(e.rider ? "rider" : "person", e.rider ? CAST.rider : CAST.person);
    case "remote": return castSprite(d.mount ? "rider" : "person", d.mount ? CAST.rider : CAST.person);
    case "npc": return castSprite("person", CAST.person);
    case "mob": { const k = MOB_CAST[d.type] || "beast"; return castSprite(k, CAST[k]); }
    case "fountain": return castSprite("basin", CAST.basin);
    case "cavemouth": case "tomb": return castSprite("block", CAST.block);
    default: return null;
  }
}
const HOUSE_KEYS = {};
function houseCast(w, h, spire) { // square-footprint approximation of the walls + roof (+ steeple)
  const n = (w + h) / 2, k = n * 2 + (spire ? 1000 : 0);
  const key = HOUSE_KEYS[k] || (HOUSE_KEYS[k] = "house" + k);
  return casts.get(key) || castSprite(key, spire
    ? [[0, 0, 56, n], [0, 56, 26, n * 0.55], [0, 82, 70, 0.4]]
    : [[0, 0, 50, n], [0, 50, 26, n * 0.55]]);
}

// Contact shadow: tight ambient occlusion right under a thing. Works on any ctx (avatar previews swap it).
export function contactShadow(ctx, cx, cy, z, rx) {
  const r = rx * z, s = radial("contact", SHADOW_RGB, CONTACT);
  if (s) { ctx.drawImage(s, cx - r * 0.96, cy - r * 0.48, r * 2.06, r * 1.03); return; }
  ctx.save(); ctx.fillStyle = `rgba(${SHADOW_RGB},0.2)`;
  ctx.beginPath(); ctx.ellipse(cx, cy, r, r / 2, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
}

// ---- time of day ----
// minute, multiply colour, lamp strength, shadow strength, sun-glow strength
const DAY = [
  [0, 116, 136, 204, 1, 0.55, 0],
  [270, 116, 136, 204, 1, 0.55, 0],
  [345, 232, 180, 190, 0.6, 0.7, 0.45],
  [400, 255, 220, 184, 0.15, 1, 0.8],
  [510, 255, 255, 255, 0, 1, 0],
  [1000, 255, 255, 255, 0, 1, 0],
  [1110, 255, 208, 158, 0.12, 1, 1],
  [1190, 240, 154, 140, 0.65, 0.75, 0.5],
  [1290, 116, 136, 204, 1, 0.55, 0],
  [1440, 116, 136, 204, 1, 0.55, 0],
];
const grade = { on: false, r: 255, g: 255, b: 255, lamp: 0, shade: 1, glow: 0 };
function setGrade(env, outdoor) {
  grade.on = outdoor && !!(env.dayNight || settings.dayNight);
  grade.r = grade.g = grade.b = 255; grade.lamp = 0; grade.shade = 1; grade.glow = 0;
  if (!grade.on) return;
  const m = (((env.timeMin || 0) % 1440) + 1440) % 1440;
  let i = 1; while (i < DAY.length - 1 && DAY[i][0] < m) i++;
  const a = DAY[i - 1], b = DAY[i], t = (m - a[0]) / (b[0] - a[0]), k = t * t * (3 - 2 * t);
  grade.r = Math.round(a[1] + (b[1] - a[1]) * k); grade.g = Math.round(a[2] + (b[2] - a[2]) * k); grade.b = Math.round(a[3] + (b[3] - a[3]) * k);
  grade.lamp = a[4] + (b[4] - a[4]) * k; grade.shade = a[5] + (b[5] - a[5]) * k; grade.glow = a[6] + (b[6] - a[6]) * k;
}

// ---- lights gathered during the ground hook, used by the overlay hook of the same frame ----
const MAX_LIGHTS = 72;
const lx = new Float32Array(MAX_LIGHTS), ly = new Float32Array(MAX_LIGHTS), lr = new Float32Array(MAX_LIGHTS), la = new Float32Array(MAX_LIGHTS), lk = new Uint8Array(MAX_LIGHTS);
let lights = 0;
const WARM = 0, FIRE = 1, LAVA = 2, BREW = 3, WINDOW = 4; // WINDOW only shows when lamps are lit
const LIGHT_RGB = ["255,196,112", "255,150,64", "255,92,26", "110,220,120", "255,148,72"];
const LIGHT_KEY = ["light0", "light1", "light2", "light3", "light4"];
function addLight(x, y, r, a, kind, cam) {
  if (lights >= MAX_LIGHTS || x + r < 0 || y + r < 0 || x - r > cam.vw || y - r > cam.vh) return;
  lx[lights] = x; ly[lights] = y; lr[lights] = r; la[lights] = a; lk[lights++] = kind;
}
const PROP_LIGHT = { // height, radius, strength, kind
  lamp: [16, 58, 0.34, WARM], campfire: [6, 74, 0.42, FIRE], forge: [8, 66, 0.4, FIRE], stove: [6, 54, 0.3, FIRE],
  altar: [18, 58, 0.26, WARM], cauldron: [10, 40, 0.22, BREW],
};

// The map's outline on screen, so shade and weather stay off the sky around it.
function clipToMap(ctx, world, cam, env) {
  const c = env.clip, z = cam.zoom;
  const x0 = Math.max(0, c ? c.x0 : 0) - 0.5, y0 = Math.max(0, c ? c.y0 : 0) - 0.5;
  const x1 = Math.min(world.w - 1, c ? c.x1 : world.w) + 0.5, y1 = Math.min(world.h - 1, c ? c.y1 : world.h) + 0.5;
  const ox = cam.vw / 2 - cam.x * z, oy = cam.vh / 2 - cam.y * z, hw = TILE_W / 2 * z, hh = TILE_H / 2 * z;
  ctx.beginPath();
  ctx.moveTo(ox + (x0 - y0) * hw, oy + (x0 + y0) * hh); ctx.lineTo(ox + (x1 - y0) * hw, oy + (x1 + y0) * hh);
  ctx.lineTo(ox + (x1 - y1) * hw, oy + (x1 + y1) * hh); ctx.lineTo(ox + (x0 - y1) * hw, oy + (x0 + y1) * hh);
  ctx.closePath(); ctx.clip();
}
const isOutdoor = (world, env) => !env.inside || !!world.isDeep; // the deep maps are open-air despite env.inside
const DEEP_BIOME = { wild: "wilderness", desert: "desert", snow: "snow", grass: "deepgrass" };
let biomeFn = null;
const biomeOf = (world, x, y) => world.isVolcano ? "lava" : world.isDeep ? DEEP_BIOME[world.deepKind] : biomeFn ? biomeFn(x, y) : "town";

// ---------------- hook 1: sky behind the map ----------------
export function paintBackdrop(ctx, cam, env, color, outdoor) {
  setGrade(env, outdoor); lights = 0; // first hook of the frame
  ctx.fillStyle = color; ctx.fillRect(0, 0, cam.vw, cam.vh);
  if (grade.glow > 0.01 && !env.inside) { // peach sky at dawn/dusk (blue under the warm grade would go grey)
    ctx.globalAlpha = 0.8 * grade.glow; ctx.fillStyle = "#ffd9c0"; ctx.fillRect(0, 0, cam.vw, cam.vh); ctx.globalAlpha = 1;
  }
}

// ---------------- hook 2: cast shadows + light gathering (vis = this frame's visible entities) ----------------
export function drawGroundLight(ctx, world, cam, env, dpr, vis, biomeAt, player) {
  biomeFn = biomeAt;
  const outdoor = isOutdoor(world, env), z = cam.zoom;
  if (!settings.heavy) return;
  const ox = cam.vw / 2 - cam.x * z, oy = cam.vh / 2 - cam.y * z, hw = TILE_W / 2 * z, hh = TILE_H / 2 * z;
  const scale = dpr * 0.5;
  const g = outdoor ? buffer(shadowBuf, Math.max(1, Math.ceil(cam.vw * scale)), Math.max(1, Math.ceil(cam.vh * scale))) : null;
  // solid silhouettes go into a half-res buffer that is laid down once, so overlaps never double-darken
  if (g) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, shadowBuf.c.width, shadowBuf.c.height); g.setTransform(scale, 0, 0, scale, 0, 0); resetTouched(shadowBuf, SHADOW_CELL); g.save(); clipToMap(g, world, cam, env); }
  for (let i = 0; i < vis.length; i++) {
    const e = vis[i], sx = ox + (e.gx - e.gy) * hw, sy = oy + (e.gx + e.gy) * hh;
    if (g) {
      let s, X = sx, Y = sy;
      if (e.kind === "house") { // the starter house is anchored by its corner, not its centre
        const h = world.house, dx = (h.w - 1) / 2, dy = (h.h - 1) / 2;
        s = houseCast(h.w, h.h, false); X += (dx - dy) * hw; Y += (dx + dy) * hh;
        if (grade.lamp > 0) houseLights(X, Y, (h.w + h.h) / 4, z, cam);
      } else {
        if (e.kind === "player") e.rider = !!player.mount;
        s = castFor(e, e.kind === "prop" ? biomeOf(world, e.gx, e.gy) : "");
        if (e.kind === "building" && grade.lamp > 0) houseLights(X, Y, e.data.foot / 2, z, cam);
      }
      if (s) {
        const dx = X + s.x * z, dy = Y + s.y * z, dw = s.w * z, dh = s.h * z;
        if (dx < cam.vw && dy < cam.vh && dx + dw > 0 && dy + dh > 0) { g.drawImage(s.c, dx, dy, dw, dh); touch(shadowBuf, SHADOW_CELL, dx * scale, dy * scale, dw * scale, dh * scale); }
      }
    }
    if (e.kind === "prop") {
      const L = PROP_LIGHT[e.data.type];
      if (L) addLight(sx, sy - L[0] * z, L[1] * z, L[2], L[3], cam);
      else if (e.data.type === "window" && !outdoor) windowPatch(ctx, sx, sy, hw, hh, e.gy === 0);
    }
  }
  if (world.isVolcano || world.deepKind === "wild") lavaLights(world, cam, ox, oy, hw, hh, z);
  if (g) {
    g.restore();
    // every map piece is one biome; the dark-floored ones get lighter shade so mobs stay readable
    const here = biomeOf(world, Math.round(player.gx), Math.round(player.gy));
    ctx.globalAlpha = (here === "wilderness" || here === "deepgrass" ? 0.28 : 0.42) * grade.shade;
    blitTouched(ctx, shadowBuf, SHADOW_CELL, scale);
    ctx.globalAlpha = 1;
  }
}
function houseLights(X, Y, half, z, cam) { // the two camera-facing walls, low enough to spill on the ground
  const dx = half * TILE_W / 2 * z, dy = half * TILE_H / 2 * z;
  addLight(X - dx, Y + dy - 8 * z, (half * 40 + 40) * z, 0.85, WINDOW, cam);
  addLight(X + dx, Y + dy - 8 * z, (half * 40 + 40) * z, 0.85, WINDOW, cam);
}
function lavaLights(world, cam, ox, oy, hw, hh, z) {
  const T_LAVA = 10; // world.js T.LAVA
  let n = 0;
  for (let i = 0; i < world.ground.length; i++) if (world.ground[i] === T_LAVA) n++;
  const skip = Math.max(0.45, 1 - 60 / (n || 1)); // thin them out evenly, so the light cap never leaves one side dark
  for (let y = 0; y < world.h; y++) for (let x = 0; x < world.w; x++) {
    if (world.ground[y * world.w + x] !== T_LAVA || hash2(x, y, 91) < skip) continue;
    addLight(ox + (x - y) * hw, oy + (x + y) * hh, 62 * z, 0.26, LAVA, cam);
  }
}
function windowPatch(ctx, sx, sy, hw, hh, back) { // daylight from a window lying across the floorboards
  const at = (a, b) => { const gx = back ? a : b, gy = back ? b : a; ctx.lineTo(sx + (gx - gy) * hw, sy + (gx + gy) * hh); };
  ctx.fillStyle = "rgba(255,240,200,0.13)";
  for (let k = 0; k < 2; k++) {
    const o = k * 0.24;
    ctx.beginPath(); at(-0.2 + o, 0.5); at(0 + o, 0.5); at(0.35 + o, 1.9); at(0.15 + o, 1.9); ctx.closePath(); ctx.fill();
  }
}

// ---------------- hook 3: grade, light pools, weather, cloud shade + vignette ----------------
export function drawAtmosphere(ctx, world, cam, env, dpr, player) {
  const outdoor = isOutdoor(world, env), t = still ? 40 : (env.now || 0);
  if (grade.on) drawGrade(ctx, cam, dpr, player, t);
  if (settings.heavy) {
    drawLights(ctx, t);
    if (outdoor || world.isVolcano || env.inCave) drawParticles(ctx, world, cam, env, t);
  }
  // legacy flat tint: honoured if anything still sets env.ambient
  const amb = env.ambient;
  if (amb && amb.a > 0.001 && !env.inside) { ctx.fillStyle = `rgba(${amb.r},${amb.g},${amb.b},${amb.a})`; ctx.fillRect(0, 0, cam.vw, cam.vh); }
  if (outdoor) drawAir(ctx, world, cam, env, t);
  else drawRoomShade(ctx, cam, !!env.inCave, dpr);
}

// Cloud shade + vignette share one quarter-res layer, so together they cost a single full-screen blit.
function drawAir(ctx, world, cam, env, t) {
  const q = 0.25, g = buffer(airBuf, Math.max(1, Math.ceil(cam.vw * q)), Math.max(1, Math.ceil(cam.vh * q)));
  if (!g) return;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, airBuf.c.width, airBuf.c.height); g.setTransform(q, 0, 0, q, 0, 0); resetTouched(airBuf, AIR_CELL);
  if (settings.heavy) { g.save(); clipToMap(g, world, cam, env); drawClouds(g, cam, t, q); g.restore(); }
  const v = radial("vignette", "12,18,44", VIGNETTE, 128), w = cam.vw * 1.42, h = cam.vh * 1.42; // circumscribes the view: only the corners reach full strength
  if (v) {
    g.drawImage(v, (cam.vw - w) / 2, (cam.vh - h) / 2, w, h);
    // it is fully clear inside 0.62 of its radius; a 0.6 x 0.6 rectangle of the view fits within that
    const W = airBuf.c.width, H = airBuf.c.height;
    touch(airBuf, AIR_CELL, 0, 0, W, H * 0.2); touch(airBuf, AIR_CELL, 0, H * 0.8, W, H * 0.2);
    touch(airBuf, AIR_CELL, 0, 0, W * 0.2, H); touch(airBuf, AIR_CELL, W * 0.8, 0, W * 0.2, H);
  }
  blitTouched(ctx, airBuf, AIR_CELL, q);
}

function drawClouds(ctx, cam, t, q) {
  const CW = 1500, CH = 900, z = cam.zoom; // one cloud per lattice cell, the whole lattice drifts
  const drift = t * 11, wx0 = cam.x - cam.vw / 2 / z - drift, wy0 = cam.y - cam.vh / 2 / z - drift * 0.3;
  const wx1 = wx0 + cam.vw / z, wy1 = wy0 + cam.vh / z;
  ctx.globalAlpha = 0.15 * grade.shade;
  for (let cy = Math.floor(wy0 / CH) - 1; cy <= Math.floor(wy1 / CH); cy++) for (let cx = Math.floor(wx0 / CW) - 1; cx <= Math.floor(wx1 / CW); cx++) {
    const h = hash2(cx, cy, 301), s = cloudSprite((h * 97 | 0) % 3);
    if (!s) return;
    const w = 760 + h * 520, hgt = w * 0.42;
    const x = cx * CW + hash2(cx, cy, 302) * (CW - 300), y = cy * CH + hash2(cx, cy, 303) * (CH - 200);
    if (x > wx1 || y > wy1 || x + w < wx0 || y + hgt < wy0) continue;
    const X = (x - wx0) * z, Y = (y - wy0) * z; ctx.drawImage(s, X, Y, w * z, hgt * z); touch(airBuf, AIR_CELL, X * q, Y * q, w * z * q, hgt * z * q);
  }
  ctx.globalAlpha = 1;
}
const CLOUD_KEY = ["cloud0", "cloud1", "cloud2"];
function cloudSprite(i) {
  return sprites.get(CLOUD_KEY[i]) || sprite(CLOUD_KEY[i], () => {
    const W = 128, H = 54, c = makeCanvas(W, H), g = c && c.getContext("2d");
    const puff = radial("puff", SHADOW_RGB, PUFF);
    if (!g || !puff) return null;
    for (let k = 0; k < 9; k++) {
      const u = (k + 0.5) / 9, r = 11 + 13 * Math.sin(u * Math.PI) * (0.6 + 0.4 * hash2(k, i, 311));
      const x = r + u * (W - 2 * r), y = H / 2 + (hash2(k, i, 312) - 0.5) * (H - 2 * r);
      g.drawImage(puff, x - r * 1.2, y - r, r * 2.4, r * 2);
    }
    return c;
  });
}

function drawGrade(ctx, cam, dpr, player, t) {
  if (grade.r + grade.g + grade.b < 763) {
    const q = 0.25, g = settings.heavy && grade.lamp > 0.01 ? buffer(lightBuf, Math.max(1, Math.ceil(cam.vw * q)), Math.max(1, Math.ceil(cam.vh * q))) : null;
    ctx.globalCompositeOperation = "multiply";
    if (g) {
      // quarter-res light map: moon/dusk colour everywhere, lamps added on top, multiplied onto the scene
      g.setTransform(q, 0, 0, q, 0, 0); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
      g.fillStyle = `rgb(${grade.r},${grade.g},${grade.b})`; g.fillRect(0, 0, cam.vw + 4, cam.vh + 4);
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < lights; i++) {
        const s = radial(LIGHT_KEY[lk[i]], LIGHT_RGB[lk[i]], SOFT), r = lr[i] * 1.35;
        g.globalAlpha = Math.min(1, la[i] * (lk[i] === WINDOW ? 0.8 : 2)) * grade.lamp * flicker(i, t);
        g.drawImage(s, lx[i] - r, ly[i] - r * 0.72, r * 2, r * 1.44);
      }
      // a soft neutral lift around the player keeps the night navigable
      const z = cam.zoom, px = cam.vw / 2 + ((player.gx - player.gy) * TILE_W / 2 - cam.x) * z, py = cam.vh / 2 + ((player.gx + player.gy) * TILE_H / 2 - cam.y) * z - 12 * z;
      const s = radial("lantern", "255,226,176", SOFT), r = 190 * z;
      g.globalAlpha = 0.42 * grade.lamp; g.drawImage(s, px - r, py - r * 0.62, r * 2, r * 1.24);
      ctx.drawImage(lightBuf.c, 0, 0, lightBuf.c.width / q, lightBuf.c.height / q);
    } else { ctx.fillStyle = `rgb(${grade.r},${grade.g},${grade.b})`; ctx.fillRect(0, 0, cam.vw, cam.vh); }
    ctx.globalCompositeOperation = "source-over";
  }
  if (grade.glow > 0.01) { // low sun raking in from the upper left
    const s = radial("sun", "255,186,104", SOFT, 128), r = Math.max(cam.vw, cam.vh);
    if (s) { ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = 0.2 * grade.glow; ctx.drawImage(s, -r * 0.95, -r * 0.8, r * 1.9, r * 1.5); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; }
  }
}
function flicker(i, t) { return lk[i] === WINDOW ? 1 : 0.92 + 0.08 * Math.sin(t * 6 + i * 2.1) * Math.sin(t * 2.3 + i); }

function drawLights(ctx, t) { // additive bloom over the lit scene
  if (!lights) return;
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < lights; i++) {
    const k = lk[i], a = k === WINDOW ? 0.3 * grade.lamp : la[i];
    if (a < 0.01) continue;
    const s = radial(LIGHT_KEY[k], LIGHT_RGB[k], SOFT), r = lr[i];
    if (!s) break;
    ctx.globalAlpha = a * 0.7 * flicker(i, t);
    ctx.drawImage(s, lx[i] - r, ly[i] - r * 0.66, r * 2, r * 1.32);
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
}

// ---- ambience ----
// Particles live in fixed world cells. Each slot replays a short life (seeded per cycle), so the field
// needs no state, never pops when the camera moves, and its size follows from screen area alone.
const CELL = 128;
const SNOW = 0, DUST = 1, POLLEN = 2, FIREFLY = 3, EMBER = 4, MOTE = 5;
const DENSITY = [1.7, 0.7, 0.45, 0.5, 0.8, 0.5]; // per cell
const PCOLOR = ["#cadcf3", "#fff0c4", "#fff6c8", "#e6ff8a", "#ffb04a", "#b9b2a6"];
function ambienceAt(world, env, gx, gy) {
  if (gx < 0 || gy < 0 || gx >= world.w || gy >= world.h) return -1;
  const c = env.clip; if (c && (gx < c.x0 || gx > c.x1 || gy < c.y0 || gy > c.y1)) return -1;
  if (env.inCave) return MOTE;
  switch (biomeOf(world, Math.floor(gx), Math.floor(gy))) {
    case "snow": return SNOW;
    case "desert": return DUST;
    case "lava": return EMBER;
    case "wilderness": return world.isDeep ? EMBER : FIREFLY; // the surface arm is dark woods; the deep chain burns
    case "deepgrass": return FIREFLY;
    case "void": return -1;
    default: return grade.lamp > 0.5 ? FIREFLY : POLLEN; // town + grassland
  }
}
function drawParticles(ctx, world, cam, env, t) {
  const z = cam.zoom, ox = cam.vw / 2 - cam.x * z, oy = cam.vh / 2 - cam.y * z;
  const cx0 = Math.floor((cam.x - cam.vw / 2 / z) / CELL) - 1, cx1 = Math.floor((cam.x + cam.vw / 2 / z) / CELL) + 1;
  const cy0 = Math.floor((cam.y - cam.vh / 2 / z) / CELL) - 1, cy1 = Math.floor((cam.y + cam.vh / 2 / z) / CELL) + 1;
  const cap = Math.min(130, cam.vw * cam.vh / 8000) / ((cx1 - cx0 + 1) * (cy1 - cy0 + 1)); // most per cell at this size
  const px = Math.max(1, z);
  let kind0 = -1;
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
    const a = (cx + 0.5) * CELL / (TILE_W / 2), b = (cy + 0.5) * CELL / (TILE_H / 2);
    const kind = ambienceAt(world, env, (a + b) / 2, (b - a) / 2);
    if (kind < 0) continue;
    const n = Math.min(DENSITY[kind], cap);
    for (let k = 0; k < n; k++) {
      const h = hash2(cx, cy, 400 + k);
      if (k + h >= n) continue; // the fractional part of n is a per-cell chance
      const u = hash2(cx, cy, 420 + k), life = 6 + u * 5, c = t / life + h * 7, cyc = Math.floor(c), p = c - cyc;
      const rx = hash2(cx + cyc * 13, cy, 440 + k), ry = hash2(cx, cy + cyc * 17, 460 + k);
      let x = (cx + rx) * CELL, y = (cy + ry) * CELL, al = Math.min(1, 4 * p, 4 * (1 - p)), s = 1.4 + u;
      if (kind === SNOW) { x += p * 26 + Math.sin(c * 9 + h * 6) * 5; y -= (1 - p) * 110; al *= 0.9; s = 1.5 + u * 1.3; }
      else if (kind === DUST) { x += p * 130; y += p * 30 - 12 + Math.sin(c * 8) * 4; al *= 0.5; }
      else if (kind === POLLEN) { x += p * 34 + Math.sin(c * 6) * 7; y -= 14 + p * 16; al *= 0.7; s = 1.2 + u * 0.7; }
      else if (kind === FIREFLY) { x += Math.sin(c * 11 + h * 9) * 16; y -= 14 + Math.sin(c * 7 + u * 9) * 9; al *= 0.45 + 0.55 * Math.sin(c * 19); }
      else if (kind === EMBER) { x += Math.sin(c * 8 + h * 9) * 8 + p * 14; y -= p * 80; al *= 1 - p * 0.6; }
      else { x += Math.sin(c * 5) * 9; y -= 8 + p * 12; al *= 0.3; }
      if (al <= 0.02) continue;
      const X = ox + x * z, Y = oy + y * z, S = s * px;
      if (X < -8 || Y < -8 || X > cam.vw + 8 || Y > cam.vh + 8) continue;
      ctx.globalAlpha = al;
      if (kind === FIREFLY || kind === EMBER) {
        const gl = kind === EMBER ? radial("emberglow", "255,120,30", SOFT, 32) : radial("fireflyglow", "200,255,90", SOFT, 32);
        const r = 7 * z; if (gl) { ctx.globalAlpha = al * 0.6; ctx.drawImage(gl, X - r, Y - r, r * 2, r * 2); ctx.globalAlpha = al; }
      }
      if (kind !== kind0) { ctx.fillStyle = PCOLOR[kind]; kind0 = kind; }
      ctx.fillRect(X - S / 2, Y - S / 2, S, S); // square, like the voxels
    }
  }
  ctx.globalAlpha = 1;
}

// Interior shade, unchanged in look: a warm pool in houses, the Mines' cool falloff. Painted once
// per screen size (at full resolution: smaller copies show rings in the dark) instead of every frame.
function roomGradient(g, vw, vh, cave) {
  const lg = g.createRadialGradient(vw / 2, vh * 0.46, vh * 0.12, vw / 2, vh * 0.46, vh * (cave ? 0.78 : 0.7));
  if (cave) { lg.addColorStop(0, "rgba(6,8,14,0.12)"); lg.addColorStop(0.5, "rgba(5,6,11,0.28)"); lg.addColorStop(1, "rgba(2,3,6,0.6)"); }
  else { lg.addColorStop(0, "rgba(255,210,140,0.16)"); lg.addColorStop(0.55, "rgba(40,28,16,0)"); lg.addColorStop(1, "rgba(10,6,2,0.5)"); }
  g.fillStyle = lg; g.fillRect(0, 0, vw + 4, vh + 4);
}
function drawRoomShade(ctx, cam, cave, q) {
  const w = Math.max(1, Math.ceil(cam.vw * q)), h = Math.max(1, Math.ceil(cam.vh * q)), key = w + "x" + h + (cave ? "c" : "r");
  if (roomBuf.key !== key || !roomBuf.g) {
    const g = buffer(roomBuf, w, h);
    if (!g) { roomGradient(ctx, cam.vw, cam.vh, cave); return; }
    roomBuf.key = key; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); g.setTransform(q, 0, 0, q, 0, 0);
    roomGradient(g, cam.vw, cam.vh, cave);
  }
  ctx.drawImage(roomBuf.c, 0, 0, w / q, h / q);
}
