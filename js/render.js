import { TILE_W, TILE_H, gridToWorld } from "./iso.js?v=78";
import { T, CROPS, inPvpZone, biomeAt } from "./world.js?v=134"; // keep in lockstep with main.js's world.js version — a stale cached copy here would draw the PvP line against OLD zone data
import { voxelSprite, voxelSprite8, WALK_FRAMES } from "./voxel.js?v=79";
import { MOB_MODELS, LEG_H, NPC_MODELS } from "./voxelmodels.js?v=78";
import { MOB_TYPES } from "./mobtypes.js?v=78";
import { BUILDING_MODELS } from "./buildingmodels.js?v=79";
import { hash2 } from "./noise.js?v=78";
import { DEFAULT_LOOK } from "./looks.js?v=79";
import { drawRiggedPlayer, whenFaceReady } from "./riggedplayer.js?v=1"; // EXPERIMENT: rigged voxel character
export { whenFaceReady };

// AI-generated painterly building sprites — drawn in place of the procedural quads for
// non-enterable buildings. Two orientations per model: _sw (door on the left/front wall)
// and _se (door on the right wall), so we never mirror art (which would flip sign text).
// Each falls back to the hand-drawn renderer until (and if) it decodes.
const BUILDING_SPRITES = {}; // model -> { sw:{img,ready}, se:{img,ready} }
for (const model of ["cottage", "elderhouse", "bank", "store", "armory", "apothecary", "church", "cabin", "lodge", "hut"]) {
  BUILDING_SPRITES[model] = {};
  for (const face of ["sw", "se"]) {
    const rec = { img: new Image(), ready: false };
    rec.img.onload = () => { rec.ready = true; };
    rec.img.src = `img/buildings/${model}_${face}.png?v=6`;
    BUILDING_SPRITES[model][face] = rec;
  }
}
// AI low-poly field-crop sprites — drawn on a tilled tile in place of the procedural voxel crop,
// scaled by growth stage. Falls back to the procedural crop until the PNG decodes.
const CROP_SPRITES = {};
// per-crop footprint WIDTH in tiles (height follows the sprite aspect) — set so relative sizes read
// right: gourds wide, roots small, tall stalks narrow-but-tall.
const CROP_W = {
  pumpkin: 0.54, melon: 0.58, cauliflower: 0.54, potato: 0.5, strawberry: 0.52, tomato: 0.52, kale: 0.5,
  eggplant: 0.52, hotpepper: 0.48, grape: 0.52, blueberry: 0.52, beet: 0.36, turnip: 0.34, carrot: 0.36,
  parsnip: 0.36, wheat: 0.48, corn: 0.4, sunflower: 0.32,
};
// fraction of the sprite HEIGHT that sits BELOW the soil line (clipped) — root crops bury their
// root so only the leafy tops/crown emerge; leafy/stalk crops bury just a sliver of their base.
const CROP_BURY = {
  turnip: 0.4, beet: 0.4, carrot: 0.44, parsnip: 0.44, potato: 0.18, onion: 0.4,
  pumpkin: 0.06, melon: 0.06, cauliflower: 0.1, tomato: 0.08, kale: 0.08, eggplant: 0.08,
  hotpepper: 0.08, grape: 0.08, blueberry: 0.08, strawberry: 0.1, wheat: 0.05, corn: 0.05, sunflower: 0.05,
};
for (const crop of ["beet", "blueberry", "carrot", "cauliflower", "corn", "eggplant", "grape", "hotpepper", "kale", "melon", "parsnip", "potato", "pumpkin", "strawberry", "sunflower", "tomato", "turnip", "wheat"]) {
  const rec = { img: new Image(), ready: false };
  rec.img.onload = () => { rec.ready = true; };
  rec.img.src = `img/crops/field-${crop}.png?v=5`;
  CROP_SPRITES[crop] = rec;
}

// standalone canopy/awning sprites — drawn as a LATER over-pass (buildingawn) so a player standing
// on the door-front tile passes UNDER the awning instead of over it. Buildings with one use the
// no-awning building sprite + this overlay.
const CANOPY_SPR = {};
for (const model of ["apothecary"]) { // store canopy removed per user; apothecary keeps its awning
  const rec = { img: new Image(), ready: false };
  rec.img.onload = () => { rec.ready = true; };
  rec.img.src = `img/buildings/canopy-${model}.png?v=1`;
  CANOPY_SPR[model] = rec;
}

// AI-generated furniture sprites for interiors — drawn at a prop's tile in place of the
// procedural furniture. Each { img, ready, scale, yoff }: scale sizes the sprite to the tile
// (width = TILE_W * z * scale), yoff nudges the base down onto the floor. Falls back to the
// procedural prop until the PNG decodes.
const FURNITURE_SPRITES = {};
const FURN_DEF = { // scale = tile-widths across; yoff = base drop in tile-half-heights
  // Only the stove uses an AI sprite; everything else reverted to the original procedural
  // furniture (the AI versions rendered larger than the originals). Stove scale matched to
  // the procedural stove's measured footprint (1.108 tile-widths).
  stove: { scale: 0.8, yoff: 0.42 },
};
for (const type of Object.keys(FURN_DEF)) {
  const rec = { img: new Image(), ready: false, ...FURN_DEF[type] };
  rec.img.onload = () => { rec.ready = true; };
  rec.img.src = `img/furniture/${type}.png?v=4`;
  FURNITURE_SPRITES[type] = rec;
}
// AI helmet FACE textures — mapped onto a real procedural cube so the helmet is a genuine
// cube (clean, geometrically consistent from every facing), with Gemini-quality face art.
// per tier: 1 bronze, 2 iron, 3 steel — each { front, side, top, back }
const HELM_TEX = {}; const helmTexN = { 1: 0, 2: 0, 3: 0 };
for (const tier of [1, 2, 3]) {
  HELM_TEX[tier] = {};
  for (const f of ["front", "side", "top", "back"]) {
    const img = new Image(); img.onload = () => { helmTexN[tier]++; }; img.src = `img/char/helm-t${tier}-${f}.png?v=1`; HELM_TEX[tier][f] = img;
  }
}
const helmTexReady = (tier) => (helmTexN[tier] || 0) >= 4;
// body (chestplate) textured-cube tiles, same per-tier scheme as the helmet
const BODY_TEX = {}; const bodyTexN = { 1: 0, 2: 0, 3: 0 };
for (const tier of [1, 2, 3]) {
  BODY_TEX[tier] = {};
  for (const f of ["front", "side", "top", "back"]) {
    const img = new Image(); img.onload = () => { bodyTexN[tier]++; }; img.src = `img/char/body-t${tier}-${f}.png?v=3`; BODY_TEX[tier][f] = img;
  }
}
const bodyTexReady = (tier) => (bodyTexN[tier] || 0) >= 4;
// legs (tassets/greaves) textured-cube tiles
const LEGS_TEX = {}; const legsTexN = { 1: 0, 2: 0, 3: 0 };
for (const tier of [1, 2, 3]) {
  LEGS_TEX[tier] = {};
  for (const f of ["front", "side", "top", "back"]) {
    const img = new Image(); img.onload = () => { legsTexN[tier]++; }; img.src = `img/char/legs-t${tier}-${f}.png?v=2`; LEGS_TEX[tier][f] = img;
  }
}
const legsTexReady = (tier) => (legsTexN[tier] || 0) >= 4;

// AI interior surface textures (floor planks + plaster/timber walls), replace the procedural
// texel floor + flat wall face when inside.
const FLOOR_TEX = new Image(); let floorTexReady = false; FLOOR_TEX.onload = () => { floorTexReady = true; }; FLOOR_TEX.src = "img/interior/floor-wood.png?v=1";
const WALL_TEX = new Image(); let wallTexReady = false; WALL_TEX.onload = () => { wallTexReady = true; }; WALL_TEX.src = "img/interior/wall-plaster.png?v=1";

// draw a furniture sprite grid-aligned: bottom-centre anchored at the tile centre (cx,cy)
function drawFurniture(ctx, rec, cx, cy, z) {
  const w = TILE_W * z * rec.scale, h = w * (rec.img.height / rec.img.width);
  const baseY = cy + (TILE_H / 2) * z * rec.yoff;
  ctx.drawImage(rec.img, cx - w / 2, baseY - h, w, h);
}

// per-building palette + accents for the hand-drawn ("old way") house renderer
// glass = warm lit-window glow; awning = [stripeA,stripeB] door canopy; finial = roof-corner cap;
// flat = flat parapet roof (vs hip); winStyle = window proportions/panes (tall|square|wide)
const HOUSE_THEME = {
  cottage: { wall: "#ece0c6", wallR: "#d6c8a8", base: "#b6a884", roof: "#c2603c", roofR: "#a64a2c", roofE: "#883c22", door: "#7a4a28", trim: "#fff6e0", glass: "#ffd97a", post: "#cdbf9c", flowers: true, awning: ["#c2603c", "#fff0d8"], finial: "#e6c64e", winStyle: "square", roofStyle: "gable", dormer: true },
  cabin:   { wall: "#8a6038", wallR: "#6f4a2a", base: "#553620", roof: "#6c4c36", roofR: "#523828", roofE: "#3e2a1c", door: "#4a3018", trim: "#a07a48", glass: "#ffcf6a", post: "#5a3c22", logs: true, awning: ["#6c4c36", "#caa45a"], winStyle: "wide", roofStyle: "gable" },
  bank:    { wall: "#cdd2d8", wallR: "#abb1b9", base: "#888e96", roof: "#2f3640", roofR: "#3a4350", roofE: "#262c34", door: "#39414f", trim: "#e6c64e", glass: "#ffe08a", post: "#eceef2", sign: "bank", awning: ["#33496e", "#e6e8ec"], finial: "#e6c64e", flat: true, winStyle: "tall" },
  store:   { wall: "#e4cc9c", wallR: "#c6aa74", base: "#a78a58", roof: "#2e3330", roofR: "#3a423c", roofE: "#232824", door: "#6a4a28", trim: "#fff0d0", glass: "#ffd97a", post: "#d8c089", sign: "store", awning: ["#2c6c38", "#fff0d0"], finial: "#e6c64e", flat: true, winStyle: "tall" },
  armory:  { wall: "#9aa0a6", wallR: "#7b8187", base: "#5d6368", roof: "#33363c", roofR: "#3e4248", roofE: "#26282c", door: "#3a3a40", trim: "#c4c8cc", glass: "#ffd27a", post: "#abb1b7", sign: "armory", awning: ["#36393e", "#c4c8cc"], finial: "#c4c8cc", flat: true, winStyle: "tall" },
  apothecary: { wall: "#b9c8a4", wallR: "#99a986", base: "#6d7c5e", roof: "#3a3046", roofR: "#463a54", roofE: "#2c2436", door: "#4a3a5c", trim: "#ece4cc", glass: "#c8f0a0", post: "#c4cfae", sign: "apothecary", awning: ["#5a3a7c", "#ece4cc"], finial: "#b88ae0", flat: true, winStyle: "square" }, // the Potions Master's herbalist shop — sage walls, plum roof, glowing green glass
  church:  { wall: "#c9cbd2", wallR: "#a7aab2", base: "#7c7f88", roof: "#3a4152", roofR: "#2f3543", roofE: "#242935", door: "#5a4326", trim: "#e8e2d0", glass: "#a8c8f0", post: "#d6d8dc", sign: "church", finial: "#e6c64e", spire: true, arch: true, winStyle: "tall" }, // grey stone temple — slate hip roof, belfry + tapering spire with a gilded orb (no cross), tall arched blue-glass windows, lunette over the door
  lodge:   { wall: "#7e5a34", wallR: "#664628", base: "#4e3420", roof: "#3f6a3a", roofR: "#30522d", roofE: "#24401f", door: "#4a3018", trim: "#caa45a", glass: "#ffcf6a", post: "#5a3c22", logs: true, winStyle: "square", roofStyle: "gable", dormer: true }, // no awning — canopy removed (sprite + procedural fallback)
  hut:     { wall: "#b8a888", wallR: "#9a8c6e", base: "#6e6450", roof: "#5a5e64", roofR: "#45484e", roofE: "#34363a", door: "#3a3128", trim: "#cabfa0", glass: "#ffcf6a", post: "#8a7e64", winStyle: "wide", roofStyle: "hip" },
};

// per-crop visual FORM so each crop reads distinctly in-world (not just a recolor of its kind)
const CROP_FORM = { carrot: "cone", parsnip: "cone", turnip: "bulb", beet: "bulb", potato: "tuber", corn: "cob", wheat: "grain", sunflower: "flower", pumpkin: "gourd", melon: "gourd", cauliflower: "head", kale: "frill", strawberry: "lowberry", grape: "cluster", blueberry: "cluster", eggplant: "pod", hotpepper: "pod", tomato: "fruitbush" };

// offscreen canvas that works in a browser, a worker, or returns null where unsupported
function makeCanvas(w, h) {
  if (typeof document !== "undefined" && document.createElement) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
  }
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  return null;
}

// ---- bright voxel palette ----
// interior far walls: tall plaster backdrop (value-separated from the #9c7142 wood floor) that
// paintings/windows/sconces hang on; near walls stay a low border so the camera sees into the room.
// Walls are THIN slabs (INWALL_D of a tile deep) hugging the tile's outer edge, so the top face
// reads as a wall cap, not a tile-wide ledge.
const INWALL_H = 24, INWALL_D = 0.35, INWALL_COL = "#cfbc93", INWALL_CAP = "#7c5a38";

const PAL = {
  bg: "#a9d3ec", // light sky blue — the void around the map reads as sky (was the flat green #2b8a4a)
  grassTop: ["#5cbd47", "#54b441", "#63c451", "#4fae3d"],
  grassGrid: "rgba(38,110,40,0.45)",
  tuft: ["#3f9a34", "#6fce58"],
  flower: ["#e8d24a", "#e87ab0", "#dfe3ec", "#c98ce0"],
  waterTop: "#3f93dd",
  waterDeep: "#2f7ec7",
  waterShore: "#7cc0ee",
  waterMid: "#56a6e6",
  waterFoam: "#bfe6f6",
  waterGrid: "rgba(28,86,150,0.4)",
  sandTop: "#dccd8c",
  dirtTop: "#9a7448",
  dirtGrid: "rgba(110,80,45,0.45)",
  tilledTop: "#7a5634",
  tilledWet: "#553a20",
  tilledGrid: "rgba(60,40,22,0.65)",
  stoneTop: "#b8b2a4",
  stoneGrid: "rgba(90,86,78,0.5)",
  woodTop: "#9c7142",
  woodGrid: "rgba(70,48,26,0.5)",
};

// Minecraft-style baked tile textures. Each tile is filled with a DENSE value-noise grid
// of texels drawn from a per-type colour `ramp` (like a 16px MC texture), then structured
// features are layered (cobble stones+mortar, plank seams+knots, grass blades, furrows…),
// then a baked AO gradient. Rendered once per (type,zoom) into a cached diamond (see _texTile).
// muted, tight colour ramps (low contrast = calmer ground). Stone is a tidy brick road.
const TEX = {
  grass:    { base: "#54a542", grid: "rgba(40,92,42,0.35)", ramp: ["#57a845", "#52a340", "#5aac49", "#4f9d3b"], feat: "grass", texel: 1.7 },
  dirt:     { base: "#876a46", grid: "rgba(58,42,26,0.4)",  ramp: ["#8a6d49", "#836544", "#8f7250", "#7d5f3f"], feat: "dirt", texel: 1.7 },
  stone:    { base: "#9a9082", grid: "rgba(80,74,66,0.4)",  ramp: ["#a39a8b", "#988e7f", "#aaa192", "#918776"], mortar: "#6f685d", feat: "brick" },
  sand:     { base: "#ddcd92", grid: "rgba(180,160,112,0.32)", ramp: ["#e0d196", "#d9c98c", "#e5d79c", "#d3c285"], feat: "sand", texel: 1.4 },
  snow:     { base: "#edf2f6", grid: "rgba(160,178,196,0.32)", ramp: ["#f0f4f8", "#e9eef3", "#f3f6fa", "#e4ebf0"], feat: "snow", texel: 1.6 },
  dgrass:   { base: "#2f4a2c", grid: "rgba(18,30,16,0.42)", ramp: ["#324e2f", "#2d4629", "#355230", "#2a4226"], feat: "grass", texel: 1.7 },
  charcoal: { base: "#3a322e", grid: "rgba(16,12,10,0.42)", ramp: ["#3e362f", "#362e2a", "#423a33", "#322b27"], feat: "charcoal", texel: 1.7 },
  cave:     { base: "#1e1c1b", grid: "rgba(8,6,4,0.55)",   ramp: ["#211f1d", "#1b1918", "#242220", "#191614"], feat: "dirt", texel: 1.6 },
  wood:     { base: "#9c7142", grid: "rgba(64,44,24,0.5)",  ramp: ["#a07748", "#977040", "#a67e4e", "#8e6539"], feat: "planks", texel: 1.7 },
  dock:     { base: "#9c763f", grid: "rgba(60,40,22,0.6)",  ramp: ["#a07a48", "#977240", "#a8804e", "#8c6838"], feat: "planks", texel: 1.7 },
  tilled:   { base: "#74502e", grid: "rgba(52,36,20,0.5)",  ramp: ["#7a5634", "#6e4c2c", "#7f5d3a", "#684626"], feat: "furrows", texel: 1.7 },
  tilledWet:{ base: "#523820", grid: "rgba(34,22,12,0.5)",  ramp: ["#563c22", "#4e361e", "#5c4126", "#48321c"], feat: "furrows", texel: 1.7 },
  farmland: { base: "#5a3f26", grid: "rgba(30,20,12,0.55)", ramp: ["#5e4329", "#553b23", "#634830", "#4c3420"], feat: "furrows", texel: 1.9 }, // dedicated farm-plot soil: rich dark, distinct from path dirt + tilled
};

// face shading with a warm-top / cool-shadow tint for a richer voxel look
function face(hex, which) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  // hue-shifted ramp: highlights toward the warm light, shadows toward cool sky-blue
  if (which === "top") { r += 13; g += 9; b *= 0.95; }                 // warm highlight
  else if (which === "left") { r *= 0.82; g *= 0.85; b = b * 0.92 + 7; }  // cool mid
  else { r *= 0.55; g *= 0.6; b = b * 0.74 + 13; }                     // cool sky-shadow
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}
// scale an "rgb(r,g,b)" string by a factor (for gradient stops / AO)
function rgbScale(c, f) {
  const m = c.match(/\d+/g);
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${cl(+m[0])},${cl(+m[1])},${cl(+m[2])})`;
}
// scale a "#rrggbb" hex by a factor
function hexScale(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${cl((n >> 16) & 255)},${cl((n >> 8) & 255)},${cl(n & 255)})`;
}
// scale a "#rrggbb" hex by a factor, returning hex (box() needs a hex baseHex)
function hexShade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  const r = cl((n >> 16) & 255), g = cl((n >> 8) & 255), b = cl(n & 255);
  return "#" + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}
// deterministic 32-bit hash of a string (for name-seeded remote-player looks)
function strHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// pick a stable, varied look for a remote player from their name + an options table
function looksFromName(name, L) {
  const h = strHash(name);
  const pick = (arr, shift) => arr[(h >>> shift) % arr.length];
  return {
    skin: pick(L.skin, 0), hair: pick(L.hair, 4), hairStyle: pick(L.hairStyle, 9),
    shirt: pick(L.shirt, 14), pants: pick(L.pants, 20),
  };
}

// ---------- Data-driven worn cosmetics ----------
// One generic renderer (_cosmetic) draws any worn piece from a small data spec, so adding/tuning a
// cosmetic = editing data, not writing a bespoke render fn. Iterate the look with preview-cosmetics.mjs.
// Palette per tier: [base, dark, accent].
const GEAR_PAL = {
  1: ["#b87333", "#8a5526", "#e6b878"], // bronze (warm copper)
  2: ["#c8ccd0", "#9aa0a6", "#eef1f4"], // iron (light grey)
  3: ["#9aa6b4", "#71808e", "#e6eef4"], // steel (cool blue-grey)
};
// Parts are drawn relative to the player baseline `by` (feet); offsets dx/dy are in z-units.
// shape: "box" (footprint w, height h) | "dome" (rounded cap rx wide, ry tall) | "plume" (thin crest).
// c = palette index (0 base / 1 dark / 2 accent). Anchors are baked into dy (head crown ≈ -20, torso ≈ -9, legs ≈ 0).
const COSMETICS = {
  helmet: [
    { shape: "box",  dx: -5.8, dy: -15.6, w: 0.07, h: 5.0, c: 1 },   // left cheek guard (thin vertical, frames the face — NOT a wide plate)
    { shape: "box",  dx:  5.8, dy: -15.6, w: 0.07, h: 5.0, c: 1 },   // right cheek guard
    { shape: "dome", dx: 0,    dy: -19.0, rx: 12.6, ry: 9.4, c: 0 }, // rounded crown dome (wide enough to cover the head's top corners; brow drawn as an arc in _helmet)
  ],
  body: [
    { shape: "box", dx: 0,  dy: -5, w: 0.38, h: 11, c: 0 },    // chestplate over the shirt — extends down to OVERLAP the leggings' top (drawn after legs, so it stacks on top)
    { shape: "box", dx: -7, dy: -8, w: 0.14, h: 3.5, c: 1 },   // left shoulder pad
    { shape: "box", dx:  7, dy: -8, w: 0.14, h: 3.5, c: 1 },   // right shoulder pad
  ],
  legs: [
    { shape: "box", dx: 0, dy: 0, w: 0.36, h: 5, c: 0 },       // greaves over the trousers
  ],
};

// Tunable helmet config (the cosmetic-editor.html tool edits this live via r.helmetCfg).
// These defaults reproduce the v=109 helmet EXACTLY when no helmetCfg is set.
export const DEFAULT_HELMET_CFG = {
  dome:  { on: true, rxu: 11, ryu: 8.5, baseY: 16 },           // rounded crown (rxu≈32*0.34=10.88 covers the head)
  neck:  { on: true, y: 15, halfW: 5.5 },                       // iso "V" collar below the head
  visor: { fxOff: 4.2, vw: 3.9, browY: 20, slitY: 19, slitH: 2.4, eyeY: 18.5, bars: 5 }, // grilled visor on the front
  crest: { on: true },                                          // steel (tier 3) crest spike
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this._tileCache = new Map(); // pre-rendered ground-tile sprites (avoids per-frame gradients)
  }

  resize(cam) {
    // Size the backing buffer to the canvas's ACTUAL displayed box (clientWidth/Height),
    // not window.inner* — so the buffer aspect always matches the CSS box and the view never
    // stretches when the mobile URL bar shows/hides or on pinch-zoom (those shift innerHeight
    // but not the position:fixed wrap the canvas fills).
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    cam.vw = w; cam.vh = h;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  // ---------- voxel box ----------
  box(cx, cy, z, H, baseHex, s = 1, edge = false) {
    const ctx = this.ctx;
    const hw = (TILE_W / 2) * z * s, hh = (TILE_H / 2) * z * s, h = H * z;
    const Tt = [cx, cy - hh - h], Rt = [cx + hw, cy - h], Bt = [cx, cy + hh - h], Lt = [cx - hw, cy - h];
    const B_ = [cx, cy + hh], R_ = [cx + hw, cy], L_ = [cx - hw, cy];

    // LEFT face — vertical gradient = baked ambient occlusion (light top, dark base)
    const lc = face(baseHex, "left");
    const lg = ctx.createLinearGradient(0, Lt[1], 0, B_[1]);
    lg.addColorStop(0, rgbScale(lc, 1.14)); lg.addColorStop(1, rgbScale(lc, 0.64));
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(L_[0], L_[1]); ctx.lineTo(B_[0], B_[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Lt[0], Lt[1]);
    ctx.closePath(); ctx.fill();

    // RIGHT face
    const rc = face(baseHex, "right");
    const rg = ctx.createLinearGradient(0, Rt[1], 0, B_[1]);
    rg.addColorStop(0, rgbScale(rc, 1.14)); rg.addColorStop(1, rgbScale(rc, 0.64));
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.moveTo(B_[0], B_[1]); ctx.lineTo(R_[0], R_[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]);
    ctx.closePath(); ctx.fill();

    // TOP face — soft gradient (far edge brighter), reads as soft light
    const tc = face(baseHex, "top");
    const tg = ctx.createLinearGradient(0, Tt[1], 0, Bt[1]);
    tg.addColorStop(0, rgbScale(tc, 1.07)); tg.addColorStop(1, rgbScale(tc, 0.92));
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(Tt[0], Tt[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Lt[0], Lt[1]);
    ctx.closePath(); ctx.fill();

    // rim light on the two upper edges of the top face
    ctx.strokeStyle = rgbScale(tc, 1.22); ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Lt[0], Lt[1]); ctx.lineTo(Tt[0], Tt[1]); ctx.lineTo(Rt[0], Rt[1]);
    ctx.stroke();

    if (edge) { // crisp voxel silhouette
      ctx.strokeStyle = "rgba(22,28,20,0.3)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(L_[0], L_[1]); ctx.lineTo(B_[0], B_[1]); ctx.lineTo(R_[0], R_[1]);
      ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Tt[0], Tt[1]); ctx.lineTo(Lt[0], Lt[1]);
      ctx.closePath(); ctx.stroke();
    }
  }

  // rectangular voxel cuboid (w × d footprint in tiles, H px tall) — for Minecraft-style mobs
  boxR(cx, cy, z, w, d, H, hex, edge = false) {
    const ctx = this.ctx;
    const HW = (TILE_W / 2) * z, HH = (TILE_H / 2) * z, a = w / 2, b = d / 2, h = H * z;
    const F = [cx + (a - b) * HW, cy + (a + b) * HH];  // front (nearest)
    const R = [cx + (a + b) * HW, cy + (a - b) * HH];  // right
    const L = [cx - (a + b) * HW, cy + (b - a) * HH];  // left
    const B = [cx + (b - a) * HW, cy - (a + b) * HH];  // back
    const t = (p) => [p[0], p[1] - h];
    const Ft = t(F), Rt = t(R), Lt = t(L), Bt = t(B);
    const quad = (p1, p2, p3, p4, style) => {
      ctx.fillStyle = style;
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.lineTo(p4[0], p4[1]);
      ctx.closePath(); ctx.fill();
    };
    const lc = face(hex, "left"), rc = face(hex, "right"), tc = face(hex, "top");
    let g = ctx.createLinearGradient(0, Lt[1], 0, F[1]); g.addColorStop(0, rgbScale(lc, 1.14)); g.addColorStop(1, rgbScale(lc, 0.64));
    quad(L, F, Ft, Lt, g);
    g = ctx.createLinearGradient(0, Rt[1], 0, F[1]); g.addColorStop(0, rgbScale(rc, 1.14)); g.addColorStop(1, rgbScale(rc, 0.64));
    quad(F, R, Rt, Ft, g);
    g = ctx.createLinearGradient(0, Bt[1], 0, Ft[1]); g.addColorStop(0, rgbScale(tc, 1.07)); g.addColorStop(1, rgbScale(tc, 0.92));
    quad(Bt, Rt, Ft, Lt, g);
    ctx.strokeStyle = rgbScale(tc, 1.22); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Lt[0], Lt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.stroke();
    if (edge) {
      ctx.strokeStyle = "rgba(22,28,20,0.3)";
      ctx.beginPath();
      ctx.moveTo(L[0], L[1]); ctx.lineTo(F[0], F[1]); ctx.lineTo(R[0], R[1]);
      ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Lt[0], Lt[1]);
      ctx.closePath(); ctx.stroke();
    }
  }

  // draw an image clipped to the tile diamond (interior floor). The texture is placed
  // world-anchored (offset by the room-origin screen point) so planks stay continuous
  // across tiles and don't swim when the camera follows the player.
  _texImgTile(cx, cy, z, img, ox, oy) {
    const ctx = this.ctx, hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
    const T = TILE_W * z; // texture repeat size in screen px (square)
    ctx.save();
    ctx.beginPath(); ctx.moveTo(cx, cy - hh); ctx.lineTo(cx + hw, cy); ctx.lineTo(cx, cy + hh); ctx.lineTo(cx - hw, cy); ctx.closePath(); ctx.clip();
    // tile the texture across the diamond's bbox, phase-locked to the room origin (ox,oy)
    const x0 = cx - hw, y0 = cy - hh, x1 = cx + hw, y1 = cy + hh;
    const sx = x0 - ((x0 - ox) % T + T) % T, sy = y0 - ((y0 - oy) % T + T) % T;
    for (let yy = sy; yy < y1; yy += T) for (let xx = sx; xx < x1; xx += T) ctx.drawImage(img, xx, yy, T, T);
    ctx.restore();
  }

  flat(cx, cy, z, fill, grid, s = 1, grad = false) {
    const ctx = this.ctx;
    const hw = (TILE_W / 2) * z * s, hh = (TILE_H / 2) * z * s;
    ctx.beginPath();
    ctx.moveTo(cx, cy - hh); ctx.lineTo(cx + hw, cy); ctx.lineTo(cx, cy + hh); ctx.lineTo(cx - hw, cy);
    ctx.closePath();
    if (grad) { // gentle top-to-bottom light on ground tiles, so they aren't dead-flat
      const g = ctx.createLinearGradient(0, cy - hh, 0, cy + hh);
      g.addColorStop(0, hexScale(fill, 1.06)); g.addColorStop(1, hexScale(fill, 0.9));
      ctx.fillStyle = g;
    } else ctx.fillStyle = fill;
    ctx.fill();
    if (grid) { ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.stroke(); }
  }

  // ground tiles are numerous and identical per type — render each once to an
  // offscreen sprite and blit, instead of re-stroking a gradient diamond every frame.
  _cachedFlat(cx, cy, z, fill, grid, s = 1, grad = false) {
    const zs = z * s;
    const key = `${fill}|${grid}|${grad ? 1 : 0}|${zs.toFixed(3)}`;
    let spr = this._tileCache.get(key);
    if (spr === undefined) {
      const w = Math.ceil(TILE_W * zs) + 2, h = Math.ceil(TILE_H * zs) + 2;
      const off = makeCanvas(w, h);
      if (off) {
        const g = off.getContext("2d");
        const ox = w / 2, oy = h / 2, hw = (TILE_W / 2) * zs, hh = (TILE_H / 2) * zs;
        g.beginPath(); g.moveTo(ox, oy - hh); g.lineTo(ox + hw, oy); g.lineTo(ox, oy + hh); g.lineTo(ox - hw, oy); g.closePath();
        if (grad) { const lg = g.createLinearGradient(0, oy - hh, 0, oy + hh); lg.addColorStop(0, hexScale(fill, 1.06)); lg.addColorStop(1, hexScale(fill, 0.9)); g.fillStyle = lg; }
        else g.fillStyle = fill;
        g.fill();
        if (grid) { g.strokeStyle = grid; g.lineWidth = 1; g.stroke(); }
        spr = { c: off, w, h };
      } else spr = null; // no offscreen support (some test envs) -> fall back to direct draw
      if (this._tileCache.size > 200) this._tileCache.clear(); // bound growth across zoom levels
      this._tileCache.set(key, spr);
    }
    if (spr) this.ctx.drawImage(spr.c, Math.round(cx - spr.w / 2), Math.round(cy - spr.h / 2));
    else this.flat(cx, cy, z, fill, grid, s, grad);
  }

  // Minecraft-style textured ground tile: dense value-noise texel grid + structured
  // features + baked AO, cached once per (type, zoom) into a diamond sprite.
  _texTile(cx, cy, z, type) {
    const key = `tex|${type}|${z.toFixed(3)}`;
    let spr = this._tileCache.get(key);
    if (spr === undefined) {
      const T = TEX[type], w = Math.ceil(TILE_W * z) + 2, h = Math.ceil(TILE_H * z) + 2;
      const off = T && makeCanvas(w, h);
      if (off) {
        const g = off.getContext("2d");
        const ox = w / 2, oy = h / 2, hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
        const dia = () => { g.beginPath(); g.moveTo(ox, oy - hh); g.lineTo(ox + hw, oy); g.lineTo(ox, oy + hh); g.lineTo(ox - hw, oy); g.closePath(); };
        g.save(); dia(); g.clip();
        this._paintTex(g, T, w, h, z);
        // gentle baked AO: faint sheen top, soft shadow toward the bottom
        const ao = g.createLinearGradient(0, oy - hh, 0, oy + hh);
        ao.addColorStop(0, "rgba(255,250,235,0.06)"); ao.addColorStop(0.5, "rgba(0,0,0,0)"); ao.addColorStop(1, "rgba(0,0,0,0.13)");
        g.fillStyle = ao; g.fillRect(0, 0, w, h);
        g.restore();
        if (T.grid) { dia(); g.strokeStyle = T.grid; g.lineWidth = 1; g.stroke(); }
        spr = { c: off, w, h };
      } else spr = null;
      if (this._tileCache.size > 280) this._tileCache.clear();
      this._tileCache.set(key, spr);
    }
    if (spr) this.ctx.drawImage(spr.c, Math.round(cx - spr.w / 2), Math.round(cy - spr.h / 2));
    else this.flat(cx, cy, z, (TEX[type] || {}).base || "#56b042", null, 1, true);
  }
  // baked pattern for one tile type (seeded so the cache is stable)
  _paintTex(g, T, w, h, z) {
    let s = ((T.base.charCodeAt(1) + T.feat.length * 131) * 2654435761) >>> 0;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    const ramp = T.ramp, RN = ramp.length;
    if (T.feat === "brick") { this._paintBrick(g, T, w, h, z); return; } // tidy road, no noise base
    const c = Math.max(2, Math.round(z * (T.texel || 1.6)));     // texel size px
    // 1) dense value-noise base — every texel a varied shade (the muted MC "pixel" look)
    for (let y = -c; y < h; y += c) for (let x = -c; x < w; x += c) {
      s = (s * 1664525 + 1013904223) >>> 0;
      g.fillStyle = ramp[(s >>> 11) % RN];
      g.fillRect(x, y, c + 1, c + 1);
    }
    const dark = hexScale(T.base, 0.74), light = hexScale(T.base, 1.12);
    // 2) softened structured features per material
    if (T.feat === "grass") { // a few clustered blades
      g.lineWidth = Math.max(1, c * 0.6);
      for (let i = 0; i < 12; i++) { g.strokeStyle = ramp[(rnd() * RN) | 0]; const x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * c, y - c * (1.2 + rnd())); g.stroke(); }
    } else if (T.feat === "dirt") { // sparse pebbles
      for (let i = 0; i < 7; i++) { g.fillStyle = rnd() > 0.85 ? "#a09a8e" : dark; const x = rnd() * w, y = rnd() * h, r = c * (0.5 + rnd() * 0.7); g.beginPath(); g.ellipse(x, y, r, r * 0.7, 0, 0, 7); g.fill(); }
    } else if (T.feat === "sand") { // faint wind ripples
      g.strokeStyle = "rgba(176,156,108,0.28)"; g.lineWidth = Math.max(1, c * 0.5);
      for (let k = 0; k < 4; k++) { const y = (k / 4) * h + rnd() * 4; g.beginPath(); for (let x = 0; x <= w; x += 4) g.lineTo(x, y + Math.sin(x * 0.25 + k) * c * 0.8); g.stroke(); }
    } else if (T.feat === "snow") { // a couple of sparkles
      for (let i = 0; i < 5; i++) { g.fillStyle = "rgba(255,255,255,0.85)"; g.fillRect(rnd() * w, rnd() * h, c, c); }
    } else if (T.feat === "charcoal") { // ash + a few embers
      for (let i = 0; i < 5; i++) { g.fillStyle = rnd() > 0.65 ? "rgba(255,120,40,0.6)" : "#4a423c"; g.fillRect(rnd() * w, rnd() * h, c, c); }
    } else if (T.feat === "planks") { // 3 boards: seams, light grain, a knot
      const bh = h / 3; g.strokeStyle = "rgba(50,32,16,0.55)"; g.lineWidth = Math.max(1, c * 0.6);
      for (let b = 1; b < 3; b++) { g.beginPath(); g.moveTo(0, b * bh); g.lineTo(w, b * bh); g.stroke(); }
      g.strokeStyle = hexScale(T.base, 0.86); g.lineWidth = 1;
      for (let i = 0; i < 6; i++) { const y = rnd() * h; g.beginPath(); g.moveTo(rnd() * w * 0.5, y); g.lineTo(rnd() * w * 0.5 + w * 0.5, y); g.stroke(); }
      g.fillStyle = dark; g.beginPath(); g.ellipse(w * 0.62, bh * 0.5, c * 0.8, c * 0.55, 0, 0, 7); g.fill();
    } else if (T.feat === "furrows") { // raised ridges: light crest, dark trough
      const rows = 5;
      for (let r = 0; r < rows; r++) { const y = (r / rows) * h; g.fillStyle = light; g.fillRect(0, y, w, c); g.fillStyle = "rgba(30,20,10,0.4)"; g.fillRect(0, y + h / rows - c, w, c); }
    }
  }
  // tidy running-bond brick aligned to the iso ground plane (for paths / plaza)
  _paintBrick(g, T, w, h, z) {
    const ramp = T.ramp, RN = ramp.length;
    let s = 0x9e3779b9 >>> 0; const ox = w / 2, oy = h / 2, hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
    g.save();
    g.translate(ox, oy);
    g.transform(hw, hh, -hw, hh, 0, 0); // unit tile-space: diamond top face = [-0.5,0.5]^2, bricks lie flat
    g.fillStyle = T.mortar; g.fillRect(-0.5, -0.5, 1, 1); // mortar bed
    const NR = 4, NC = 4, bh = 1 / NR, bw = 1 / NC, gap = 0.018;
    for (let r = 0; r < NR; r++) {
      const ty = -0.5 + r * bh, off = (r % 2) * bw * 0.5;
      for (let tx = -0.5 - bw + off; tx < 0.5; tx += bw) {
        s = (s * 1664525 + 1013904223) >>> 0;
        g.fillStyle = ramp[(s >>> 11) % RN];
        g.fillRect(tx + gap, ty + gap, bw - gap * 2, bh - gap * 2);
      }
    }
    g.restore();
  }

  // ---------- main frame ----------
  draw(world, cam, player, env) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = env.bgOverride || (env.inside ? "#15110d" : PAL.bg); // bgOverride: per-map mood sky (Wilderness dusk, deep-wild reds)
    ctx.fillRect(0, 0, cam.vw, cam.vh);

    const z = cam.zoom;
    this.world = world; // expose for _prop neighbour lookups (e.g. connecting fence rails)
    this.env = env;     // expose for hover-gated UI (crop timers only show on the aimed/hovered tile)
    // interior floor reverted to the original procedural texel tiles (AI plank texture disabled)
    this._useFloorTex = false;
    if (this._useFloorTex) { const o = cam.worldToScreen(0, 0); this._floorOX = o.x; this._floorOY = o.y; }
    const wave = env.now || (env.timeMin || 0) * 0.05; // real-time seconds for water animation
    this._now = env.now || 0;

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
    // tall props (trees have ~3 tiles of canopy reaching UP) sit on tiles below/right of the view but
    // their tops poke into it — extend the scan there, MORE when zoomed out, so they don't pop in at the edge.
    const tallM = Math.max(8, Math.ceil(10 / Math.max(0.4, z)));
    let x0 = Math.max(0, (minGx | 0) - 2), x1 = Math.min(world.w - 1, (maxGx | 0) + tallM);
    let y0 = Math.max(0, (minGy | 0) - 2), y1 = Math.min(world.h - 1, (maxGy | 0) + tallM);
    // map sharding: never draw tiles outside the current piece (beyond its edge = void)
    if (env.clip) {
      x0 = Math.max(x0, env.clip.x0); x1 = Math.min(x1, env.clip.x1);
      y0 = Math.max(y0, env.clip.y0); y1 = Math.min(y1, env.clip.y1);
    }

    // ---- ground pass ----
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const i = world.idx(gx, gy);
        const t = world.ground[i];
        const wpt = gridToWorld(gx, gy);
        const s = cam.worldToScreen(wpt.x, wpt.y);
        const cx = Math.round(s.x), cy = Math.round(s.y);

        if (t === T.WATER) {
          // seamless deep-water base (full-size, fixed level) + each tile's full-size
          // surface bobbing up/down. Height gaps between neighbours just reveal the
          // darker base (wave troughs) instead of a hard grid border.
          // depth shading: shallow (touches land) -> mid (land within 2) -> deep open water
          const shore = !world.isWater(gx + 1, gy) || !world.isWater(gx - 1, gy) ||
                        !world.isWater(gx, gy + 1) || !world.isWater(gx, gy - 1);
          const mid = shore || !world.isWater(gx + 2, gy) || !world.isWater(gx - 2, gy) || !world.isWater(gx, gy + 2) || !world.isWater(gx, gy - 2) ||
                      !world.isWater(gx + 1, gy + 1) || !world.isWater(gx - 1, gy - 1) || !world.isWater(gx + 1, gy - 1) || !world.isWater(gx - 1, gy + 1);
          this.flat(cx, cy + 5 * z, z, PAL.waterDeep, null, 1);   // continuous deep base
          const bob = Math.sin(wave * 1.6 + gx * 0.9 + gy * 0.7) * 2.4 * z;
          this.flat(cx, cy + 2.5 * z + bob, z, shore ? PAL.waterShore : mid ? PAL.waterMid : PAL.waterTop, null, 1);
          if (!mid) this._waterFish(cx, cy + bob, z, gx, gy, wave); // little fish dart in open water
        } else if (t === T.SAND) {
          this._texTile(cx, cy, z, "sand");
          this._sandDetail(cx, cy, z, gx, gy); // extra pebbles / ripples
        } else if (t === T.DIRT) {
          this._texTile(cx, cy, z, "dirt");
        } else if (t === T.STONE) {
          this._texTile(cx, cy, z, "stone");
        } else if (t === T.WOOD) {
          if (this._useFloorTex) this._texImgTile(cx, cy, z, FLOOR_TEX, this._floorOX, this._floorOY);
          else this._texTile(cx, cy, z, "wood");
        } else if (t === T.DOCK) {
          this._texTile(cx, cy, z, "dock");
        } else if (t === T.TILLED) {
          const c = world.crops.get(i);
          this._texTile(cx, cy, z, c && c.watered ? "tilledWet" : "tilled");
        } else if (t === T.FARMLAND) {
          this._texTile(cx, cy, z, "farmland");
        } else if (t === T.SNOW) {
          this._texTile(cx, cy, z, "snow");
          this._snowDetail(cx, cy, z, gx, gy);
        } else if (t === T.DGRASS) {
          this._texTile(cx, cy, z, "dgrass");
          this._wildDetail(cx, cy, z, gx, gy);
        } else if (t === T.CHARCOAL) {
          this._texTile(cx, cy, z, "charcoal");
          this._emberDetail(cx, cy, z, gx, gy);
        } else if (t === T.LAVA) {
          this._lavaTile(cx, cy, z, gx, gy, wave);
        } else if (t === T.CAVE) {
          this._texTile(cx, cy, z, "cave");
        } else {
          this._texTile(cx, cy, z, "grass");
          this._detail(cx, cy, z, gx, gy); // grass tufts / flowers
        }
      }
    }

    // red boundary line where PvP begins: stroke every tile edge where a Wilderness-zone tile
    // borders a safe tile (surface only — zone coords are global, interiors/deep maps are local)
    if (!env.inside) {
      const ctx = this.ctx;
      ctx.save(); ctx.strokeStyle = "#e03434"; ctx.lineWidth = Math.max(2, 2.2 * z); ctx.globalAlpha = 0.8; ctx.lineCap = "round";
      ctx.beginPath();
      for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
        // ONLY the town-facing border between the Wilderness PvP zone and its safe buffer — NOT the
        // map-edge / open-water flanks of the arm (stroking those made the line look like it wrapped the whole map).
        if (!inPvpZone(gx, gy) || inPvpZone(gx, gy + 1)) continue; // a PvP tile whose south (town-side) neighbour is the safe zone
        const wpt = gridToWorld(gx, gy), s = cam.worldToScreen(wpt.x, wpt.y);
        const cx = Math.round(s.x), cy = Math.round(s.y), hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
        ctx.moveTo(cx - hw, cy); ctx.lineTo(cx, cy + hh); // SW edge (toward gy+1) — the safe↔PvP separator
      }
      ctx.stroke(); ctx.restore();
    }

    // floor arrows at edges that connect to another map piece
    if (env.mapExits) this._mapArrows(env, cam);

    // click-to-walk destination marker (pulsing ring on the target tile)
    if (env.navMark) {
      const wpt = gridToWorld(env.navMark.x, env.navMark.y), s = cam.worldToScreen(wpt.x, wpt.y);
      const pulse = 0.5 + 0.5 * Math.sin((env.now || 0) * 6);
      ctx.save();
      ctx.translate(s.x, s.y); ctx.scale(1, TILE_H / TILE_W);
      ctx.strokeStyle = `rgba(255,232,120,${0.5 + pulse * 0.4})`; ctx.lineWidth = 2 * z;
      ctx.beginPath(); ctx.arc(0, 0, (TILE_W / 2) * z * (0.55 + pulse * 0.25), 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    // ---- entity pass (depth-sorted) ----
    const ents = [];
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const i = world.idx(gx, gy);
        const p = world.props[i];
        // rugs/mats are FLAT floor décor: paint them now (right after the ground pass) instead of
        // depth-sorting them with entities — sorted, a rug spanning toward the camera overdraws the
        // feet of a player standing just north of it (visible walking glitch on carpets)
        if (p && (p.type === "rug" || p.type === "mat") && !world.isWater(gx, gy)) {
          const wpt = gridToWorld(gx, gy), s = cam.worldToScreen(wpt.x, wpt.y);
          this._prop(Math.round(s.x), Math.round(s.y), z, p, gx, gy);
        } else if (p && !world.isWater(gx, gy)) ents.push({ d: gx + gy, gx, gy, kind: "prop", data: p }); // never draw a prop sitting on water (admin water-paint / edge cases)
        const cr = world.crops.get(i);
        if (cr) ents.push({ d: gx + gy + 0.015, gx, gy, kind: "crop", data: cr }); // below the player/mob/npc tie-break offsets so a character standing ON a crop draws OVER it (not under)
      }
    }
    if (world.bed) ents.push({ d: world.bed.x + world.bed.y, gx: world.bed.x, gy: world.bed.y, kind: "bed" });
    // (bin/trader/bank stalls are no longer drawn — the shop BUILDINGS are the shops now;
    //  you still trade by standing near each shop's door. Interaction is proximity-based.)
    if (world.fountain) ents.push({ d: world.fountain.x + world.fountain.y + 0.5, gx: world.fountain.x, gy: world.fountain.y, kind: "fountain" });
    if (world.spinner) ents.push({ d: world.spinner.x + world.spinner.y, gx: world.spinner.x, gy: world.spinner.y, kind: "spinner" });
    if (world.npcs) for (const n of world.npcs) ents.push({ d: n.x + n.y + 0.04, gx: n.x, gy: n.y, kind: "npc", data: n }); // world===activeWorld: surface npcs outside, interior shopkeeper inside
    if (world.caveMouth) ents.push({ d: world.caveMouth.x + world.caveMouth.y, gx: world.caveMouth.x, gy: world.caveMouth.y, kind: "cavemouth" }); // town surface
    if (world.volcanoRift) ents.push({ d: world.volcanoRift.x + world.volcanoRift.y, gx: world.volcanoRift.x, gy: world.volcanoRift.y, kind: "volcanorift" }); // wilderness rift
    if (world.caveExit && !world.isDeep) ents.push({ d: world.caveExit.x + world.caveExit.y + 0.05, gx: world.caveExit.x, gy: world.caveExit.y, kind: "caveexit" }); // Mines/Volcano ladder up (deep Wilderness uses edge floor-arrows instead)
    if (world.house) {
      // anchor depth at the FRONT-LEFT corner of the footprint, so anyone standing on
      // the porch / front-left (lower x+y than the door) still draws in front of the
      // house instead of being covered by the near wall; players behind (north) still
      // draw under the roof.
      const ho = world.house;
      ents.push({ d: ho.x + (ho.y + ho.h - 1), gx: ho.x, gy: ho.y, kind: "house" });
    }
    if (world.houses) { // decorative voxel village
      for (const b of world.houses) {
        const c = (b.foot - 1) / 2;
        ents.push({ d: b.x + (b.y + b.foot - 1), gx: b.x + c, gy: b.y + c, kind: "building", data: b });
        ents.push({ d: (b.x + b.foot - 1) + (b.y + b.foot - 1) + 0.6, gx: b.x + c, gy: b.y + c, kind: "buildingawn", data: b }); // awning over-pass: occludes a player on the door-front, but not those a tile further out
      }
    }
    ents.push({ d: this._charDepth(world, player.gx, player.gy, 0.05), gx: player.gx, gy: player.gy, kind: "player" });
    if (env.remotePlayers) {
      for (const o of env.remotePlayers) ents.push({ d: this._charDepth(world, o.x, o.y, 0.04), gx: o.x, gy: o.y, kind: "remote", data: o });
    }
    if (env.mobs) {
      for (const m of env.mobs) ents.push({ d: m.x + m.y + 0.03, gx: m.x, gy: m.y, kind: "mob", data: m });
    }
    if (env.tombstones) {
      for (const tb of env.tombstones) ents.push({ d: tb.x + tb.y + 0.02, gx: tb.x, gy: tb.y, kind: "tomb", data: tb });
    }

    // map sharding: don't draw entities outside the current piece (no floating
    // houses/mobs/players over the void beyond the edge)
    const cl = env.clip;
    // clip entities to EXACTLY the ground-drawn range (no margin) — a structure one tile
    // past the drawn ground has nothing under it and would float over the void.
    const vis = cl ? ents.filter((e) => e.gx >= cl.x0 && e.gx <= cl.x1 && e.gy >= cl.y0 && e.gy <= cl.y1) : ents;
    vis.sort((a, b) => a.d - b.d);
    for (const e of vis) {
      if (e.kind === "house") { this._quadHouse(cam, z, { x: world.house.x, y: world.house.y, w: world.house.w, h: world.house.h, model: "elderhouse", door: world.houseDoor }); continue; }
      const wpt = gridToWorld(e.gx, e.gy);
      const s = cam.worldToScreen(wpt.x, wpt.y);
      let cx = s.x; const cy = s.y;
      if (e.kind === "prop") {
        if (e.data.shakeT > 0) cx += Math.sin(e.data.shakeT * 60) * 2 * z; // hit shake
        this._prop(cx, cy, z, e.data, e.gx, e.gy);
      }
      else if (e.kind === "crop") this._crop(cx, cy, z, e.data, e.gx, e.gy);
      else if (e.kind === "bed") { const bs = FURNITURE_SPRITES.bed; if (bs && bs.ready) { this._shadow(cx, cy, z, 9); drawFurniture(this.ctx, bs, cx, cy, z); } else this._bed(cx, cy, z); }
      else if (e.kind === "bin") this._bin(cx, cy, z);
      else if (e.kind === "trader") this._trader(cx, cy, z);
      else if (e.kind === "bank") this._bank(cx, cy, z);
      else if (e.kind === "player") { this._player(cx, cy, z, player); this._chatBubble(cx, cy, z, env, env.selfName); }
      else if (e.kind === "remote") { this._remote(cx, cy, z, e.data, env); this._chatBubble(cx, cy, z, env, e.data.name); }
      else if (e.kind === "mob") this._mob(cx, cy, z, e.data);
      else if (e.kind === "building") this._quadHouse(cam, z, e.data);
      else if (e.kind === "buildingawn") this._houseAwning(cam, z, e.data);
      else if (e.kind === "fountain") this._fountain(cx, cy, z);
      else if (e.kind === "tomb") this._tombstone(cx, cy, z, e.data);
      else if (e.kind === "spinner") this._spinner(cx, cy, z);
      else if (e.kind === "cavemouth") this._caveMouth(cx, cy, z);
      else if (e.kind === "volcanorift") this._volcanoRift(cx, cy, z);
      else if (e.kind === "caveexit") { if (world.isVolcano) this._volcanoRift(cx, cy, z); else this._caveExit(cx, cy, z); }
      else if (e.kind === "npc") this._npc(cx, cy, z, e.data, env);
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

    // ---- prop FX (falling trees / breaking rocks) ----
    if (env.propFx) {
      for (const fx of env.propFx) {
        const wpt = gridToWorld(fx.x, fx.y);
        const s = cam.worldToScreen(wpt.x, wpt.y);
        const prog = Math.max(0, Math.min(1, fx.t / fx.max));
        if (fx.kind === "fall") this._fallingTree(s.x, s.y, z, fx.variant, prog, fx.dir);
        else this._breakingRock(s.x, s.y, z, fx.variant, prog);
      }
    }

    // ---- floating "+1 item" texts (rising, fading) ----
    if (env.floaters && env.floaters.length) {
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.lineWidth = 2.4 * z;
      for (const f of env.floaters) {
        const s = cam.worldToScreen(f.wx, f.wy);
        const y = s.y - (14 + f.z) * z;
        ctx.globalAlpha = Math.max(0, Math.min(1, f.life / f.max));
        if (f.splat) { // RuneScape-style hit splat: irregular spiky blob behind a white number
          ctx.font = `bold ${Math.max(11, 12 * z)}px Cinzel, serif`; // combat damage — unchanged
          const rx = (9 + f.text.length * 3.5) * z, ry = 10 * z;
          this._hitsplat(s.x, y, rx, ry, f.color);
          ctx.fillStyle = "#fff"; ctx.fillText(f.text, s.x, y);
        } else {
          ctx.font = `bold ${Math.max(8, 8.5 * z)}px Cinzel, serif`; // resource-gain text — smaller
          ctx.strokeStyle = "#14100c"; ctx.strokeText(f.text, s.x, y);
          ctx.fillStyle = f.color; ctx.fillText(f.text, s.x, y);
        }
      }
      ctx.globalAlpha = 1; ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
    }

    // ---- fishing line + bobber (a cast: rod tip -> arcing line -> bobber in the water) ----
    if (env.fishing) {
      const wp = gridToWorld(env.fishing.tile.x, env.fishing.tile.y);
      const s = cam.worldToScreen(wp.x, wp.y);
      const bob = Math.sin((env.now || 0) * 6) * 2 * z;
      const by = s.y - 2 * z + bob;
      const pp = cam.worldToScreen(gridToWorld(player.gx, player.gy).x, gridToWorld(player.gx, player.gy).y);
      // use the EXACT rod-tip recorded while drawing the local player this frame (falls back to the old guess if the sprite didn't draw, e.g. off-screen)
      const tip = (this._rodTipFor === player && this._rodTip) ? this._rodTip : { x: pp.x + (player.facing === 2 ? 11 : player.facing === 1 ? -11 : 0) * z, y: pp.y - 22 * z };
      ctx.strokeStyle = "rgba(245,250,255,0.75)"; ctx.lineWidth = Math.max(1, 1.1 * z);
      ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.quadraticCurveTo((tip.x + s.x) / 2, Math.min(tip.y, by) - 7 * z, s.x, by); ctx.stroke();
      ctx.fillStyle = "#eee"; ctx.beginPath(); ctx.arc(s.x, by, 3 * z, 0, Math.PI); ctx.fill();
      ctx.fillStyle = "#c93b34"; ctx.beginPath(); ctx.arc(s.x, by, 3 * z, Math.PI, 0); ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.4)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(s.x, by, 3 * z, 0, Math.PI * 2); ctx.stroke();
      if (env.fishing.state === "bite") {
        ctx.fillStyle = "#ffd83a"; ctx.font = `bold ${11 * z}px Cinzel, serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText("!", s.x, by - 11 * z);
        ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
      }
    }

    // ---- day/night ambient overlay (skipped indoors — interiors have their own light) ----
    const amb = env.ambient;
    if (amb.a > 0.001 && !env.inside) {
      ctx.fillStyle = `rgba(${amb.r},${amb.g},${amb.b},${amb.a})`;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
    }
    // ---- the Mines: cold, dim gloom (NOT the cosy warm pool) — keeps the floor dark, corners darker, still navigable ----
    if (env.inCave) {
      const lg = ctx.createRadialGradient(cam.vw / 2, cam.vh * 0.46, cam.vh * 0.12, cam.vw / 2, cam.vh * 0.46, cam.vh * 0.78);
      lg.addColorStop(0, "rgba(6,8,14,0.12)"); lg.addColorStop(0.5, "rgba(5,6,11,0.28)"); lg.addColorStop(1, "rgba(2,3,6,0.6)");
      ctx.fillStyle = lg; ctx.fillRect(0, 0, cam.vw, cam.vh);
    }
    // ---- cosy interior lighting (houses): warm pool of light around the room, darker corners ----
    else if (env.inside) {
      const lg = ctx.createRadialGradient(cam.vw / 2, cam.vh * 0.46, cam.vh * 0.12, cam.vw / 2, cam.vh * 0.46, cam.vh * 0.7);
      lg.addColorStop(0, "rgba(255,210,140,0.16)"); lg.addColorStop(0.55, "rgba(40,28,16,0)"); lg.addColorStop(1, "rgba(10,6,2,0.5)");
      ctx.fillStyle = lg; ctx.fillRect(0, 0, cam.vw, cam.vh);
    }

    // ---- auto-mine progress bar over the resource being gathered ----
    if (env.gather) {
      const gw = gridToWorld(env.gather.x, env.gather.y), gs = cam.worldToScreen(gw.x, gw.y);
      const bw = 28 * z, bh = 5 * z, bx = gs.x - bw / 2, by = gs.y - 30 * z;
      ctx.fillStyle = "rgba(0,0,0,0.55)"; ctx.fillRect(bx - 1.5, by - 1.5, bw + 3, bh + 3);
      ctx.fillStyle = "#1c1c1c"; ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = "#7ad06a"; ctx.fillRect(bx, by, bw * env.gather.frac, bh);
    }

    // (the Mines are fully lit now — the torch-lit darkness overlay was removed per request)

    // ---- Blood Moon surge: full-scene crimson wash while the server event is live (env.bloodMoon 0..1,
    // set from the {kind:"bloodmoon",until} broadcast; drawn over interiors too — the deep maps are "inside") ----
    if (env.bloodMoon > 0) {
      const pulse = 0.15 + 0.045 * Math.sin((env.tNow || 0) / 550);
      ctx.fillStyle = `rgba(150,12,18,${(env.bloodMoon * pulse).toFixed(3)})`;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
    }

    // ---- damage flash ----
    if (env.hurt > 0) {
      ctx.fillStyle = `rgba(170,30,20,${Math.min(0.4, env.hurt * 0.9)})`;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
    }

    // ---- section edge arrows (only when the camera locks per-section) ----
    if (env.exits) this._sectionArrows(env, cam);
    if (env.questArrow) this._questArrow(cam, player, env); // onboarding guidance arrow toward the current objective
    if (env.editCursor) this._editCursor(env, cam); // admin map-editor target indicator
    // "loading" fade when entering a new section
    if (env.secFlash > 0) {
      ctx.fillStyle = `rgba(6,8,6,${Math.min(0.82, env.secFlash * 1.7)})`;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
    }
    if (env.mapLoading) { // map-switch veil: full cover + ornament until the new map's mobs/players have synced
      const t = (env.tNow || 0) / 1000, mx = cam.vw / 2, my = cam.vh / 2, S = cam.vh / 540;
      const rg = ctx.createRadialGradient(mx, my, 0, mx, my, Math.max(cam.vw, cam.vh) * 0.7);
      rg.addColorStop(0, "#0d100c"); rg.addColorStop(1, "#040604"); // fully opaque — completely hide the still-loading map
      ctx.fillStyle = rg; ctx.fillRect(0, 0, cam.vw, cam.vh);
      // slowly turning gilded diamond ornament with a breathing glow
      const pulse = 0.75 + 0.25 * Math.sin(t * 2.2), R = 17 * S;
      ctx.save();
      ctx.translate(mx, my - 44 * S); ctx.rotate(t * 0.7);
      ctx.strokeStyle = `rgba(201,161,58,${0.85 * pulse})`; ctx.lineWidth = Math.max(1, 1.6 * S);
      ctx.shadowColor = "rgba(201,161,58,0.55)"; ctx.shadowBlur = 14 * S * pulse;
      ctx.strokeRect(-R / 2, -R / 2, R, R);
      ctx.rotate(Math.PI / 4); ctx.strokeStyle = `rgba(236,216,143,${0.5 * pulse})`;
      ctx.strokeRect(-R / 2.9, -R / 2.9, R / 1.45, R / 1.45); // inner counter-diamond
      ctx.restore();
      // label: tracked serif caps + slow-cycling dots, flanked by thin gold rules
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = "#e6d9b8"; ctx.font = `600 ${Math.round(19 * S)}px Cinzel, serif`;
      const dots = ".".repeat(1 + (Math.floor((env.tNow || 0) / 350) % 3));
      try { ctx.letterSpacing = `${Math.round(5 * S)}px`; } catch { /* older canvas */ }
      ctx.fillText("LOADING" + dots, mx + 2 * S, my + 8 * S);
      try { ctx.letterSpacing = "0px"; } catch { /* older canvas */ }
      const rw = 92 * S, ry = my + 30 * S;
      const lg1 = ctx.createLinearGradient(mx - rw, ry, mx + rw, ry);
      lg1.addColorStop(0, "rgba(201,161,58,0)"); lg1.addColorStop(0.5, "rgba(201,161,58,0.55)"); lg1.addColorStop(1, "rgba(201,161,58,0)");
      ctx.fillStyle = lg1; ctx.fillRect(mx - rw, ry, rw * 2, Math.max(1, S));
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    }
  }

  // onboarding: a bobbing yellow arrow above the player's head, rotated to point toward the current
  // quest objective (a teacher NPC or the nearest resource). env.questArrow = the target grid cell.
  _questArrow(cam, player, env) {
    const t = env.questArrow, ctx = this.ctx, z = cam.zoom;
    const pw = gridToWorld(player.gx, player.gy), ps = cam.worldToScreen(pw.x, pw.y);
    const tw = gridToWorld(t.x, t.y), ts = cam.worldToScreen(tw.x, tw.y);
    const ang = Math.atan2(ts.y - ps.y, ts.x - ps.x);
    const R = (44 + Math.sin((env.tNow || 0) / 150) * 5) * z; // a ring around the player; the arrow rides its edge toward the target
    const cx = ps.x + Math.cos(ang) * R, cy = ps.y - 18 * z + Math.sin(ang) * R; // ring centred on the player's torso (~18z above the feet)
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
    const s = 13 * z;
    ctx.beginPath(); ctx.moveTo(s, 0); ctx.lineTo(-s * 0.55, s * 0.8); ctx.lineTo(-s * 0.15, 0); ctx.lineTo(-s * 0.55, -s * 0.8); ctx.closePath();
    ctx.fillStyle = "rgba(255,221,64,0.96)"; ctx.fill();
    ctx.strokeStyle = "rgba(40,30,8,0.9)"; ctx.lineWidth = Math.max(1.5, 2 * z); ctx.lineJoin = "round"; ctx.stroke();
    ctx.restore();
  }

  // admin map-editor: a pulsing target indicator under the cursor/finger — footprint-sized diamond(s),
  // green to place/paint, red to remove. Shows the admin exactly where a tap will land.
  _editCursor(env, cam) {
    const c = env.editCursor, ctx = this.ctx, z = cam.zoom, hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
    const remove = c.mode === "rmbuilding" || c.mode === "rmnpc" || c.mode === "erase";
    const pulse = 0.6 + 0.4 * Math.sin((env.now || 0) * 6);
    const fill = remove ? `rgba(230,60,50,${0.24 + pulse * 0.16})` : `rgba(80,220,90,${0.24 + pulse * 0.16})`;
    const bright = remove ? "rgba(255,120,110,1)" : "rgba(170,255,170,1)";
    for (let dy = 0; dy < c.foot; dy++) for (let dx = 0; dx < c.foot; dx++) {
      const w = gridToWorld(c.x + dx, c.y + dy), s = cam.worldToScreen(w.x, w.y);
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - hh); ctx.lineTo(s.x + hw, s.y); ctx.lineTo(s.x, s.y + hh); ctx.lineTo(s.x - hw, s.y); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.strokeStyle = "rgba(15,18,12,0.7)"; ctx.lineWidth = Math.max(3, 4 * z); ctx.stroke(); // dark outline for contrast on any terrain
      ctx.strokeStyle = bright; ctx.lineWidth = Math.max(1.5, 2 * z); ctx.stroke();              // bright edge on top
    }
  }

  // floor decals (pulsing chevrons painted on the ground) at the piece edges that lead
  // to a connecting map piece, pointing the way out.
  _mapArrows(env, cam) {
    const ctx = this.ctx, z = cam.zoom;
    const DIR = { e: [1, 0.5], w: [-1, -0.5], s: [-1, 0.5], n: [1, -0.5] }; // grid dir -> iso ground vector
    ctx.save();
    for (const ex of env.mapExits) {
      const wpt = gridToWorld(ex.gx, ex.gy);
      const s = cam.worldToScreen(wpt.x, wpt.y);
      let [vx, vy] = DIR[ex.dir]; const L = Math.hypot(vx, vy); vx /= L; vy /= L;
      const px = -vy, py = vx;          // perpendicular in the ground plane
      const U = 10 * z, D = 8 * z;      // ONE dark chevron painted ON the transition tile, pointing the way out (Pokémon-style edge marker)
      ctx.beginPath();
      ctx.moveTo(s.x + vx * D, s.y + vy * D);                                 // tip toward the edge
      ctx.lineTo(s.x - vx * D * 0.2 + px * U, s.y - vy * D * 0.2 + py * U);    // right barb
      ctx.lineTo(s.x - vx * D * 0.65, s.y - vy * D * 0.65);                    // inner notch
      ctx.lineTo(s.x - vx * D * 0.2 - px * U, s.y - vy * D * 0.2 - py * U);    // left barb
      ctx.closePath();
      ctx.fillStyle = "rgba(26,30,22,0.5)"; ctx.fill();
    }
    ctx.restore();
  }

  // pulsing chevrons at the screen corners pointing toward each available neighbour
  // section (grid neighbours map to the diagonal screen directions in iso).
  _sectionArrows(env, cam) {
    const ctx = this.ctx, w = cam.vw, h = cam.vh, m = 34;
    const pulse = 0.55 + 0.45 * Math.sin((env.now || 0) * 4);
    // dir: [x, y, angle] — angle points the chevron outward toward that screen corner
    const arrows = [
      ["px", w - m, h - m, Math.PI * 0.25],   // +x  -> SE (down-right)
      ["py", m, h - m, Math.PI * 0.75],        // +y  -> SW (down-left)
      ["nx", m, m, Math.PI * 1.25],            // -x  -> NW (up-left)
      ["ny", w - m, m, Math.PI * 1.75],        // -y  -> NE (up-right)
    ];
    for (const [key, x, y, ang] of arrows) {
      if (!env.exits[key]) continue;
      ctx.save();
      ctx.translate(x, y); ctx.rotate(ang);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = "#ffe14a";
      ctx.strokeStyle = "rgba(20,16,8,0.7)"; ctx.lineWidth = 3;
      for (let i = 0; i < 2; i++) { // double chevron ">>"
        const o = i * 11;
        ctx.beginPath();
        ctx.moveTo(o - 6, -10); ctx.lineTo(o + 6, 0); ctx.lineTo(o - 6, 10);
        ctx.stroke(); ctx.fill();
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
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
    const r = rx * z;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, "rgba(0,0,0,0.30)");
    g.addColorStop(0.7, "rgba(0,0,0,0.16)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(1, 0.5);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // ---- interior wall-face helpers ----
  // Interiors hang art on the room-facing FACE of the tall far walls: the y=0 row faces the room
  // with its "left" side, the x=0 column with its "right" side (the projection puts +gy down-left,
  // +gx down-right). Returns a param mapper (u∈[0,1] across the face, H in z-units up) → screen pt,
  // so paintings/windows draw skewed onto the wall plane instead of floating over the top. The face
  // plane sits INWALL_D into the tile (the room side of the thin wall slab).
  _wallFace(cx, cy, z, side) {
    const hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z, D = INWALL_D;
    return side === "right"
      ? (u, H) => [cx + (D - u) * hw, cy + (u - 1 + D) * hh - H * z]
      : (u, H) => [cx + (u - D) * hw, cy + (u - 1 + D) * hh - H * z];
  }
  _faceQuad(pt, u0, H0, u1, H1, fill) {
    const ctx = this.ctx;
    const a = pt(u0, H0), b = pt(u1, H0), c = pt(u1, H1), d = pt(u0, H1);
    ctx.fillStyle = fill;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]);
    ctx.closePath(); ctx.fill();
  }
  // affine-map a square image onto a parallelogram given by corners tl,tr,br,bl (clockwise);
  // image (0,0)->tl, (w,0)->tr, (0,h)->bl. Used to texture the faces of the helmet cube.
  _texQuad(img, tl, tr, br, bl) {
    const ctx = this.ctx, iw = img.width, ih = img.height;
    ctx.save();
    ctx.beginPath(); ctx.moveTo(tl[0], tl[1]); ctx.lineTo(tr[0], tr[1]); ctx.lineTo(br[0], br[1]); ctx.lineTo(bl[0], bl[1]); ctx.closePath(); ctx.clip();
    ctx.transform((tr[0] - tl[0]) / iw, (tr[1] - tl[1]) / iw, (bl[0] - tl[0]) / ih, (bl[1] - tl[1]) / ih, tl[0], tl[1]);
    ctx.drawImage(img, 0, 0, iw, ih);
    ctx.restore();
  }
  // helmet drawn as a REAL cube with AI face textures — a genuine cube, identical from every
  // facing (no morphing). facing 0/2 turn the visored FRONT toward the camera; 1/3 show the BACK.
  _helmetCube(cx, by, z, facing, tier) {
    const ctx = this.ctx, s = 0.36, H = 10.4, T = HELM_TEX[tier] || HELM_TEX[3];
    const hw = (TILE_W / 2) * z * s, hh = (TILE_H / 2) * z * s, h = H * z, cy = by - 15 * z;
    const Tt = [cx, cy - hh - h], Rt = [cx + hw, cy - h], Bt = [cx, cy + hh - h], Lt = [cx - hw, cy - h];
    const B_ = [cx, cy + hh], R_ = [cx + hw, cy], L_ = [cx - hw, cy];
    const frontOnRight = facing === 2 || facing === 1;
    const faceCam = (facing === 0 || facing === 2) ? T.front : T.back;
    this._texQuad(T.top, Lt, Tt, Rt, Bt);                              // top face (diamond)
    if (frontOnRight) { this._texQuad(T.side, Lt, Bt, B_, L_); this._texQuad(faceCam, Bt, Rt, R_, B_); }
    else              { this._texQuad(faceCam, Lt, Bt, B_, L_); this._texQuad(T.side, Bt, Rt, R_, B_); }
    ctx.strokeStyle = "rgba(18,20,26,0.45)"; ctx.lineWidth = Math.max(1, z * 0.4);            // crisp edges
    ctx.beginPath(); ctx.moveTo(Lt[0], Lt[1]); ctx.lineTo(Tt[0], Tt[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(Bt[0], Bt[1]); ctx.lineTo(B_[0], B_[1]); ctx.stroke();
  }
  // texture a small box's 3 visible iso faces with one tile (for armoured arm pieces),
  // so sleeves/pauldrons/gauntlets get the same brushed-steel + gold-trim look as the plates.
  _texBox(cx, cy, z, s, H, tile) {
    const hw = (TILE_W / 2) * z * s, hh = (TILE_H / 2) * z * s, h = H * z;
    const Tt = [cx, cy - hh - h], Rt = [cx + hw, cy - h], Bt = [cx, cy + hh - h], Lt = [cx - hw, cy - h];
    const B_ = [cx, cy + hh], R_ = [cx + hw, cy], L_ = [cx - hw, cy];
    this._texQuad(tile, Lt, Tt, Rt, Bt); this._texQuad(tile, Lt, Bt, B_, L_); this._texQuad(tile, Bt, Rt, R_, B_);
    const ctx = this.ctx; ctx.strokeStyle = "rgba(18,20,26,0.35)"; ctx.lineWidth = Math.max(1, z * 0.3);
    ctx.beginPath(); ctx.moveTo(Lt[0], Lt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.stroke();
  }
  // legs (tassets/greaves) as a textured cube, sat below the torso
  _legsCube(cx, by, z, facing, tier) {
    const ctx = this.ctx, s = 0.36, H = 7, T = LEGS_TEX[tier] || LEGS_TEX[3];
    const hw = (TILE_W / 2) * z * s, hh = (TILE_H / 2) * z * s, h = H * z, cy = by + 1.5 * z;
    const Tt = [cx, cy - hh - h], Rt = [cx + hw, cy - h], Bt = [cx, cy + hh - h], Lt = [cx - hw, cy - h];
    const B_ = [cx, cy + hh], R_ = [cx + hw, cy], L_ = [cx - hw, cy];
    const frontOnRight = facing === 2 || facing === 1;
    const faceCam = (facing === 0 || facing === 2) ? T.front : T.back;
    this._texQuad(T.top, Lt, Tt, Rt, Bt);
    if (frontOnRight) { this._texQuad(T.side, Lt, Bt, B_, L_); this._texQuad(faceCam, Bt, Rt, R_, B_); }
    else              { this._texQuad(faceCam, Lt, Bt, B_, L_); this._texQuad(T.side, Bt, Rt, R_, B_); }
    ctx.strokeStyle = "rgba(18,20,26,0.4)"; ctx.lineWidth = Math.max(1, z * 0.4);
    ctx.beginPath(); ctx.moveTo(Lt[0], Lt[1]); ctx.lineTo(Tt[0], Tt[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(Bt[0], Bt[1]); ctx.lineTo(B_[0], B_[1]); ctx.stroke();
  }
  // torso chestplate as a textured cube (same idea as the helmet); tier-coloured tiles.
  _bodyCube(cx, by, z, facing, tier) {
    const ctx = this.ctx, s = 0.46, H = 9.5, T = BODY_TEX[tier] || BODY_TEX[3];
    const hw = (TILE_W / 2) * z * s, hh = (TILE_H / 2) * z * s, h = H * z, cy = by - 3.5 * z;
    const Tt = [cx, cy - hh - h], Rt = [cx + hw, cy - h], Bt = [cx, cy + hh - h], Lt = [cx - hw, cy - h];
    const B_ = [cx, cy + hh], R_ = [cx + hw, cy], L_ = [cx - hw, cy];
    const frontOnRight = facing === 2 || facing === 1;
    const faceCam = (facing === 0 || facing === 2) ? T.front : T.back;
    this._texQuad(T.top, Lt, Tt, Rt, Bt);
    if (frontOnRight) { this._texQuad(T.side, Lt, Bt, B_, L_); this._texQuad(faceCam, Bt, Rt, R_, B_); }
    else              { this._texQuad(faceCam, Lt, Bt, B_, L_); this._texQuad(T.side, Bt, Rt, R_, B_); }
    ctx.strokeStyle = "rgba(18,20,26,0.4)"; ctx.lineWidth = Math.max(1, z * 0.4);
    ctx.beginPath(); ctx.moveTo(Lt[0], Lt[1]); ctx.lineTo(Tt[0], Tt[1]); ctx.lineTo(Rt[0], Rt[1]); ctx.lineTo(Bt[0], Bt[1]); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(Bt[0], Bt[1]); ctx.lineTo(B_[0], B_[1]); ctx.stroke();
  }
  // map a texture onto a wall-face parallelogram (u0..u1 across, 0..H tall)
  _texFace(pt, u0, u1, H, img) {
    const ctx = this.ctx, a = pt(u0, 0), b = pt(u1, 0), c = pt(u1, H), d = pt(u0, H), iw = img.width, ih = img.height;
    ctx.save();
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath(); ctx.clip();
    ctx.transform((c[0] - d[0]) / iw, (c[1] - d[1]) / iw, (a[0] - d[0]) / ih, (a[1] - d[1]) / ih, d[0], d[1]);
    ctx.drawImage(img, 0, 0, iw, ih);
    ctx.restore();
  }
  // tall far-wall slab (light plaster, clearly lighter than the wood floor, dark cap) — the
  // backdrop that windows/paintings/sconces mount onto. A thin slab hugging the tile's outer edge
  // (not a full-tile block, whose top face read as a thick ledge). The room-facing face is
  // repainted in warm plaster (face() cools side faces toward sky-blue — right for outdoor voxels,
  // wrong for a lamplit room) with a wood baseboard where it meets the floor.
  _tallWall(cx, cy, z, side, trim = false) {
    const hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z, o = (1 - INWALL_D) / 2;
    // trim: at the far corner tile the second (column) slab is SHORTENED to butt against the row
    // slab instead of overlapping it — the overlap drew the column's cool-tinted side over the
    // row's warm plaster face, which read as a broken joint
    const len = trim ? 1 - INWALL_D : 1, lc = trim ? INWALL_D / 2 : 0;
    let sx, sy, w, d;
    if (side === "right") { // x=0 column, runs along +gy
      w = INWALL_D; d = len;
      sx = cx + (-o - lc) * hw; sy = cy + (-o + lc) * hh;
    } else {                // y=0 row, runs along +gx
      w = len; d = INWALL_D;
      sx = cx + (o + lc) * hw; sy = cy + (-o + lc) * hh;
    }
    this.boxR(sx, sy, z, w, d, INWALL_H, INWALL_COL, true);
    this.boxR(sx, sy - INWALL_H * z, z, w, d, 0.8, INWALL_CAP, true);
    const pt = this._wallFace(cx, cy, z, side);
    const u0 = trim ? INWALL_D : 0; // trimmed slab's face starts where the row slab ends
    if (wallTexReady && this.env && this.env.inside) {
      this._texFace(pt, u0, 1, INWALL_H, WALL_TEX);
    } else {
      const top = pt(u0, INWALL_H), bot = pt(1, 0);
      const g = this.ctx.createLinearGradient(0, top[1], 0, bot[1]);
      g.addColorStop(0, "#e6d7b2"); g.addColorStop(1, "#b7a37c");
      this._faceQuad(pt, u0, 0, 1, INWALL_H, g);
    }
    this._faceQuad(pt, u0, 0, 1, 2.2, "#7c5a38"); // baseboard
  }

  // Depth for a character at (gx,gy): normally gx+gy+tie, but INSIDE a building footprint (the
  // door tile is the only walkable one) clamp below the building's anchor so the front wall hides
  // them as they step in — otherwise the last half-step onto the door paints them over the roof.
  _charDepth(world, gx, gy, tie) {
    const within = (bx, by, w, h) => gx > bx - 0.5 && gx < bx + w - 0.5 && gy > by - 0.5 && gy < by + h - 0.5;
    if (world.houses) for (const b of world.houses) if (within(b.x, b.y, b.foot, b.foot)) return b.x + b.y + b.foot - 1 - 0.1;
    if (world.house) { const ho = world.house, w = ho.w || 3, h = ho.h || 3; if (within(ho.x, ho.y, w, h)) return ho.x + ho.y + h - 1 - 0.1; }
    return gx + gy + tie;
  }

  _prop(cx, cy, z, p, gx, gy) {
    const fspr = FURNITURE_SPRITES[p.type];
    if (fspr && fspr.ready) { this._shadow(cx, cy, z, 8); drawFurniture(this.ctx, fspr, cx, cy, z); return; }
    if (p.type === "campfire") {
      const ctx = this.ctx;
      this._shadow(cx, cy, z, 9);
      // crossed logs
      this.box(cx - 3 * z, cy + 1 * z, z, 3, "#6b4a2a", 0.46, true);
      this.box(cx + 3 * z, cy + 1 * z, z, 3, "#5a3e22", 0.46, true);
      this.box(cx, cy, z, 2, "#2a2422", 0.42, true); // embers
      // flickering flame
      const fl = 1 + Math.sin((this._now || 0) * 9 + gx) * 0.14;
      const flame = (h, w, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(cx, cy - h * z * fl); ctx.lineTo(cx - w * z, cy - 2 * z); ctx.lineTo(cx + w * z, cy - 2 * z); ctx.closePath(); ctx.fill(); };
      flame(16, 5.5, "#e0531f");
      flame(11, 3.4, "#f0a02a");
      flame(6.5, 1.8, "#f6d84a");
      return;
    }
    if (p.type === "wall") {
      if (p.inner) { // far walls: full-height backdrop (the (0,0) corner shows both faces)
        this._tallWall(cx, cy, z, gy === 0 ? "left" : "right");
        if (gx === 0 && gy === 0) this._tallWall(cx, cy, z, "right", true); // mitered corner joint
        return;
      }
      // near (front) walls: DRAWN AS NOTHING — a dollhouse cutaway. The prop stays for collision,
      // but rendering the low border slabs occluded characters near the room's south/east edges
      // and read as odd beige ledges. Only the two far walls carry visible geometry (and the art).
      return;
    }
    if (p.type === "window") {
      const ctx = this.ctx;
      this._tallWall(cx, cy, z, gy === 0 ? "left" : "right");
      const pt = this._wallFace(cx, cy, z, gy === 0 ? "left" : "right");
      this._faceQuad(pt, 0.26, 9.2, 0.74, 19.0, "#5a4632");   // frame
      this._faceQuad(pt, 0.30, 10, 0.70, 18.2, "#8fc0da");    // glass
      this._faceQuad(pt, 0.30, 14.5, 0.70, 18.2, "#c8e6f2");  // sky-lit upper pane
      this._faceQuad(pt, 0.48, 10, 0.52, 18.2, "#5a4632");    // vertical mullion
      this._faceQuad(pt, 0.30, 13.8, 0.70, 14.6, "#5a4632");  // horizontal mullion
      this._faceQuad(pt, 0.22, 8.4, 0.78, 9.4, "#8a6038");    // sill
      const s = pt(0.5, 14); // soft daylight spilling in
      const gl = ctx.createRadialGradient(s[0], s[1], 0, s[0], s[1], 14 * z);
      gl.addColorStop(0, "rgba(215,240,255,0.22)"); gl.addColorStop(1, "rgba(215,240,255,0)");
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(s[0], s[1], 14 * z, 0, 7); ctx.fill();
      return;
    }
    if (p.type === "painting") {
      const ctx = this.ctx;
      this._tallWall(cx, cy, z, gy === 0 ? "left" : "right");
      const pt = this._wallFace(cx, cy, z, gy === 0 ? "left" : "right");
      this._faceQuad(pt, 0.24, 9.4, 0.76, 20.0, "#3c2812");   // outer frame (dark, reads against the plaster)
      this._faceQuad(pt, 0.28, 10.2, 0.72, 19.2, "#8a6038");  // inner frame
      this._faceQuad(pt, 0.32, 11, 0.68, 18.4, "#8fc2e6");    // sky
      this._faceQuad(pt, 0.32, 11, 0.68, 14.2, "#5a8a4a");    // meadow
      this._faceQuad(pt, 0.36, 12.6, 0.55, 15.4, "#79aa60");  // hill
      const s = pt(0.60, 16.6);
      ctx.fillStyle = "#f0d84a"; ctx.beginPath(); ctx.arc(s[0], s[1], 1.6 * z, 0, 7); ctx.fill(); // sun
      return;
    }
    if (p.type === "lamp") {
      const ctx = this.ctx;
      const fl = 0.6 + 0.4 * Math.sin((this._now || 0) * 5);
      if (gy === 0 || gx === 0) { // on a far wall -> mounted sconce
        this._tallWall(cx, cy, z, gy === 0 ? "left" : "right");
        const pt = this._wallFace(cx, cy, z, gy === 0 ? "left" : "right");
        this._faceQuad(pt, 0.44, 12, 0.56, 13.2, "#5a4632");  // bracket plate
        this._faceQuad(pt, 0.475, 13.2, 0.525, 15, "#5a4632"); // stem
        const s = pt(0.5, 16);
        const gl = ctx.createRadialGradient(s[0], s[1], 0, s[0], s[1], 12 * z);
        gl.addColorStop(0, `rgba(255,214,140,${0.5 * fl})`); gl.addColorStop(1, "rgba(255,214,140,0)");
        ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(s[0], s[1], 12 * z, 0, 7); ctx.fill(); // warm glow
        ctx.fillStyle = "#ffe7a8"; ctx.beginPath(); ctx.arc(s[0], s[1], 2.2 * z, 0, 7); ctx.fill(); // flame
        return;
      }
      // freestanding lamp post (church nave sconces, altar candles)
      this._shadow(cx, cy, z, 5);
      this.box(cx, cy, z, 12, "#5a4632", 0.16, true);          // post
      this.box(cx, cy - 12 * z, z, 3, "#8a6038", 0.3, true);   // lantern housing
      const ly = cy - 14 * z;
      const gl = ctx.createRadialGradient(cx, ly, 0, cx, ly, 12 * z);
      gl.addColorStop(0, `rgba(255,214,140,${0.5 * fl})`); gl.addColorStop(1, "rgba(255,214,140,0)");
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(cx, ly, 12 * z, 0, 7); ctx.fill(); // warm glow
      ctx.fillStyle = "#ffe7a8"; ctx.beginPath(); ctx.arc(cx, ly, 2.2 * z, 0, 7); ctx.fill(); // flame
      return;
    }
    if (p.type === "table") {
      this._shadow(cx, cy, z, 9);
      const hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
      // four corner legs (back first — painter's order), then the overhanging top; visible legs
      // under the overhang are what make it read "table", not "floating slab"
      for (const [dx, dy] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]])
        this.box(cx + (dx - dy) * hw, cy + (dx + dy) * hh, z, 6, "#6e4a26", 0.11, true);
      this.boxR(cx, cy - 6 * z, z, 0.78, 0.78, 1.6, "#a8763f", true);
      return;
    }
    if (p.type === "rug") {
      if (p.big) { // one large oval rug spanning ~2 tiles (replaces the old pair of offset diamond tiles that read as a glitch)
        const ctx = this.ctx, hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
        // anchored on the UP-LEFT tile of the pair and extended down-right, so the painter's
        // depth-sort draws players standing on either tile after (on top of) the rug
        const mx = cx + hw / 2, my = cy + hh / 2;
        const oval = (r, fill) => {
          ctx.save(); ctx.translate(mx, my); ctx.scale(1, TILE_H / TILE_W);
          ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        };
        oval(1.5 * hw * 0.62, p.edge2 || "#7a2c24");   // border ring
        oval(1.5 * hw * 0.54, p.color || "#a8443a");   // body
        oval(1.5 * hw * 0.30, p.color2 || "#c9705f");  // centre medallion
        return;
      }
      // single tile / runner segment: bordered inset mat (border as a fill, not a stroke, so a
      // runner line of these reads as deliberate mats rather than misaligned floor decals)
      this.flat(cx, cy, z, p.edge || "rgba(120,40,30,0.9)", null, 0.84);
      this.flat(cx, cy, z, p.color || "#b5564a", null, 0.66);
      return;
    }
    if (p.type === "mat") {
      this.flat(cx, cy, z, "#7a5230", "rgba(50,34,18,0.6)", 0.7);
      return;
    }
    if (p.type === "counter") {
      this._shadow(cx, cy, z, 9);
      this.box(cx, cy, z, 9, "#6e4a28", 0.82, true);            // body
      this.box(cx, cy - 9 * z, z, 2, "#a8763f", 0.9, true);     // polished top
      return;
    }
    if (p.type === "vault") { // steel safe: plinth + body + cap, with the DOOR AND DIAL mounted on the
      // front-left FACE (the old dial was screen-space flat and landed on the top face like a washing machine)
      const ctx = this.ctx, S = 0.78, hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
      this._shadow(cx, cy, z, 9);
      this.boxR(cx, cy, z, 0.84, 0.84, 2, "#33383e", true);      // plinth
      this.box(cx, cy - 2 * z, z, 13, "#5a626c", S, true);       // steel body
      this.boxR(cx, cy - 15 * z, z, 0.82, 0.82, 1.6, "#464c55", true); // cap
      const pt = (u, H) => [cx - S * hw + u * S * hw, cy + u * S * hh - (H + 2) * z]; // front-left face param (u 0..1 across, H up from the plinth)
      this._faceQuad(pt, 0.08, 1.2, 0.92, 11.8, "#4a5058");      // recessed door panel
      this._faceQuad(pt, 0.12, 1.6, 0.88, 11.4, "#565e68");      // door face
      const oct = (u0, H0, ru, rH, fill) => {                    // low-poly octagon ON the face (the dial)
        ctx.fillStyle = fill; ctx.beginPath();
        for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4 + Math.PI / 8, q = pt(u0 + ru * Math.cos(a), H0 + rH * Math.sin(a)); if (k) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }
        ctx.closePath(); ctx.fill();
      };
      oct(0.42, 7.2, 0.2, 2.9, "#cfd4d8");                       // dial ring
      oct(0.42, 7.2, 0.12, 1.75, "#2e3338");                     // dial centre
      this._faceQuad(pt, 0.40, 8.5, 0.44, 9.9, "#e6c64e");       // gold dial notch
      this._faceQuad(pt, 0.72, 5.4, 0.8, 9.2, "#c9a13a");        // gold handle bar
      this._faceQuad(pt, 0.86, 2.6, 0.9, 4.2, "#31363c");        // hinges on the door edge
      this._faceQuad(pt, 0.86, 9.4, 0.9, 11, "#31363c");
      return;
    }
    if (p.type === "shelf") {
      this._shadow(cx, cy, z, 8);
      this.box(cx, cy, z, 22, "#5a3e22", 0.85, true);           // tall cabinet carcass
      // wares live ON the room-facing face, skewed with it — not as flat screen-space squares
      // straddling the corner (those read as a floating UI grid, not stocked shelves)
      const s = 0.85, shw = (TILE_W / 2) * z * s, shh = (TILE_H / 2) * z * s;
      const pt = (u, H) => [cx - shw + u * shw, cy + u * shh - H * z];
      this._faceQuad(pt, 0.07, 2.5, 0.93, 20.5, "#3c2812");     // recessed interior
      const cols = ["#d23b32", "#3a9ad8", "#e8c33a", "#5fb84a", "#c98ce0"];
      for (let r = 0; r < 3; r++) {
        const b = 3.4 + r * 5.8;
        this._faceQuad(pt, 0.07, b, 0.93, b + 0.8, "#8a5e34"); // shelf board
        for (let c = 0; c < 3; c++) this._faceQuad(pt, 0.16 + c * 0.26, b + 0.8, 0.34 + c * 0.26, b + 4.2, cols[(r * 3 + c) % cols.length]); // goods on the board
      }
      return;
    }
    if (p.type === "rack") {
      this._shadow(cx, cy, z, 6);
      this.box(cx, cy, z, 20, "#5a3a1c", 0.4, true);            // post
      const ctx = this.ctx; ctx.strokeStyle = "#c8ccd0"; ctx.lineWidth = Math.max(1, 1.4 * z);
      for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(cx + i * 3 * z, cy - 2 * z); ctx.lineTo(cx + i * 3 * z + 2 * z, cy - 16 * z); ctx.stroke(); } // blades
      ctx.fillStyle = "#8a5e34"; ctx.fillRect(cx - 5 * z, cy - 17 * z, 10 * z, 2 * z); // top bar
      return;
    }
    if (p.type === "anvil") {
      this._shadow(cx, cy, z, 7);
      this.box(cx, cy, z, 5, "#2a2622", 0.4, true);            // base
      this.box(cx, cy - 5 * z, z, 3, "#46423e", 0.66, true);   // body
      this.box(cx - 3 * z, cy - 8 * z, z, 2, "#54504a", 0.4, true); // horn
      return;
    }
    if (p.type === "forge") {
      this._shadow(cx, cy, z, 8);
      this.box(cx, cy, z, 11, "#777067", 0.85, true);          // stone hearth
      const ctx = this.ctx, fl = 0.6 + 0.4 * Math.sin((this._now || 0) * 8);
      ctx.fillStyle = fl > 0.7 ? "#ffd24a" : "#ff7a2a"; ctx.fillRect(cx - 4 * z, cy - 13 * z, 8 * z, 3 * z); // fire
      this.box(cx + 3 * z, cy - 11 * z, z, 6, "#555049", 0.3, true); // small chimney
      return;
    }
    if (p.type === "stove") { // stone cooking RANGE: brick body, arched fire mouth with flames, hot cooktop + pot, brick chimney
      const ctx = this.ctx, hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
      this._shadow(cx, cy, z, 9);
      this.box(cx, cy, z, 13, "#9c6b4a", 0.95, true);                       // warm brick oven body (reads as an appliance, not a shadow)
      ctx.strokeStyle = "rgba(60,36,22,0.4)"; ctx.lineWidth = Math.max(1, z * 0.6); // brick courses on the two visible faces
      for (let k = 1; k <= 3; k++) { const yy = cy - k * 3 * z; ctx.beginPath(); ctx.moveTo(cx - hw * 0.86, yy + hh * 0.86); ctx.lineTo(cx, yy); ctx.lineTo(cx + hw * 0.86, yy + hh * 0.86); ctx.stroke(); }
      this.box(cx, cy - 13 * z, z, 1.4, "#b7845e", 1.1, true);              // hot stone cooktop slab
      this.box(cx - 1.6 * z, cy - 14.4 * z, z, 3.2, "#2a2a2e", 0.5, true);  // iron pot on top
      this.box(cx - 1.6 * z, cy - 17.6 * z, z, 0.6, "#454549", 0.7, true);  // pot rim
      ctx.fillStyle = "rgba(220,235,255,0.16)"; ctx.beginPath(); ctx.ellipse(cx - 1.6 * z, cy - 18.2 * z, 3 * z, 1.2 * z, 0, 0, 7); ctx.fill(); // steam
      // arched fire mouth low on the front — the fire is CLIPPED inside it so flames never poke out
      const fl = 0.6 + 0.4 * Math.sin((this._now || 0) * 7 + gx);
      const mx = cx, my = cy - 4 * z, mw = 3.3 * z, mh = 5 * z;
      const glow = ctx.createRadialGradient(mx, my, 0, mx, my, 11 * z);          // soft warm room glow
      glow.addColorStop(0, `rgba(255,140,40,${0.5 * fl})`); glow.addColorStop(1, "rgba(255,140,40,0)");
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(mx, my, 11 * z, 0, 7); ctx.fill();
      ctx.beginPath();                                                            // mouth outline (rounded top, flat bottom)
      ctx.moveTo(mx - mw, my + mh * 0.55); ctx.lineTo(mx - mw, my);
      ctx.arc(mx, my, mw, Math.PI, 0); ctx.lineTo(mx + mw, my + mh * 0.55); ctx.closePath();
      ctx.fillStyle = "#160f0a"; ctx.fill();
      ctx.save(); ctx.clip();                                                     // everything below stays inside the mouth
      const grad = ctx.createLinearGradient(0, my + mh * 0.55, 0, my - mh * 0.6);
      grad.addColorStop(0, "rgba(224,83,31,0.95)"); grad.addColorStop(1, "rgba(246,216,74,0.15)");
      ctx.fillStyle = grad; ctx.fillRect(mx - mw, my - mh, mw * 2, mh * 1.7);     // fire bed
      const tongue = (ox, h, w, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(mx + ox, my + mh * 0.4); ctx.quadraticCurveTo(mx + ox - w, my, mx + ox, my - h * fl); ctx.quadraticCurveTo(mx + ox + w, my, mx + ox, my + mh * 0.4); ctx.fill(); };
      tongue(0, 4.4 * z, 1.7 * z, "#f0a02a"); tongue(-1.4 * z, 3 * z, 1.1 * z, "#f6d84a"); tongue(1.4 * z, 2.7 * z, 1 * z, "#f6d84a"); // rounded flame tongues
      ctx.fillStyle = "#3a2410"; ctx.fillRect(mx - mw, my + mh * 0.36, mw * 2, 1.3 * z); // charred log at the base
      ctx.restore();
      this.box(cx + 3 * z, cy - 15 * z, z, 9, "#7c5238", 0.7, true);        // brick chimney rising at the back
      this.box(cx + 3 * z, cy - 24 * z, z, 1, "#5a3a24", 0.85, true);       // chimney cap
      return;
    }
    if (p.type === "pyramid") { // stepped sandstone pyramid — a deep-Dunes landmark
      this._shadow(cx, cy, z, 26);
      const tiers = [[1.7, 7], [1.34, 7], [1.0, 7], [0.66, 7], [0.32, 7]];
      const sand = ["#d6b06e", "#cda561", "#c39a55", "#b98e4a", "#b08442"];
      let base = 0;
      for (let i = 0; i < tiers.length; i++) { this.box(cx, cy - base * z, z, tiers[i][1], sand[i], tiers[i][0], true); base += tiers[i][1] - 1; }
      const ctx = this.ctx; ctx.fillStyle = "#241a10"; ctx.fillRect(cx - 2 * z, cy - 6 * z, 4 * z, 6 * z); // dark doorway at the base
      return;
    }
    if (p.type === "crate") {
      // near-cube proportions (a 0.66-tile-wide, 8z-tall box read as a flat slab)
      this._shadow(cx, cy, z, 6);
      this.box(cx, cy, z, 9, "#9c7142", 0.42, true);
      // lid: inset diamond outline on the top face (iso-correct, not a screen-space square)
      const ctx = this.ctx, lrx = 0.3 * (TILE_W / 2) * z, lry = 0.3 * (TILE_H / 2) * z, ty = cy - 9 * z;
      ctx.strokeStyle = "rgba(70,48,26,0.7)"; ctx.lineWidth = Math.max(1, z);
      ctx.beginPath(); ctx.moveTo(cx, ty - lry); ctx.lineTo(cx + lrx, ty); ctx.lineTo(cx, ty + lry); ctx.lineTo(cx - lrx, ty); ctx.closePath(); ctx.stroke();
      return;
    }
    if (p.type === "barrel") {
      // barrel proportions: taller than wide, bulging middle, hoops at the seams
      // (a 0.6-tile-wide, 9z-tall box read as a slab with an "8" floating on top)
      this._shadow(cx, cy, z, 6);
      this.box(cx, cy, z, 2.5, "#6e4a26", 0.30, true);            // base
      this.box(cx, cy - 2.5 * z, z, 6, "#8a5e34", 0.36, true);    // bulging middle
      this.box(cx, cy - 8.5 * z, z, 2.5, "#6e4a26", 0.30, true);  // top rim
      const ctx = this.ctx, brx = 0.34 * (TILE_W / 2) * z, bry = 0.34 * (TILE_H / 2) * z;
      ctx.strokeStyle = "#3f2c16"; ctx.lineWidth = Math.max(1, 1.2 * z);
      for (const yy of [-2.5, -8.5]) { ctx.beginPath(); ctx.ellipse(cx, cy + yy * z, brx, bry, 0, 0, 7); ctx.stroke(); } // iron hoops around the seams
      return;
    }
    if (p.type === "chair") { // wooden side chair / pew: four turned legs, plank seat, slatted back with a top rail
      const hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
      this._shadow(cx, cy, z, 5);
      for (const [dx, dy] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) // legs, back pair first
        this.box(cx + (dx - dy) * hw, cy + (dx + dy) * hh, z, 4, "#5a3a1e", 0.08, true);
      this.boxR(cx, cy - 4 * z, z, 0.6, 0.6, 1.5, p.color || "#8a5e34", true);              // plank seat (slight overhang past the legs)
      // slatted backrest along the rear (up-right) edge, with a thicker top rail
      this.boxR(cx + 0.22 * hw, cy - 0.22 * hh - 5.5 * z, z, 0.56, 0.13, 5.5, "#6e4a26", true);
      this.boxR(cx + 0.22 * hw, cy - 0.22 * hh - 11 * z, z, 0.62, 0.16, 1.6, "#8a5e34", true); // top rail
      return;
    }
    if (p.type === "armchair") { // upholstered wingback: plush seat cushion, padded arms + high rolled back over wooden feet
      const hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
      const fab = p.color || "#7a3b4a", fabHi = hexShade(fab, 1.25), wood = "#4e3018";
      // armless single settee matching the sofa: slim plinth, low seat, full-width cushion,
      // TALL THIN back — drawn half a tile toward its rear so it hugs the wall behind it
      const ax = cx + 0.5 * hw, ay = cy - 0.5 * hh;
      this._shadow(ax, ay, z, 7);
      this.boxR(ax, ay, z, 0.78, 0.78, 1.2, wood, true);                                      // slim wooden plinth
      this.boxR(ax, ay - 1.2 * z, z, 0.74, 0.74, 2.4, fab, true);                             // low seat base
      this.boxR(ax - 0.02 * hw, ay + 0.04 * hh - 3.6 * z, z, 0.62, 0.42, 1.6, fabHi, true);   // full-width seat cushion
      this.boxR(ax + 0.3 * hw, ay - 0.3 * hh - 1.2 * z, z, 0.74, 0.13, 11.2, fab, true);      // tall THIN back, flush with the rear edge
      this.boxR(ax + 0.3 * hw, ay - 0.3 * hh - 12.4 * z, z, 0.74, 0.15, 1.2, fabHi, true);    // slim rolled top
      return;
    }
    if (p.type === "sofaext") return; // collision filler for the wide sofa's second tile — drawn by the anchor
    if (p.type === "sofa") { // plush couch: wooden feet, deep seat, rolled back + arms, two cushions; {wide:true} spans this tile and the one at -gx
      const hw = (TILE_W / 2) * z, hh = (TILE_H / 2) * z;
      const fab = p.color || "#8a3040", fabHi = hexShade(fab, 1.28), wood = "#4e3018";
      const W = p.wide ? 1.86 : 0.86;                       // footprint length along gx (tile units)
      const mx = cx - (p.wide ? 0.5 : 0) * hw, my = cy - (p.wide ? 0.5 : 0) * hh; // centre of the (possibly 2-tile) footprint
      // geometry nests INSIDE the W×0.8 plinth: arms flush with the ends, back between the arms,
      // cushions between the arms — nothing overhangs the base (alignment)
      // armless settee: slim plinth, low seat, two cushions, TALL THIN back. Visually shifted
      // half a tile toward its rear so it sits flush against the wall behind it (the solid tiles
      // stay put — the row behind is wall anyway, so nothing can stand in the overlap).
      const mx2 = mx + 0.5 * hw, my2 = my - 0.5 * hh;
      this._shadow(mx2, my2, z, p.wide ? 15 : 8);
      this.boxR(mx2, my2, z, W, 0.8, 1.2, wood, true);                                          // slim wooden plinth
      this.boxR(mx2, my2 - 1.2 * z, z, W, 0.76, 2.4, fab, true);                                // low seat base
      const half = W / 2 - 0.04, seats = p.wide ? [-half / 2, half / 2] : [0];                  // cushions span the full width
      for (const s of seats) this.boxR(mx2 + s * hw, my2 + s * hh + 0.04 * hh - 3.6 * z, z, half - 0.05, 0.4, 1.6, fabHi, true);
      this.boxR(mx2 + 0.31 * hw, my2 - 0.31 * hh - 1.2 * z, z, W, 0.13, 10.6, fab, true);       // tall THIN padded back, flush with the rear edge
      this.boxR(mx2 + 0.31 * hw, my2 - 0.31 * hh - 11.8 * z, z, W, 0.15, 1.2, fabHi, true);     // slim rolled top
      if (p.wide) { const s = -(W / 2 - 0.18);                                                  // a throw pillow at the left end of the seat
        this.boxR(mx2 + s * hw, my2 + s * hh - 5.2 * z, z, 0.26, 0.3, 2.2, p.pillow || "#c9a13a", true); }
      return;
    }
    if (p.type === "cauldron") { // the apothecary's bubbling brew — iron pot, green surface, rising bubbles
      const ctx = this.ctx;
      this._shadow(cx, cy, z, 7);
      this.box(cx, cy, z, 7, "#3a3e44", 0.7, true);            // iron pot
      this.box(cx, cy - 3 * z, z, 0.8, "#565c64", 0.78, true); // rim band
      const t = (this._now || 0), bob = Math.sin(t * 3 + gx) * 0.6;
      ctx.fillStyle = "#58c447"; ctx.beginPath(); ctx.ellipse(cx, cy - 7 * z, 4.2 * z, 2 * z, 0, 0, 7); ctx.fill(); // brew surface
      const gl = ctx.createRadialGradient(cx, cy - 8 * z, 0, cx, cy - 8 * z, 9 * z);
      gl.addColorStop(0, "rgba(120,240,110,0.30)"); gl.addColorStop(1, "rgba(120,240,110,0)");
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(cx, cy - 8 * z, 9 * z, 0, 7); ctx.fill();                        // eerie glow
      ctx.fillStyle = "rgba(170,255,150,0.85)";
      for (let i = 0; i < 3; i++) { const ph = (t * 1.4 + i * 0.8 + gx) % 2; ctx.beginPath(); ctx.arc(cx + (i - 1) * 2.6 * z, cy - (8 + ph * 5 + bob) * z, (1.5 - ph * 0.5) * z, 0, 7); ctx.fill(); } // bubbles float up + shrink
      return;
    }
    if (p.type === "altar") { // the temple altar — tiered stone block, gilded sun-disc on the face, twin flickering candles (pray here to recharge)
      const ctx = this.ctx;
      this._shadow(cx, cy, z, 10);
      this.box(cx, cy, z, 4, "#6e7178", 1.15, true);             // stone plinth
      this.box(cx, cy - 4 * z, z, 6, "#8a8e96", 0.95, true);     // altar body
      this.box(cx, cy - 10 * z, z, 1.6, "#a8acb4", 1.2, true);   // pale slab top
      ctx.fillStyle = "#e8e2d0"; ctx.fillRect(cx - 2.2 * z, cy - 11.4 * z, 4.4 * z, 8 * z); // cloth runner draped down the front
      // gilded sun-disc with rays on the runner (temple iconography — no cross)
      const ay = cy - 8 * z;
      ctx.fillStyle = "#e6c64e"; ctx.beginPath(); ctx.arc(cx, ay, 1.7 * z, 0, 7); ctx.fill();
      ctx.strokeStyle = "#e6c64e"; ctx.lineWidth = Math.max(1, 0.8 * z);
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 2.4 * z, ay + Math.sin(a) * 2.4 * z); ctx.lineTo(cx + Math.cos(a) * 3.5 * z, ay + Math.sin(a) * 3.5 * z); ctx.stroke(); }
      const fl = 0.6 + 0.4 * Math.sin((this._now || 0) * 6 + gx); // candle flames flicker (matches the lamp/forge idiom)
      for (const off of [-5, 5]) {
        const kx = cx + off * z, ky = cy - 15 * z;
        const gl = ctx.createRadialGradient(kx, ky, 0, kx, ky, 8 * z);
        gl.addColorStop(0, `rgba(255,214,140,${0.45 * fl})`); gl.addColorStop(1, "rgba(255,214,140,0)");
        ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(kx, ky, 8 * z, 0, 7); ctx.fill();     // warm glow
        this.box(kx, cy - 11.6 * z, z, 3, "#ece4d0", 0.2, true);                            // wax candle on the slab
        ctx.fillStyle = "#ffd76a"; ctx.beginPath(); ctx.arc(kx, ky, 1.3 * z, 0, 7); ctx.fill(); // flame
      }
      return;
    }
    if (p.type === "plant") {
      this._shadow(cx, cy, z, 5);
      this.box(cx, cy, z, 4, "#9a5a30", 0.34, true);           // pot
      this.box(cx, cy - 4 * z, z, 6, "#3f9a34", 0.42, true);   // foliage
      this.box(cx - 2 * z, cy - 7 * z, z, 3, "#54b441", 0.3, true);
      return;
    }
    if (p.type === "stump") {
      this._shadow(cx, cy, z, 8);
      this.box(cx, cy, z, 5, "#5f4126", 0.3, true);          // short trunk
      this.box(cx, cy - 5 * z, z, 0.8, "#9a7242", 0.26, true); // pale cut top
      return;
    }
    const bio = biomeAt(gx, gy);
    if (p.type === "tree") {
      this._shadow(cx, cy, z, 11);
      if (bio === "snow") this._pineShape(cx, cy, z, p.variant || 0, gx, gy);          // conical snowy spruce
      else if (bio === "wilderness") this._gnarledShape(cx, cy, z, p.variant || 0, gx, gy); // twisted dark tree
      else this._treeShape(cx, cy, z, (p.variant || 0) % 3);                           // round oak
    } else if (p.type === "cactus") {
      this._cactus(cx, cy, z, p.variant || 0);
    } else if (p.type === "deadbush") {
      this._deadbush(cx, cy, z);
    } else if (p.type === "mushroom") {
      this._mushroom(cx, cy, z, p.variant || 0);
    } else if (p.type === "deadtree") {
      this._deadtree(cx, cy, z);
    } else if (p.type === "shack") {
      this._shadow(cx, cy, z, 12);                              // render as a small cabin (reuses the building model)
      const E = Math.max(3, Math.round(z * 4));
      const spr = voxelSprite("shack_mdl", BUILDING_MODELS.cabin, 2, E);
      if (spr) this.ctx.drawImage(spr.canvas, Math.round(cx - spr.ax), Math.round(cy - spr.ay));
    } else if (p.type === "rock") {
      const v = (p.variant || 0) % 4;
      this._shadow(cx, cy, z, 10);
      if (p.ore !== undefined) { // a mine rock — the WHOLE rock is tinted by ore type so it reads at a glance
        const ctx = this.ctx;
        const BASE = { coal: ["#393540", "#2f2c37", "#423d49"], iron: ["#6d5a4c", "#5d4c40", "#776355"], gold: ["#6f6747", "#605840", "#787050"], _: ["#5a525c", "#48424e", "#544c56"] };
        const b = BASE[p.ore] || BASE._;
        this.box(cx, cy, z, 11, b[0], 0.62, true);
        this.box(cx + 3 * z, cy + 2 * z, z, 5, b[1], 0.28, true);
        this.box(cx - 3 * z, cy - 1 * z, z, 6, b[2], 0.24, true);
        const OC = { coal: "#141318", iron: "#dd8a3e", gold: "#f8d23e" }; // bigger, brighter ore veins
        if (p.ore && OC[p.ore]) {
          ctx.fillStyle = OC[p.ore];
          const fl = (dx, dy, s) => ctx.fillRect(cx + dx * z - s * z, cy + dy * z - s * z, 2 * s * z, 2 * s * z);
          fl(-2, -4, 1.4); fl(2.5, -6, 1.6); fl(-1, -8.5, 1.2); fl(3, -2.5, 1.3); fl(-3.5, -2, 1.1); fl(1, -10, 1.1);
          if (p.ore === "gold") { ctx.fillStyle = "#fff0a8"; fl(2.5, -6, 0.7); fl(-2, -4, 0.6); } // sparkle
        }
        return;
      }
      if (bio === "lava") { // basalt column
        this.box(cx, cy, z, 13, "#2e2a30", 0.5, true);
        this.box(cx + 2 * z, cy + 2 * z, z, 6, "#403a44", 0.26, true);
        this.box(cx, cy - 13 * z, z, 3, "#5a3020", 0.4, true); // ember-warm top
        return;
      }
      if (bio === "snow") { // snow-capped boulder
        this.box(cx, cy, z, 10, "#9aa0a2", 0.6, true);
        this.box(cx, cy - 10 * z, z, 2, "#eef4f8", 0.62, true);
        return;
      }
      if (v === 0) { // single boulder
        this.box(cx, cy, z, 11, "#9aa0a2", 0.62, true);
        this.box(cx + 3 * z, cy + 2 * z, z, 5, "#868c8e", 0.28, true);
      } else if (v === 1) { // scattered cluster
        this.box(cx - 5 * z, cy + 1 * z, z, 6, "#9aa0a2", 0.3, true);
        this.box(cx + 5 * z, cy + 2 * z, z, 5, "#868c8e", 0.26, true);
        this.box(cx, cy - 2 * z, z, 7, "#aeb4b5", 0.34, true);
      } else if (v === 2) { // tall jagged spire
        this.box(cx, cy, z, 9, "#8d9395", 0.42, true);
        this.box(cx + 1 * z, cy - 9 * z, z, 8, "#9aa0a2", 0.3, true);
        this.box(cx + 3 * z, cy - 16 * z, z, 5, "#b0b6b7", 0.2, true);
      } else { // mossy rock
        this.box(cx, cy, z, 9, "#8a8f8c", 0.56, true);
        this.box(cx, cy - 9 * z, z, 2, "#5d7d40", 0.5, true);   // moss cap
        this.box(cx - 4 * z, cy + 1 * z, z, 4, "#7d8285", 0.24, true);
      }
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
    } else if (p.type === "fence") {
      this._shadow(cx, cy, z, 6);
      const ctx = this.ctx, W = this.world, wood = "#6f4a28", woodTop = "#8a6438";
      // connect to adjacent fence tiles: draw two rails from this post to the SHARED EDGE (half-step
      // toward each fence neighbour), so neighbouring tiles' rails meet -> one continuous fence.
      const isFence = (x, y) => W && W.props && W.inBounds && W.inBounds(x, y) && (W.props[W.idx(x, y)] || {}).type === "fence";
      const nb = [[1, 0, 16, 8], [-1, 0, -16, -8], [0, 1, -16, 8], [0, -1, 16, -8]]; // [dgx,dgy, edge dx,dy (×z)]
      ctx.lineCap = "round";
      for (const [dx, dy, ex, ey] of nb) {
        if (!isFence(gx + dx, gy + dy)) continue;
        const mx = cx + ex * z, my = cy + ey * z;
        ctx.lineWidth = 2.3 * z; ctx.strokeStyle = woodTop; ctx.beginPath(); ctx.moveTo(cx, cy - 9.5 * z); ctx.lineTo(mx, my - 9.5 * z); ctx.stroke(); // top rail
        ctx.strokeStyle = wood; ctx.beginPath(); ctx.moveTo(cx, cy - 3.5 * z); ctx.lineTo(mx, my - 3.5 * z); ctx.stroke();                    // lower rail
      }
      this.box(cx, cy, z, 13, wood, 0.09, true); // the post
    }
  }

  _ball(X, Y, z, r, color, ridged) { // RuneScape-style low-poly FACETED produce (angular polygon rings, flat-shaded tones)
    const ctx = this.ctx, ry = r * 0.82, N = 9;
    const ring = (rad, ryy, cy) => { const p = []; for (let i = 0; i < N; i++) { const a = (Math.PI * 2 * i) / N - Math.PI / 2; p.push([X + Math.cos(a) * rad, cy + Math.sin(a) * ryy]); } return p; };
    const poly = (pts, fill) => { ctx.fillStyle = fill; ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill(); };
    poly(ring(r, ry, Y + ry * 0.06), hexScale(color, 0.58));               // outer / contact-shadow facet
    poly(ring(r * 0.95, ry * 0.9, Y - ry * 0.04), color);                  // body facet
    poly(ring(r * 0.7, ry * 0.6, Y - ry * 0.3), hexScale(color, 1.13));    // upper-light facet
    poly(ring(r * 0.4, ry * 0.33, Y - ry * 0.5), hexScale(color, 1.32));   // top highlight facet
    if (ridged) { ctx.strokeStyle = hexScale(color, 0.6); ctx.lineWidth = Math.max(1, z * 0.5); for (const k of [-0.55, 0, 0.55]) { ctx.beginPath(); ctx.moveTo(X + r * k * 0.6, Y - ry * 0.72); ctx.lineTo(X + r * k, Y + ry * 0.5); ctx.stroke(); } }
  }

  _calyx(X, Y, z, s, color) { // organic green stem/calyx (radiating leaflets + a stem nub), drawn on top of a fruit
    const ctx = this.ctx, dk = hexScale(color, 0.72);
    for (const [tipx, tipy] of [[-1.1, 0.35], [1.1, 0.35], [-0.65, 0.7], [0.65, 0.7], [0, 0.85]]) {
      ctx.fillStyle = tipx < 0 ? dk : color;
      ctx.beginPath(); ctx.moveTo(X - s * 0.16, Y - s * 0.1); ctx.lineTo(X + s * 0.16, Y - s * 0.1);
      ctx.lineTo(X + tipx * s, Y + tipy * s); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = hexScale(color, 1.08); ctx.fillRect(X - s * 0.15, Y - s * 0.95, s * 0.3, s * 0.75); // stem nub
  }

  // rounded cap / half-dome (flat base at Y, rounded top rising ~ry above) — for helmets, so they read ROUND not as a flat plate
  _dome(X, Y, z, rxu, ryu, color) {
    const ctx = this.ctx, rx = rxu * z, ry = ryu * z;
    const cap = (fx, fy, up, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(X, Y - up * z, rx * fx, ry * fy, 0, Math.PI, 2 * Math.PI); ctx.closePath(); ctx.fill(); };
    cap(1.0, 1.0, 0, hexScale(color, 0.74));        // full dome — shadow/base tone
    cap(0.97, 0.99, 0.3, color);                     // body tone
    cap(0.66, 0.82, 1.2, hexScale(color, 1.15));     // upper-left light band
    cap(0.34, 0.56, 2.3, hexScale(color, 1.34));     // top highlight
    ctx.strokeStyle = hexScale(color, 0.55); ctx.lineWidth = Math.max(1, z * 0.45); // crisp base rim
    ctx.beginPath(); ctx.moveTo(X - rx, Y); ctx.lineTo(X + rx, Y); ctx.stroke();
  }

  // generic worn-cosmetic renderer: draw each part of a COSMETICS[slot] spec at the player baseline `by`
  _cosmetic(cx, by, z, parts, tier) {
    const pal = GEAR_PAL[tier] || GEAR_PAL[2];
    for (const p of parts) {
      const col = pal[p.c] || pal[0];
      const px = cx + (p.dx || 0) * z, py = by + (p.dy || 0) * z;
      if (p.shape === "dome") this._dome(px, py, z, p.rx || 8, p.ry || (p.rx || 8) * 0.8, col);
      else if (p.shape === "plume") this.box(px, py, z, p.h || 4, col, p.w || 0.06, false);
      else this.box(px, py, z, p.h || 3, col, p.w || 0.3, p.edge !== false); // box / band
    }
  }

  _crop(cx, cy, z, c, gx = 0, gy = 0) {
    const def = CROPS[c.crop];
    const frac = c.stage / (def.stages - 1);
    const ripe = c.stage >= def.stages - 1;
    const r1 = hash2(gx, gy, 31), r2 = hash2(gx, gy, 57);
    const X = cx + (r1 - 0.5) * 7 * z, Y = cy + (r2 - 0.5) * 4 * z;
    const col = def.color, leaf = "#4ea53a", leaf2 = "#6fce58", stem = "#5a7a30";
    if (frac < 0.12) { this.box(X, Y, z, 1.4, leaf2, 0.1, true); return; } // tiny sprout — same for everything
    const cspr = CROP_SPRITES[c.crop];
    if (cspr && cspr.ready) { // AI low-poly crop sprite; per-crop FOOTPRINT width keeps relative sizes natural
      const sc = 0.55 + frac * 0.45;
      const w = TILE_W * z * (CROP_W[c.crop] || 0.5) * sc * 0.7, hh = w * (cspr.img.height / cspr.img.width); // 0.7 = 30% smaller overall
      // grow OUT of the ground: bury the base below the soil line (clipped) so root crops emerge from
      // the tilled tile instead of sitting on top of it. Root crops bury more of their bottom.
      const ctx = this.ctx, groundY = Y + (TILE_H / 2) * z * 0.15;
      const buryTop = groundY + (CROP_BURY[c.crop] || 0.1) * hh - hh; // sprite top; base sits below groundY
      ctx.save();
      ctx.beginPath(); ctx.rect(X - w, buryTop - 2, w * 2, groundY - buryTop + 2); ctx.clip(); // hide everything below the soil line
      ctx.drawImage(cspr.img, X - w / 2, buryTop, w, hh);
      ctx.restore();
      return;
    }
    const g = 0.4 + frac * 0.6; // growth scale
    const B = (dx, dy, h, color, fs = 0.1, e = true) => this.box(X + dx * z, Y + dy * z, z, h, color, fs, e);
    const form = CROP_FORM[c.crop] || "fruitbush";
    if (form === "cone") {                    // carrot / parsnip — feathery fronds + a colored root cone poking up
      for (const [dx, dy] of [[-1.4, 0], [1.4, 0], [0, -1.4], [0, 1.4]]) B(dx, dy, 3 + frac * 4 * g, leaf, 0.05, true);
      if (ripe) { B(0, 0, 2.4, col, 0.2, true); B(0, -2.4, 1.7, col, 0.13, false); B(0, -4.1, 1.1, col, 0.07, false); }
    } else if (form === "bulb") {             // turnip / beet — a round low-poly bulb (sphere)
      for (const [dx, dy] of [[-2.4, 1], [2.4, 1], [0, -2]]) B(dx, dy, 2 + frac * 2.5 * g, leaf, 0.09, true);
      if (ripe) this._ball(X, Y - 3.6 * z, z, 5.6 * z, col, false);
    } else if (form === "tuber") {            // potato — low brown lumps + small leaves
      for (const [dx, dy] of [[-1, -1], [1, 1]]) B(dx, dy, 2 + frac * 2 * g, leaf, 0.08, true);
      if (ripe) for (const [dx, dy] of [[-2, 1], [2, 1], [0, 2]]) B(dx, dy, 1.7, col, 0.22, true);
    } else if (form === "cob") {              // corn — tall stalk + two side cobs + tassel
      const h = 4 + frac * 9 * g; B(0, 0, h, leaf, 0.08, true); B(0, -h, 2, leaf2, 0.07, false);
      if (ripe) { B(-1.7, -h * 0.45, 3.4, col, 0.09, true); B(1.7, -h * 0.62, 3.4, col, 0.09, true); }
    } else if (form === "grain") {            // wheat — a cluster of thin stalks, golden when ripe
      for (const [dx, dy] of [[-1.5, 0], [0, 0.4], [1.5, 0], [-0.7, 1], [0.8, 1]]) B(dx, dy, 4 + frac * 6 * g, ripe ? col : leaf, 0.045, true);
    } else if (form === "flower") {           // sunflower — tall stalk + a big disc head with a dark centre
      const h = 4 + frac * 8 * g; B(0, 0, h, leaf, 0.07, true);
      if (ripe) { B(0, -h, 1.4, col, 0.42, true); B(0, -h - 1.4, 1.0, "#5a3a16", 0.18, false); } else B(0, -h, 1.6, leaf2, 0.12, false);
    } else if (form === "gourd") {            // pumpkin / melon — a big ROUND low-poly gourd (sphere, not a cube)
      for (const [dx, dy] of [[-3.6, 1], [3.6, 1], [0, -2.6]]) B(dx, dy, 1.6 + frac * 1.5, leaf, 0.1, true);
      if (ripe) { this._ball(X, Y - 6 * z, z, 9 * z, col, c.crop === "pumpkin"); this.box(X, Y - 13 * z, z, 1.1, stem, 0.055, false); } // small stem
    } else if (form === "head") {             // cauliflower — green outer leaves + a bumpy pale dome
      for (const [dx, dy] of [[-2.4, 0], [2.4, 0], [0, -2], [0, 2]]) B(dx, dy, 2 + frac * 2.5, leaf, 0.13, true);
      if (ripe) { B(0, 0, 3, col, 0.3, true); B(-0.9, -2.6, 1, col, 0.1, false); B(0.9, -2.8, 1, col, 0.1, false); B(0, -3, 1, col, 0.1, false); }
    } else if (form === "frill") {            // kale — tall ruffled leaves, no fruit
      for (const [dx, dy, hh] of [[0, 0, 5], [-2, 1, 4], [2, 1, 4.5], [-1, -1, 3.5], [1.5, -1, 3.8]]) B(dx, dy, hh * (0.5 + 0.5 * frac), ripe ? "#3f8f33" : leaf, 0.1, true);
    } else if (form === "lowberry") {         // strawberry — berries, each with a tiny green leaf layered ON TOP
      if (ripe) {
        const fr = [[0, -0.4, 2.1], [-1.7, 0.5, 1.7], [1.7, 0.6, 1.7]];
        for (const [dx, dy, rr] of fr) this._ball(X + dx * z, Y + dy * z, z, rr * z, col, false);             // berry first
        for (const [dx, dy, rr] of fr) this._calyx(X + dx * z, Y + (dy - rr * 0.85) * z, z, rr * z * 0.6, "#3f8f33"); // organic green leaf on TOP
      } else for (const [dx, dy] of [[-1.2, 0.5], [1.2, 0.5], [0, -0.4]]) B(dx, dy, 1.4 + frac, leaf, 0.09, true);
    } else if (form === "cluster") {          // grape / blueberry — leaves + a hanging tapering cluster of berries
      for (const [dx, dy] of [[-2, -1], [2, -1], [0, -2]]) B(dx, dy, 2 + frac * 2, leaf, 0.1, true);
      if (ripe) for (const [dx, dy, rr] of [[-1, 1, 1.7], [1, 1, 1.7], [0, 2, 1.5], [0, 1, 1.5], [-0.5, 2.5, 1.2], [0.5, 2.5, 1.2]]) this._ball(X + dx * z, Y + dy * z, z, rr * z, col, false); // round berries
    } else if (form === "pod") {              // eggplant / hotpepper — bush + hanging elongated pods
      for (const [dx, dy] of [[0, 0], [-2, 1], [2, 1], [0, -2]]) B(dx, dy, 2 + frac * 3, leaf, 0.1, true);
      if (ripe) { B(-1.6, 1.5, 3, col, 0.08, true); B(1.6, 1.2, 3.4, col, 0.08, true); B(0, 2, 2.6, col, 0.08, true); }
    } else {                                  // tomato — round fruits, each with a small green calyx/stem layered ON TOP
      if (ripe) {
        const fr = [[0, -1, 3.2], [-2.4, 0.5, 2.4], [2.4, 0.7, 2.4]];
        for (const [dx, dy, rr] of fr) this._ball(X + dx * z, Y + dy * z, z, rr * z, col, false);              // fruit first
        for (const [dx, dy, rr] of fr) this._calyx(X + dx * z, Y + (dy - rr * 0.82) * z, z, rr * z * 0.62, "#3f8f33"); // organic green calyx on TOP
      } else for (const [dx, dy] of [[0, 0.5], [-1.5, 1], [1.5, 1]]) B(dx, dy, 2 + frac * 2, leaf, 0.09, true); // growing bush
    }
    const e = this.env, ht = e && e.target;
    const overCrop = e && e.mx != null && Math.abs(e.mx - cx) < 14 * z && e.my > cy - 30 * z && e.my < cy + 6 * z; // cursor over the plant's drawn BODY (tall crops' tile-pick misses the base, so this catches the leaves)
    if (c.ripeAt && ((ht && ht.x === gx && ht.y === gy) || overCrop)) { // countdown on the hovered crop (tile aim OR body hover)
      const rem = c.ripeAt - Date.now(), ctx = this.ctx, ly = cy - 20 * z;
      const lbl = rem <= 0 ? "✓ Ready" : `${Math.floor(rem / 60000)}m ${Math.floor((rem % 60000) / 1000)}s`;
      ctx.font = `${Math.max(9, Math.round(8.5 * z))}px monospace`; ctx.textAlign = "center";
      ctx.lineWidth = 3 * z; ctx.strokeStyle = "rgba(0,0,0,0.78)"; ctx.strokeText(lbl, cx, ly);
      ctx.fillStyle = rem <= 0 ? "#86ffae" : "#ffe9b0"; ctx.fillText(lbl, cx, ly);
      ctx.textAlign = "left";
    }
  }

  _bed(cx, cy, z) {
    this._shadow(cx, cy, z, 15);
    this.box(cx, cy, z, 5, "#5f3d24", 0.92, true);                 // frame (darker than the floor)
    this.box(cx - 13 * z, cy - 7 * z, z, 9, "#4e3018", 0.36, true); // headboard behind the pillow
    this.box(cx, cy - 5 * z, z, 4, "#c23b3b", 0.8);                 // mattress + red blanket
    this.box(cx + 5 * z, cy - 7 * z, z, 2.4, "#a03232", 0.5);       // folded blanket band lying ON the mattress at the foot
    this.box(cx - 9 * z, cy - 9 * z, z, 4, "#e6e2d2", 0.32, true);  // pillow
  }

  _bin(cx, cy, z) {
    const ctx = this.ctx;
    this._shadow(cx, cy, z, 15);
    // stall counter
    this.box(cx, cy, z, 13, "#9c6b3a", 0.86, true);
    this.box(cx, cy - 13 * z, z, 2, "#7d5530", 0.92, true); // counter top
    // produce on the counter
    this.box(cx - 5 * z, cy - 13 * z, z, 4, "#cf7b34", 0.16, true); // pumpkin
    this.box(cx + 5 * z, cy - 13 * z, z, 4, "#7ea24a", 0.16, true); // greens
    // corner posts holding the awning
    this.box(cx - 9 * z, cy - 13 * z, z, 19, "#6e4a28", 0.1, true);
    this.box(cx + 9 * z, cy - 13 * z, z, 19, "#6e4a28", 0.1, true);
    // striped awning
    this.box(cx, cy - 32 * z, z, 4, "#c0392b", 1.06, true);
    this.box(cx - 11 * z, cy - 34 * z, z, 4, "#f2efe6", 0.16); // white stripes
    this.box(cx,          cy - 34 * z, z, 4, "#f2efe6", 0.16);
    this.box(cx + 11 * z, cy - 34 * z, z, 4, "#f2efe6", 0.16);
    // hanging "$" coin sign
    ctx.fillStyle = "#e8c33a";
    ctx.beginPath(); ctx.arc(cx, cy - 22 * z, 3.4 * z, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#9a7b1e"; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = "#7a5e12"; ctx.font = `bold ${Math.max(5, 5 * z)}px Cinzel, serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("$", cx, cy - 21.6 * z);
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
  }

  _bank(cx, cy, z) {
    const ctx = this.ctx;
    this._shadow(cx, cy, z, 16);
    this.box(cx, cy, z, 22, "#8d9499", 0.95, true);          // stone vault body
    this.box(cx, cy - 22 * z, z, 3, "#6f767b", 1.0, true);   // roof slab
    this.box(cx, cy - 9 * z, z, 2.5, "#e8c33a", 1.0, true);  // gold trim band
    // round vault door
    ctx.fillStyle = "#5b6469"; ctx.beginPath(); ctx.arc(cx, cy - 9 * z, 7 * z, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#3f474b"; ctx.lineWidth = Math.max(1, 1.5 * z); ctx.stroke();
    ctx.strokeStyle = "#cfd4d7"; ctx.lineWidth = Math.max(1, 1.2 * z);
    for (let a = 0; a < 6; a++) { const an = (a / 6) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx, cy - 9 * z); ctx.lineTo(cx + Math.cos(an) * 6 * z, cy - 9 * z + Math.sin(an) * 6 * z); ctx.stroke(); }
    ctx.fillStyle = "#cfd4d7"; ctx.beginPath(); ctx.arc(cx, cy - 9 * z, 1.8 * z, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#e8c33a"; ctx.font = `bold ${Math.max(6, 6 * z)}px Cinzel, serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("BANK", cx, cy - 26 * z);
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
  }

  _trader(cx, cy, z) {
    const ctx = this.ctx;
    this._shadow(cx, cy, z, 13);
    this.box(cx, cy, z, 12, "#6e4a28", 0.82, true);          // counter
    this.box(cx, cy - 12 * z, z, 2, "#5a3e22", 0.88, true);
    this.box(cx - 5 * z, cy - 12 * z, z, 5, "#3f4348", 0.22, true); // anvil
    // weapon rack: two posts + crossbar
    this.box(cx - 9 * z, cy - 12 * z, z, 22, "#5a3e22", 0.09, true);
    this.box(cx + 9 * z, cy - 12 * z, z, 22, "#5a3e22", 0.09, true);
    this.box(cx, cy - 34 * z, z, 2, "#5a3e22", 1.0, true);
    // a sword on the rack
    ctx.fillStyle = "#c8ccd0"; ctx.fillRect(cx + 4 * z - 1.2 * z, cy - 33 * z, 2.4 * z, 15 * z);
    ctx.fillStyle = "#8a5e34"; ctx.fillRect(cx + 4 * z - 3 * z, cy - 33 * z, 6 * z, 2 * z);
    ctx.fillStyle = "#e8c33a"; ctx.fillRect(cx + 4 * z - 1 * z, cy - 19 * z, 2 * z, 2 * z);
    // a shield with a cross emblem
    ctx.fillStyle = "#a23b34";
    ctx.beginPath();
    ctx.moveTo(cx - 6 * z, cy - 32 * z); ctx.lineTo(cx - 1 * z, cy - 32 * z);
    ctx.lineTo(cx - 1 * z, cy - 24 * z); ctx.lineTo(cx - 3.5 * z, cy - 21 * z); ctx.lineTo(cx - 6 * z, cy - 24 * z);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#e8d24a";
    ctx.fillRect(cx - 4 * z, cy - 31 * z, 1.2 * z, 7 * z);
    ctx.fillRect(cx - 6 * z, cy - 28.5 * z, 4.4 * z, 1.2 * z);
  }

  _quad(a, b, c, d) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(30,20,10,0.18)"; ctx.lineWidth = 1; ctx.stroke();
  }
  _tri(a, b, c) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(30,20,10,0.18)"; ctx.lineWidth = 1; ctx.stroke();
  }

  // a cosy cottage spanning the house footprint, with a hip roof, door & window
  _house(cam, z, world) {
    const ho = world.house, door = world.houseDoor;
    const h1x = ho.x + ho.w - 1, h1y = ho.y + ho.h - 1;
    const wallH = 36;
    const sp = (gx, gy) => { const w = gridToWorld(gx, gy); return cam.worldToScreen(w.x, w.y); };
    const up = (p, h) => ({ x: p.x, y: p.y - h * z });
    // outer ground corners of the footprint
    const N = sp(ho.x - 0.5, ho.y - 0.5);   // back
    const E = sp(h1x + 0.5, ho.y - 0.5);    // right
    const S = sp(h1x + 0.5, h1y + 0.5);     // front (nearest)
    const W = sp(ho.x - 0.5, h1y + 0.5);    // left

    // walls (two camera-facing faces)
    this.ctx.fillStyle = "#ddd2ba";
    this._quad(W, S, up(S, wallH), up(W, wallH));   // south-west wall
    this.ctx.fillStyle = "#c7bca2";
    this._quad(S, E, up(E, wallH), up(S, wallH));   // south-east wall

    // door on the SW wall, at the door tile — tall enough for the player to walk through
    const doorH = 30;
    const d0 = sp(door.x - 0.5, h1y + 0.5), d1 = sp(door.x + 0.5, h1y + 0.5);
    this.ctx.fillStyle = "#5a3a22";
    this._quad(d0, d1, up(d1, doorH), up(d0, doorH));
    this.ctx.fillStyle = "#3f2817"; // frame top lintel
    this._quad(up(d0, doorH), up(d1, doorH), up(d1, doorH + 2.5), up(d0, doorH + 2.5));
    this.ctx.fillStyle = "#c8a24a"; // knob
    const dk = up(d1, 15); this.ctx.fillRect(dk.x - 2.5 * z, dk.y - 1.5 * z, 2.5 * z, 2.5 * z);

    // a window on the SW wall (left of door)
    const wx = ho.x + 0.5;
    const w0 = up(sp(wx - 0.4, h1y + 0.5), 9), w1 = up(sp(wx + 0.4, h1y + 0.5), 9);
    this.ctx.fillStyle = "#9fd2e8";
    this._quad(w0, w1, up(w1, 7), up(w0, 7));
    // a window on the SE wall
    const e0 = up(sp(h1x + 0.5, ho.y + 1.4), 9), e1 = up(sp(h1x + 0.5, ho.y + 2.2), 9);
    this.ctx.fillStyle = "#8fc6df";
    this._quad(e0, e1, up(e1, 7), up(e0, 7));

    // hip roof: four slopes meeting at an apex above the centre
    const ctr = sp((ho.x - 0.5 + h1x + 0.5) / 2, (ho.y - 0.5 + h1y + 0.5) / 2);
    const apex = up(ctr, wallH + 18);
    const Nt = up(N, wallH), Et = up(E, wallH), St = up(S, wallH), Wt = up(W, wallH);
    this.ctx.fillStyle = "#7e3d30"; this._tri(Wt, St, apex);  // front-left slope
    this.ctx.fillStyle = "#964a3a"; this._tri(St, Et, apex);  // front-right slope
    this.ctx.fillStyle = "#6f352a"; this._tri(Nt, Wt, apex);  // back-left
    this.ctx.fillStyle = "#874133"; this._tri(Et, Nt, apex);  // back-right
    // little chimney
    const ch = up(sp(ho.x + 0.5, ho.y + 0.5), wallH + 6);
    this.ctx.fillStyle = "#7a6a5a";
    this.ctx.fillRect(ch.x - 2 * z, ch.y - 8 * z, 5 * z, 12 * z);
  }

  // detailed hand-drawn ("old way") house, themed per building type. b = {x,y,foot|w/h,model,door?}
  // the storefront awning — a SEPARATE depth pass (drawn after entities, see the "buildingawn" sort key)
  // so it occludes a character standing on the door-front tile (under the overhang). Walls/door stay in
  // _quadHouse (drawn before entities) so the same character still draws in front of the wall. (msg 1556)
  _houseAwning(cam, z, b) {
    // canopy sprite over-pass: draw the AI awning above the door so a player on the door-front tile
    // passes UNDER it (this pass sorts after the player). Buildings using this have no baked awning.
    const csp = CANOPY_SPR[b.model];
    if (csp && csp.ready) {
      const ctx = this.ctx, w = b.w || b.foot || 3, h = b.h || b.foot || 3, se = b.face === "se";
      const door = b.door || { x: b.x + (w >> 1), y: b.y + h - 1 };
      const sp = (gx, gy) => { const p = gridToWorld(gx, gy); return cam.worldToScreen(p.x, p.y); };
      // anchor just OUTSIDE the door on the facing wall (toward the camera), at door-lintel height
      const base = se ? sp(door.x + 0.55, door.y) : sp(door.x, door.y + 0.55);
      const cw = TILE_W * z * 0.9, ch = cw * (csp.img.height / csp.img.width);
      // both shops use the SAME treatment (the apothecary's correct one): mirror-only, hung at the
      // lintel, anchored at the door on each building's own facing wall.
      ctx.save();
      ctx.translate(base.x, 0); ctx.scale(-1, 1); ctx.translate(-base.x, 0);
      ctx.drawImage(csp.img, base.x - cw / 2, base.y - 34 * z - ch * 0.4, cw, ch);
      ctx.restore();
      return;
    }
    // sprite buildings bake their own storefront/entrance — skip the procedural awning
    const sspr = BUILDING_SPRITES[b.model] && BUILDING_SPRITES[b.model][b.face === "se" ? "se" : "sw"];
    if (sspr && sspr.ready && !b.enterable) return;
    const th = HOUSE_THEME[b.model] || HOUSE_THEME.cottage; if (!th.awning) return;
    const ctx = this.ctx, w = b.w || b.foot || 3, h = b.h || b.foot || 3;
    const x1 = b.x + w - 1, y1 = b.y + h - 1, se = b.face === "se";
    const door = b.door || { x: b.x + (w >> 1), y: y1 };
    const sp = (gx, gy) => { const p = gridToWorld(gx, gy); return cam.worldToScreen(p.x, p.y); };
    const dh = (a, o) => se ? sp(x1 + 0.5 + o, door.y - a) : sp(door.x + a, y1 + 0.5 + o);
    const up = (p, ht) => ({ x: p.x, y: p.y - ht * z });
    const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    const aw = th.awning, awTop = 34 + 9, N6 = 6; // doorH(34)+9
    const bL = up(dh(-0.7, 0), awTop), bR = up(dh(0.7, 0), awTop);
    const fL = up(dh(-0.7, 0.7), awTop - 8), fR = up(dh(0.7, 0.7), awTop - 8);
    for (let i = 0; i < N6; i++) { ctx.fillStyle = i % 2 ? aw[1] : aw[0]; this._quad(lerp(bL, bR, i / N6), lerp(bL, bR, (i + 1) / N6), lerp(fL, fR, (i + 1) / N6), lerp(fL, fR, i / N6)); }
    const vL = { x: fL.x, y: fL.y + 4.5 * z }, vR = { x: fR.x, y: fR.y + 4.5 * z };
    for (let i = 0; i < N6; i++) { ctx.fillStyle = i % 2 ? aw[1] : aw[0]; this._quad(lerp(fL, fR, i / N6), lerp(fL, fR, (i + 1) / N6), lerp(vL, vR, (i + 1) / N6), lerp(vL, vR, i / N6)); }
  }

  _quadHouse(cam, z, b) {
    const ctx = this.ctx, th = HOUSE_THEME[b.model] || HOUSE_THEME.cottage;
    const w = b.w || b.foot || 3, h = b.h || b.foot || 3;
    const x0 = b.x, y0 = b.y, x1 = b.x + w - 1, y1 = b.y + h - 1;
    const door = b.door || { x: b.x + (w >> 1), y: y1 };
    const se = b.face === "se"; // south-facing: door/awning/sign on the SE (right) wall instead of SW
    const sp = (gx, gy) => { const p = gridToWorld(gx, gy); return cam.worldToScreen(p.x, p.y); };
    // AI building sprite: only for non-enterable buildings (the enterable house keeps the
    // procedural dollhouse cutaway so its interior shows when you walk in). Shops open a
    // separate interior scene, so a flat exterior sprite is fine for them.
    const spr = BUILDING_SPRITES[b.model] && BUILDING_SPRITES[b.model][se ? "se" : "sw"];
    if (spr && spr.ready && !b.enterable) {
      const Wc0 = sp(x0 - 0.5, y1 + 0.5), Ec0 = sp(x1 + 0.5, y0 - 0.5), S0 = sp(x1 + 0.5, y1 + 0.5);
      const cx = (Wc0.x + Ec0.x) / 2, footW = Math.abs(Ec0.x - Wc0.x);
      const dw = footW * 1.12, dh2 = dw * (spr.img.height / spr.img.width);
      const baseY = S0.y + 2 * z; // sit the wall base just below the front tile
      ctx.drawImage(spr.img, cx - dw / 2, baseY - dh2, dw, dh2);
      return;
    }
    // a point on the FRONT wall: `a` = offset along the wall from the door centre, `o` = outward (toward camera)
    const dh = (a, o) => se ? sp(x1 + 0.5 + o, door.y - a) : sp(door.x + a, y1 + 0.5 + o);
    const up = (p, ht) => ({ x: p.x, y: p.y - ht * z });
    const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    const wallH = 64; // taller walls — the houses looked squashed at 33
    const N = sp(x0 - 0.5, y0 - 0.5), Ec = sp(x1 + 0.5, y0 - 0.5), S = sp(x1 + 0.5, y1 + 0.5), Wc = sp(x0 - 0.5, y1 + 0.5);
    // contact shadow
    ctx.fillStyle = "rgba(0,0,0,0.16)";
    ctx.beginPath(); ctx.moveTo(N.x, N.y); ctx.lineTo(Ec.x, Ec.y); ctx.lineTo(S.x, S.y); ctx.lineTo(Wc.x, Wc.y); ctx.closePath(); ctx.fill();
    // walls (two camera-facing faces) + a stone base course — vertical AO gradient (never flat-fill)
    const aoFill = (hex, pts, bright, dark) => { const ys = pts.map((p) => p.y); const g = ctx.createLinearGradient(0, Math.min(...ys), 0, Math.max(...ys)); g.addColorStop(0, hexScale(hex, bright)); g.addColorStop(1, hexScale(hex, dark)); return g; };
    const wL = [Wc, S, up(S, wallH), up(Wc, wallH)], wR = [S, Ec, up(Ec, wallH), up(S, wallH)];
    ctx.fillStyle = aoFill(th.wall, wL, 1.12, 0.74);  this._quad(wL[0], wL[1], wL[2], wL[3]);
    ctx.fillStyle = aoFill(th.wallR, wR, 1.04, 0.64); this._quad(wR[0], wR[1], wR[2], wR[3]);
    ctx.fillStyle = aoFill(th.base, [Wc, S, up(S, 7), up(Wc, 7)], 1.08, 0.7); this._quad(Wc, S, up(S, 7), up(Wc, 7)); ctx.fillStyle = aoFill(th.base, [S, Ec, up(Ec, 7), up(S, 7)], 0.98, 0.6); this._quad(S, Ec, up(Ec, 7), up(S, 7));
    if (th.logs) { // horizontal log courses
      ctx.strokeStyle = "rgba(0,0,0,0.18)"; ctx.lineWidth = Math.max(1, z);
      for (let kk = 1; kk <= 4; kk++) { const hh = (wallH / 5) * kk; ctx.beginPath(); ctx.moveTo(up(Wc, hh).x, up(Wc, hh).y); ctx.lineTo(up(S, hh).x, up(S, hh).y); ctx.lineTo(up(Ec, hh).x, up(Ec, hh).y); ctx.stroke(); }
    }
    ctx.strokeStyle = th.post; ctx.lineWidth = Math.max(2, 2.4 * z); ctx.beginPath(); ctx.moveTo(S.x, S.y); ctx.lineTo(up(S, wallH).x, up(S, wallH).y); ctx.stroke(); // front corner post
    // cornice band under the eaves (a trim course like the reference parapet)
    ctx.fillStyle = th.trim; this._quad(up(Wc, wallH - 4), up(S, wallH - 4), up(S, wallH), up(Wc, wallH));
    ctx.fillStyle = th.post;  this._quad(up(S, wallH - 4), up(Ec, wallH - 4), up(Ec, wallH), up(S, wallH));
    // framed window; style sets height + pane layout so buildings don't all look identical
    const WST = { tall: { base: 16, hgt: 30, half: 0.4, cols: 2, rows: 3 }, square: { base: 24, hgt: 15, half: 0.34, cols: 2, rows: 2 }, wide: { base: 22, hgt: 13, half: 0.42, cols: 3, rows: 1 } };
    const ws = WST[th.winStyle] || WST.square;
    const win = (cx2, cy2, onSW) => {
      const a = onSW ? sp(cx2 - ws.half, cy2) : sp(cx2, cy2 - ws.half);
      const bb = onSW ? sp(cx2 + ws.half, cy2) : sp(cx2, cy2 + ws.half);
      const w0 = up(a, ws.base), w1 = up(bb, ws.base), t0 = up(a, ws.base + ws.hgt), t1 = up(bb, ws.base + ws.hgt);
      ctx.fillStyle = th.trim; this._quad(lerp(w0, w1, -0.1), lerp(w0, w1, 1.1), lerp(t0, t1, 1.1), lerp(t0, t1, -0.1)); // frame
      ctx.fillStyle = th.glass; this._quad(w0, w1, t1, t0);
      if (th.arch) { // rounded arch crowning the window (church): trim ring + glass half-disc above the top frame edge
        const mt = lerp(t0, t1, 0.5), hw = Math.hypot(t1.x - t0.x, t1.y - t0.y) / 2;
        ctx.fillStyle = th.trim; ctx.beginPath(); ctx.ellipse(mt.x, mt.y, hw * 1.1, hw * 0.8, 0, Math.PI, Math.PI * 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = th.glass; ctx.beginPath(); ctx.ellipse(mt.x, mt.y, hw * 0.82, hw * 0.6, 0, Math.PI, Math.PI * 2); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = "rgba(255,255,255,0.22)"; this._quad(w0, lerp(w0, w1, 0.45), lerp(t0, t1, 0.45), t0); // sheen
      ctx.strokeStyle = th.door; ctx.lineWidth = Math.max(1, z);
      for (let c = 1; c < ws.cols; c++) { const u = c / ws.cols, m0 = lerp(w0, w1, u), m1 = lerp(t0, t1, u); ctx.beginPath(); ctx.moveTo(m0.x, m0.y); ctx.lineTo(m1.x, m1.y); ctx.stroke(); }
      for (let r = 1; r < ws.rows; r++) { const u = r / ws.rows, m0 = lerp(w0, t0, u), m1 = lerp(w1, t1, u); ctx.beginPath(); ctx.moveTo(m0.x, m0.y); ctx.lineTo(m1.x, m1.y); ctx.stroke(); }
      const shutter = (o0, o1) => { const sa = onSW ? sp(cx2 + o0, cy2) : sp(cx2, cy2 + o0), sb = onSW ? sp(cx2 + o1, cy2) : sp(cx2, cy2 + o1); const s0 = up(sa, ws.base), s1 = up(sb, ws.base), u0 = up(sa, ws.base + ws.hgt), u1 = up(sb, ws.base + ws.hgt); ctx.fillStyle = th.door; this._quad(s0, s1, u1, u0); ctx.strokeStyle = "rgba(0,0,0,0.25)"; ctx.lineWidth = Math.max(1, z * 0.7); ctx.beginPath(); ctx.moveTo(lerp(s0, s1, 0.5).x, lerp(s0, s1, 0.5).y); ctx.lineTo(lerp(u0, u1, 0.5).x, lerp(u0, u1, 0.5).y); ctx.stroke(); };
      shutter(-ws.half * 1.64, -ws.half * 1.08); shutter(ws.half * 1.08, ws.half * 1.64); // wooden shutters flanking each window
    };
    for (let gx = x0; gx <= x1; gx++) if (se || gx !== door.x) win(gx, y1 + 0.5, true);   // SW wall: skip the door bay only when SW-facing
    for (let gy = y0; gy <= y1; gy++) if (!se || gy !== door.y) win(x1 + 0.5, gy, false); // SE wall: skip the door bay only when SE-facing
    // paneled door at the door tile (on the front wall per facing)
    const dL = dh(-0.5, 0), dR = dh(0.5, 0), doorH = 34;
    ctx.fillStyle = "#1f150d"; this._quad(dL, dR, up(dR, doorH + 2), up(dL, doorH + 2));
    const iL = lerp(dL, dR, 0.15), iR = lerp(dL, dR, 0.85);
    ctx.fillStyle = th.door; this._quad(iL, iR, up(iR, doorH), up(iL, doorH));
    ctx.fillStyle = "rgba(0,0,0,0.22)"; const p0 = up(iL, doorH * 0.52), p1 = up(iR, doorH * 0.52); this._quad(lerp(iL, iR, 0.22), lerp(iL, iR, 0.78), lerp(p0, p1, 0.78), lerp(p0, p1, 0.22));
    ctx.fillStyle = th.trim; const kn = up(iR, doorH * 0.5); ctx.fillRect(kn.x - 2.4 * z, kn.y - 1.2 * z, 2.4 * z, 2.4 * z);
    if (th.spire) { // temple: a lunette (half-round spoked window) over the door — reads "place of worship" without a cross
      const lb0 = up(dL, doorH + 4), lb1 = up(dR, doorH + 4), lm = lerp(lb0, lb1, 0.5);
      const lhw = Math.hypot(lb1.x - lb0.x, lb1.y - lb0.y) / 2;
      ctx.fillStyle = th.trim;  ctx.beginPath(); ctx.ellipse(lm.x, lm.y, lhw * 0.9, lhw * 0.7, 0, Math.PI, Math.PI * 2); ctx.closePath(); ctx.fill();  // stone ring
      ctx.fillStyle = th.glass; ctx.beginPath(); ctx.ellipse(lm.x, lm.y, lhw * 0.68, lhw * 0.52, 0, Math.PI, Math.PI * 2); ctx.closePath(); ctx.fill(); // glass
      ctx.strokeStyle = th.door; ctx.lineWidth = Math.max(1, z * 0.9); // radiating spokes
      for (const a of [Math.PI * 1.17, Math.PI * 1.5, Math.PI * 1.83]) { ctx.beginPath(); ctx.moveTo(lm.x, lm.y); ctx.lineTo(lm.x + Math.cos(a) * lhw * 0.68, lm.y + Math.sin(a) * lhw * 0.52); ctx.stroke(); }
    }
    // (awning moved to _houseAwning — drawn as a LATER depth pass so it correctly occludes a
    //  character standing on the door-front tile, which sits under the overhang)
    // roof — eave corners (rW/rS/rE/rN) shared by both styles; finials sit on these
    const o = 0.14, ph = 7;
    const rW = up(sp(x0 - 0.5 - o, y1 + 0.5 + o), wallH), rS = up(sp(x1 + 0.5 + o, y1 + 0.5 + o), wallH), rE = up(sp(x1 + 0.5 + o, y0 - 0.5 - o), wallH), rN = up(sp(x0 - 0.5 - o, y0 - 0.5 - o), wallH);
    if (th.flat) {
      // FLAT roof: dark top plane + raised parapet on the camera-facing edges + a skylight & vent
      { const ys = [rN.y, rE.y, rS.y, rW.y]; const g = ctx.createLinearGradient(0, Math.min(...ys), 0, Math.max(...ys)); g.addColorStop(0, hexScale(th.roof, 1.07)); g.addColorStop(1, hexScale(th.roof, 0.88)); ctx.fillStyle = g; } this._quad(rN, rE, rS, rW);
      const ctr = { x: (rN.x + rS.x) / 2, y: (rN.y + rS.y) / 2 };
      const diamond = (cx2, cy2, rx, ry) => this._quad({ x: cx2 - rx, y: cy2 }, { x: cx2, y: cy2 - ry }, { x: cx2 + rx, y: cy2 }, { x: cx2, y: cy2 + ry });
      ctx.fillStyle = "#4a4e55"; diamond(ctr.x, ctr.y, 8 * z, 4.5 * z);   // skylight rim
      ctx.fillStyle = "#9aa6b2"; diamond(ctr.x, ctr.y, 5 * z, 2.8 * z);   // skylight (grey glass)
      ctx.fillStyle = "#52565d"; diamond(ctr.x + 13 * z, ctr.y - 3 * z, 3 * z, 1.8 * z); // a roof vent
      ctx.fillStyle = th.roofR; this._quad(rW, rS, up(rS, ph), up(rW, ph)); this._quad(rS, rE, up(rE, ph), up(rS, ph)); // parapet
      ctx.fillStyle = th.trim;  this._quad(up(rW, ph - 2), up(rS, ph - 2), up(rS, ph), up(rW, ph)); this._quad(up(rS, ph - 2), up(rE, ph - 2), up(rE, ph), up(rS, ph)); // parapet cap
    } else if (th.roofStyle === "gable") {
      // GABLE roof: two pitched slopes meeting at a ridge, triangular gable-end walls, ridge cap +
      // optional dormer. Ridge runs along the x-axis at the house's y-centre.
      const yc = (y0 + y1) / 2, ridgeH = wallH + 21;
      const RL = up(sp(x0 - 0.5 - o, yc), ridgeH), RR = up(sp(x1 + 0.5 + o, yc), ridgeH);
      // gable-end triangles first (wall material rising to the ridge) — left lit, right shaded
      ctx.fillStyle = th.wall;  this._tri(rW, rN, RL);
      ctx.fillStyle = th.wallR; this._tri(rS, rE, RR);
      // back slope (darker, mostly hidden behind the ridge)
      ctx.fillStyle = hexScale(th.roofE, 0.92); this._quad(rN, rE, RR, RL);
      // front slope — shingled courses eave->ridge (darker at eave, alternating bands)
      const NB = 7;
      for (let k = 0; k < NB; k++) {
        const t0 = k / NB, t1 = (k + 1) / NB;
        const a0 = lerp(rW, RL, t0), b0 = lerp(rS, RR, t0), a1 = lerp(rW, RL, t1), b1 = lerp(rS, RR, t1);
        ctx.fillStyle = hexScale(th.roof, 0.8 + 0.32 * t0 + (k % 2 ? 0.05 : 0));
        this._quad(a0, b0, b1, a1);
      }
      ctx.strokeStyle = "rgba(0,0,0,0.16)"; ctx.lineWidth = Math.max(1, z * 0.7); // course lines
      for (let k = 1; k < NB; k++) { const t = k / NB, p1 = lerp(rW, RL, t), q1 = lerp(rS, RR, t); ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(q1.x, q1.y); ctx.stroke(); }
      // ridge cap (bright trim line) + fascia along the front eave
      ctx.strokeStyle = rgbScale(face(th.roof, "top"), 1.25); ctx.lineWidth = Math.max(1.6, 2 * z); ctx.beginPath(); ctx.moveTo(RL.x, RL.y); ctx.lineTo(RR.x, RR.y); ctx.stroke();
      ctx.strokeStyle = th.trim; ctx.lineWidth = Math.max(1.4, 1.5 * z); ctx.beginPath(); ctx.moveTo(rW.x, rW.y); ctx.lineTo(rS.x, rS.y); ctx.stroke();
      if (th.dormer) { // a small gabled dormer window poking through the front slope
        const dc = lerp(lerp(rW, rS, 0.5), lerp(RL, RR, 0.5), 0.42), dw = 5.5 * z, dh2 = 6 * z;
        ctx.fillStyle = th.wall; this._quad({ x: dc.x - dw, y: dc.y }, { x: dc.x + dw, y: dc.y }, { x: dc.x + dw, y: dc.y - dh2 }, { x: dc.x - dw, y: dc.y - dh2 }); // dormer face
        ctx.fillStyle = th.roofE; ctx.beginPath(); ctx.moveTo(dc.x - dw - 1 * z, dc.y - dh2), ctx.lineTo(dc.x, dc.y - dh2 - 5 * z); ctx.lineTo(dc.x + dw + 1 * z, dc.y - dh2); ctx.closePath(); ctx.fill(); // dormer roof
        ctx.fillStyle = th.glass; this._quad({ x: dc.x - dw * 0.6, y: dc.y - 1 * z }, { x: dc.x + dw * 0.6, y: dc.y - 1 * z }, { x: dc.x + dw * 0.6, y: dc.y - dh2 + 1 * z }, { x: dc.x - dw * 0.6, y: dc.y - dh2 + 1 * z }); // glass
      }
      // round attic window centred in each gable-end triangle (adds window variety)
      const gableWin = (a, b, c) => {
        const cx2 = (a.x + b.x + c.x) / 3, cy2 = (a.y + b.y + c.y) / 3 - 2 * z, rr = 2.6 * z;
        ctx.fillStyle = th.trim; ctx.beginPath(); ctx.arc(cx2, cy2, rr + 1.1 * z, 0, 7); ctx.fill();
        ctx.fillStyle = th.glass; ctx.beginPath(); ctx.arc(cx2, cy2, rr, 0, 7); ctx.fill();
        ctx.strokeStyle = th.door; ctx.lineWidth = Math.max(1, z * 0.7); ctx.beginPath(); ctx.moveTo(cx2 - rr, cy2); ctx.lineTo(cx2 + rr, cy2); ctx.moveTo(cx2, cy2 - rr); ctx.lineTo(cx2, cy2 + rr); ctx.stroke();
      };
      gableWin(rW, rN, RL); gableWin(rS, rE, RR);
      // eave shadow band cast on the front wall
      ctx.fillStyle = "rgba(0,0,0,0.14)"; this._quad(rW, rS, up(rS, -2), up(rW, -2));
    } else {
      // HIP roof: shingled courses per slope (AO eave->apex + per-course banding) + bright hip ridges + fascia
      const apex = up(sp((x0 + x1) / 2, (y0 + y1) / 2), wallH + 24);
      const slope = (eL, eR, hex, bands) => {
        for (let k = 0; k < bands; k++) {
          const t0 = k / bands, t1 = (k + 1) / bands;
          const a0 = lerp(eL, apex, t0), b0 = lerp(eR, apex, t0), a1 = lerp(eL, apex, t1), b1 = lerp(eR, apex, t1);
          ctx.fillStyle = hexScale(hex, 0.78 + 0.34 * t0 + (k % 2 ? 0.05 : 0)); // darker at eave, brighter near apex, alternate courses
          this._quad(a0, b0, b1, a1);
        }
        ctx.strokeStyle = "rgba(0,0,0,0.18)"; ctx.lineWidth = Math.max(1, z * 0.7); // course shadow lines
        for (let k = 1; k < bands; k++) { const t = k / bands, p = lerp(eL, apex, t), q = lerp(eR, apex, t); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
      };
      const NB = 8;
      slope(rW, rS, th.roof, NB);   // front-left slope (lightest)
      slope(rS, rE, th.roofR, NB);  // front-right slope
      slope(rE, rN, th.roofE, NB); slope(rN, rW, th.roofE, NB); // back slopes (darkest)
      ctx.strokeStyle = rgbScale(face(th.roof, "top"), 1.2); ctx.lineWidth = Math.max(1.4, 1.8 * z); // bright hip ridges from the apex
      ctx.beginPath(); ctx.moveTo(apex.x, apex.y); ctx.lineTo(rS.x, rS.y); ctx.moveTo(apex.x, apex.y); ctx.lineTo(rW.x, rW.y); ctx.moveTo(apex.x, apex.y); ctx.lineTo(rE.x, rE.y); ctx.stroke();
      ctx.strokeStyle = th.trim; ctx.lineWidth = Math.max(1.5, 1.6 * z); ctx.beginPath(); ctx.moveTo(rW.x, rW.y); ctx.lineTo(rS.x, rS.y); ctx.lineTo(rE.x, rE.y); ctx.stroke();
      if (th.spire) { // temple steeple: a stone belfry tower straddling the apex + a tall tapering spire with a gilded orb (no cross) — sized against the big foot-4 roof so it commands the silhouette
        // belfry tower: two visible faces (lit left, shaded right) like a tiny building
        ctx.fillStyle = th.wall;  ctx.beginPath(); ctx.moveTo(apex.x - 9 * z, apex.y - 26 * z); ctx.lineTo(apex.x, apex.y - 22 * z); ctx.lineTo(apex.x, apex.y + 4 * z); ctx.lineTo(apex.x - 9 * z, apex.y - 0.5 * z); ctx.closePath(); ctx.fill();
        ctx.fillStyle = th.wallR; ctx.beginPath(); ctx.moveTo(apex.x + 9 * z, apex.y - 26 * z); ctx.lineTo(apex.x, apex.y - 22 * z); ctx.lineTo(apex.x, apex.y + 4 * z); ctx.lineTo(apex.x + 9 * z, apex.y - 0.5 * z); ctx.closePath(); ctx.fill();
        // arched bell openings, one per face
        const bellArch = (mx, my) => { ctx.fillStyle = "#12161f"; ctx.beginPath(); ctx.arc(mx, my, 2.6 * z, Math.PI, 0); ctx.lineTo(mx + 2.6 * z, my + 6 * z); ctx.lineTo(mx - 2.6 * z, my + 6 * z); ctx.closePath(); ctx.fill(); };
        bellArch(apex.x - 4.5 * z, apex.y - 16 * z); bellArch(apex.x + 4.5 * z, apex.y - 16 * z);
        ctx.fillStyle = "#e6c64e"; ctx.beginPath(); ctx.arc(apex.x - 4.5 * z, apex.y - 13.5 * z, 1.5 * z, 0, 7); ctx.fill(); // gold bells in the openings
        ctx.beginPath(); ctx.arc(apex.x + 4.5 * z, apex.y - 13.5 * z, 1.5 * z, 0, 7); ctx.fill();
        // belfry cornice
        ctx.fillStyle = th.trim; ctx.beginPath(); ctx.moveTo(apex.x - 10.4 * z, apex.y - 26.5 * z); ctx.lineTo(apex.x, apex.y - 22 * z); ctx.lineTo(apex.x + 10.4 * z, apex.y - 26.5 * z); ctx.lineTo(apex.x + 10.4 * z, apex.y - 29 * z); ctx.lineTo(apex.x, apex.y - 24.5 * z); ctx.lineTo(apex.x - 10.4 * z, apex.y - 29 * z); ctx.closePath(); ctx.fill();
        // tall tapering slate spire
        ctx.strokeStyle = "rgba(0,0,0,0.3)"; ctx.lineWidth = Math.max(1, z);
        ctx.beginPath(); ctx.moveTo(apex.x - 9.6 * z, apex.y - 28 * z); ctx.lineTo(apex.x, apex.y - 62 * z); ctx.lineTo(apex.x + 9.6 * z, apex.y - 28 * z); ctx.closePath();
        ctx.fillStyle = th.roof; ctx.fill(); ctx.stroke();
        ctx.fillStyle = hexScale(th.roof, 1.3); ctx.beginPath(); ctx.moveTo(apex.x - 9.6 * z, apex.y - 28 * z); ctx.lineTo(apex.x, apex.y - 62 * z); ctx.lineTo(apex.x - 1 * z, apex.y - 28 * z); ctx.closePath(); ctx.fill(); // sunlit spire face
        // gilded orb finial at the tip
        ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.beginPath(); ctx.arc(apex.x, apex.y - 65 * z, 3 * z, 0, 7); ctx.stroke(); // dark ring so the gold reads at distance
        ctx.fillStyle = "#e6c64e"; ctx.beginPath(); ctx.arc(apex.x, apex.y - 65 * z, 3 * z, 0, 7); ctx.fill();
        ctx.fillStyle = "#fff2c0"; ctx.beginPath(); ctx.arc(apex.x - 1 * z, apex.y - 66 * z, 1.1 * z, 0, 7); ctx.fill(); // highlight
      }
    }
    // decorative corner finials (capped posts at the front roof corners; sit on the parapet if flat)
    if (th.finial) for (const c of [rW, rS, rE]) {
      const fb = th.flat ? up(c, ph) : c;
      ctx.fillStyle = th.post; ctx.fillRect(fb.x - 1.6 * z, fb.y - 10 * z, 3.2 * z, 10 * z);
      ctx.fillStyle = th.finial; ctx.beginPath(); ctx.arc(fb.x, fb.y - 10.5 * z, 2.2 * z, 0, 7); ctx.fill();
    }
    // chimney (homes only; flat-roofed shops don't get one — and the temple's apex carries the spire instead)
    if (!th.flat && !th.spire) { const cb = up(sp(x0 + 0.2, y0 + 0.2), wallH + 6); ctx.fillStyle = th.base; ctx.fillRect(cb.x - 2.4 * z, cb.y - 4 * z, 5 * z, 13 * z); ctx.fillStyle = th.roofE; ctx.fillRect(cb.x - 3 * z, cb.y - 5 * z, 6.2 * z, 2.4 * z); }
    // accents
    if (th.flowers) { const fb = up(sp(x0 + 0.47, y1 + 0.5), 9); ctx.fillStyle = "#6a4a28"; ctx.fillRect(fb.x - 6 * z, fb.y, 12 * z, 3 * z); for (let i = 0; i < 4; i++) { ctx.fillStyle = ["#e0506a", "#f0c84a", "#d23b8a", "#fff"][i]; ctx.beginPath(); ctx.arc(fb.x - 4.5 * z + i * 3 * z, fb.y - 1 * z, 1.5 * z, 0, 7); ctx.fill(); } }
    // shop sign — a board mounted FLAT on the wall above the door (perspective-correct), with a label
    if (th.sign) {
      const sb = doorH + 15, st = doorH + 27;
      const sL = dh(-0.92, 0), sR = dh(0.92, 0);
      const b0 = up(sL, sb), b1 = up(sR, sb), q0 = up(sL, st), q1 = up(sR, st);
      ctx.fillStyle = "#2a1d11"; this._quad(lerp(b0, b1, -0.05), lerp(b0, b1, 1.05), lerp(q0, q1, 1.05), lerp(q0, q1, -0.05)); // frame
      ctx.fillStyle = "#ece0c4"; this._quad(b0, b1, q1, q0); // cream board
      const label = { bank: "BANK", store: "SHOP", armory: "ARMS", apothecary: "POTIONS", church: "TEMPLE" }[th.sign] || "SHOP";
      // draw the label SHEARED into the board parallelogram so it slants with the wall (top-left=q0)
      const ux = q1.x - q0.x, uy = q1.y - q0.y, dvx = b0.x - q0.x, dvy = b0.y - q0.y;
      const Wpx = Math.hypot(ux, uy) || 1, Hpx = Math.hypot(dvx, dvy) || 1;
      ctx.save();
      ctx.transform(ux / Wpx, uy / Wpx, dvx / Hpx, dvy / Hpx, q0.x, q0.y); // board-local: x→right along wall, y→down
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#3a2a16";
      let fs = Hpx * 0.66; ctx.font = `bold ${fs}px Cinzel, serif`;
      const tw = ctx.measureText(label).width;
      if (tw > Wpx * 0.86) { fs = fs * Wpx * 0.86 / tw; ctx.font = `bold ${fs}px Cinzel, serif`; }
      ctx.fillText(label, Wpx / 2, Hpx / 2);
      ctx.restore(); ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
    }
  }

  _shopSign(ctx, z, p, kind) { // a hanging signboard above a shop door
    ctx.fillStyle = "#2a1d11"; ctx.fillRect(p.x - 10 * z, p.y - 8 * z, 20 * z, 13 * z);
    ctx.fillStyle = "#5a4028"; ctx.fillRect(p.x - 8.5 * z, p.y - 6.5 * z, 17 * z, 10 * z);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (kind === "bank") { ctx.fillStyle = "#e6c64e"; ctx.font = `bold ${8 * z}px Cinzel, serif`; ctx.fillText("$", p.x, p.y - 0.5 * z); }
    else if (kind === "store") { ctx.fillStyle = "#caa15a"; ctx.fillRect(p.x - 4 * z, p.y - 2.5 * z, 8 * z, 6 * z); ctx.fillStyle = "#8a6a3a"; ctx.fillRect(p.x - 4 * z, p.y - 2.5 * z, 8 * z, 1.6 * z); }
    else if (kind === "armory") { ctx.strokeStyle = "#d2d6da"; ctx.lineWidth = Math.max(1.5, 1.7 * z); ctx.beginPath(); ctx.moveTo(p.x - 4 * z, p.y + 3 * z); ctx.lineTo(p.x + 4 * z, p.y - 4 * z); ctx.moveTo(p.x + 4 * z, p.y + 3 * z); ctx.lineTo(p.x - 4 * z, p.y - 4 * z); ctx.stroke(); }
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
  }

  _player(cx, cy, z, pl) {
    // EXPERIMENT: rigged voxel character (body only for now — gear + held tools come next).
    {
      const AA = pl.appearance || DEFAULT_LOOK;
      const mnt = pl.mount ? 6 * z : 0;
      if (pl.mount) this._steed(cx, cy, z, pl.mount, pl.moving ? pl.animT : 0);
      this._shadow(cx, cy, z, 7);
      // 8-DIRECTION facing from actual movement (velocity for remotes, move-target for the local
      // player); holds the last direction when idle so the character keeps facing where it walked.
      let mvx = 0, mvy = 0;
      if (typeof pl.vx === "number" && (pl.vx || pl.vy)) { mvx = pl.vx; mvy = pl.vy; }
      else if (pl.moving && typeof pl.tx === "number") { mvx = pl.tx - pl.gx; mvy = pl.ty - pl.gy; }
      let dir;
      if (pl.moving && (Math.abs(mvx) + Math.abs(mvy) > 0.001)) {
        const idx = ((Math.round(Math.atan2(mvy, mvx) / (Math.PI / 4)) % 8) + 8) % 8; // world 8-dir
        dir = (idx + 2) & 7;                                                          // -> voxel facing
        pl._vdir = dir;
      } else if (pl.swingT > 0) {
        if (pl._ft) {                                                                 // exact tile of the tapped resource -> face it in full 8-dir (incl. 45° diagonals)
          const idx = ((Math.round(Math.atan2(pl._ft.y - pl.gy, pl._ft.x - pl.gx) / (Math.PI / 4)) % 8) + 8) % 8;
          dir = (idx + 2) & 7;
        } else {
          dir = [4, 6, 2, 0][(pl.facing | 0) & 3];                                    // remotes (no target tile): fall back to 4-dir facing
        }
        pl._vdir = dir;
      } else {
        dir = (pl._vdir != null) ? pl._vdir : [4, 6, 2, 0][(pl.facing | 0) & 3];      // idle: hold last, else face camera
      }
      const phase = pl.moving ? (pl.animT * 1.4) % 1 : -1;
      const attack = (pl.swingT > 0 && pl.swingMax) ? Math.max(0, Math.min(1, 1 - pl.swingT / pl.swingMax)) : 0;
      const heldTool = pl.equip && pl.equip.kind !== "item" ? pl.equip.tool : null;
      const rr = drawRiggedPlayer(this.ctx, cx, cy - mnt, z * 2.4, dir, phase, { skin: AA.skin, hair: AA.hair, shirt: AA.shirt, pants: AA.pants }, attack, { helmet: pl.helmetTier || 0, body: pl.bodyTier || 0, legs: pl.legsTier || 0, weapon: pl.weaponTier || 0, tool: heldTool, toolTier: (pl.equip && pl.equip.tier) || pl.pickTier || 0 });
      if (heldTool === "rod" && rr && rr.rodTip) { this._rodTip = rr.rodTip; this._rodTipFor = pl; } // fishing line attaches to the actual rigged rod tip
      return;
    }
    const A = pl.appearance || DEFAULT_LOOK;
    const skin = A.skin || DEFAULT_LOOK.skin;
    const shirt = A.shirt || DEFAULT_LOOK.shirt;
    const pants = A.pants || DEFAULT_LOOK.pants;
    const sleeve = hexShade(shirt, 0.88);
    const mount = pl.mount ? 6 * z : 0; // ride height: lift the rider onto the steed
    if (pl.mount) this._steed(cx, cy, z, pl.mount, pl.moving ? pl.animT : 0);
    const bob = pl.moving ? Math.abs(Math.sin(pl.animT * 9)) * 2 * z : 0;
    this._shadow(cx, cy, z, 7);
    const by = cy - bob - mount;
    this.box(cx, by, z, 9, pants, 0.34, true);          // trousers
    // textured leg armour is drawn UNDER the shirt/body so it sits below the normal torso
    // (its waist belt was poking over the shirt when no chest armour was worn)
    if ((pl.legsTier || 0) > 0 && legsTexReady(pl.legsTier)) this._legsCube(cx, by, z, pl.facing, pl.legsTier);
    this.box(cx, by - 9 * z, z, 7, shirt, 0.34, true);  // shirt (covers the leg armour's top belt)
    this._armor(cx, by, z, pl.bodyTier || 0, pl.legsTier || 0, pl.facing); // worn chestplate + leggings (each by its tier; helmet drawn after the head)

    // voxel arms swing as opposite-phase pendulums while walking; the right arm
    // lifts and snaps forward during a tool/weapon swing. Arms nudge toward the
    // facing side so they sit on the body when turned left/right.
    const walkSw = pl.moving ? Math.sin(pl.animT * 9) * 4 * z : 0;
    const fx = pl.facing === 2 ? 2 * z : pl.facing === 1 ? -2 * z : 0;
    const side = (pl.facing === 1 || pl.facing === 0) ? -1 : 1; // hold the tool on the arm pointing the way you walk (iso screen-x: W & S go screen-left, E & N go screen-right)
    const ax = 8.5 * z;
    let rLift = -walkSw, swinging = false;
    if (pl.swingT > 0 && pl.swingMax) { // mid-swing: the active arm rises with the strike
      const p = 1 - pl.swingT / pl.swingMax;
      rLift = -Math.sin(p * Math.PI) * 7 * z - 2 * z;
      swinging = true;
    }
    // the ACTIVE arm (on the facing side) carries the swing/walk bob the held item follows; the OTHER arm
    // does the opposite-phase walk bob. This keeps the item glued to its hand in EVERY facing (incl. walking west).
    const activeBob = rLift, leftBob = side === 1 ? walkSw : activeBob, rightBob = side === 1 ? activeBob : walkSw;
    // armour covers the arms too: armoured sleeves (tier colour); the hands stick out a bit
    // (lower + outward) so they read as hands, with a darker bracer at the wrist when armoured
    const armored = pl.bodyTier > 0;
    const armCol = armored ? (["#b87333", "#8f959c", "#aeb8c4"][pl.bodyTier - 1] || "#aeb8c4") : sleeve;       // armoured sleeve metal
    const brac   = armored ? (["#8a5526", "#6f767d", "#71808e"][pl.bodyTier - 1] || "#71808e") : sleeve;       // darker bracer/gauntlet
    const pauld  = armored ? (["#d8a24a", "#cdd2d8", "#d8b24a"][pl.bodyTier - 1] || "#d8b24a") : null;         // gold/steel pauldron cap
    const handCol = armored ? brac : skin;                                                                     // gauntlets when armoured, else bare hands
    const handOut = 1.7 * z, handDrop = 2.6 * z;
    // when armour tiles are loaded, texture the sleeves with the armour's side tile so the arms
    // are decorated (brushed steel + gold trim + rivets) to MATCH the chestplate/helmet.
    const armTex = armored && bodyTexReady(pl.bodyTier) ? BODY_TEX[pl.bodyTier].side : null;
    const sleeve3 = (px, py) => { if (armTex) this._texBox(px, py, z, 0.12, 10, armTex); else this.box(px, py, z, 10, armCol, 0.12, true); };
    sleeve3(cx - ax + fx, by - 2 * z + leftBob);                                                        // left sleeve (no pauldron — read too bulky)
    this.box(cx - ax - handOut + fx, by - 2 * z + leftBob + handDrop, z, 3.4, handCol, 0.12, true);   // left hand / gauntlet
    sleeve3(cx + ax + fx, by - 2 * z + rightBob);                                                      // right sleeve
    this.box(cx + ax + handOut + fx, by - 2 * z + rightBob + handDrop, z, 3.4, handCol, 0.12, true);   // right hand / gauntlet
    if (pl.helmetTier > 0 && helmTexReady(pl.helmetTier)) {
      this._helmetCube(cx, by, z, pl.facing, pl.helmetTier);  // AI-textured CUBE helmet (a real cube; covers head/face/hair)
    } else {
      this.box(cx, by - 16 * z, z, 7, pl.helmetTier > 0 ? (GEAR_PAL[pl.helmetTier] || GEAR_PAL[2])[0] : skin, 0.34, true); // head — metal under a helmet so no skin shows around the dome
      if (!(pl.helmetTier > 0)) this._hair(cx, by, z, A.hairStyle, A.hair || DEFAULT_LOOK.hair); // a helmet covers the hair
      this._face(cx, by, z, pl.facing);
      if (pl.helmetTier > 0) this._helmet(cx, by, z, pl.helmetTier, pl.facing); // fallback procedural helmet until textures load
    }

    // ---- held tool / item, glued to the ACTIVE hand (the swing animates whatever is EQUIPPED, and the
    // item rides that hand's bob in every facing so it never detaches while walking) ----
    const hx = cx + side * (ax + handOut) + fx, hy = by - 2.5 * z + activeBob + handDrop;
    const ang = swinging ? (-1.1 + Math.sin((1 - pl.swingT / pl.swingMax) * Math.PI) * 2.0) : 0.5; // wind-up->strike, else resting
    const heldTool = pl.equip && pl.equip.kind !== "item" ? pl.equip.tool : null;
    const drawHeld = () => {
      if (pl.equip && pl.equip.kind === "item") this._heldItem(hx, hy, z, pl.equip.color);
      else if ((!heldTool || heldTool === "hand") && pl.weaponTier > 0) this._sword(hx, hy, z, pl.weaponTier, ang); // sword stays out while swinging
      else if (heldTool && heldTool !== "hand") this._heldTool(hx, hy, z, heldTool, ang, (pl.equip && pl.equip.tier) || pl.pickTier); // tool stays in hand; pick head tinted by the HELD tier
      else if (swinging) { const jab = Math.sin((1 - pl.swingT / pl.swingMax) * Math.PI) * 6 * z; this.box(hx + jab, hy - 1 * z, z, 4.4, skin, 0.12, true); } // bare-hand attack: the fist JABS outward at the strike so the punch is visible (mirror handles L/R; was nothing drawn)
    };
    if (side === -1) { const c2 = this.ctx; c2.save(); c2.translate(hx, hy); c2.scale(-1, 1); c2.translate(-hx, -hy); drawHeld(); c2.restore(); } // held in the LEFT hand (facing west/up) -> mirror so the tool faces the right way
    else drawHeld();
    if (heldTool === "rod") { // record the rod TIP (same transform _heldTool applies: rotate(ang), shaft to (1.5z,-19z), side mirror) so the fishing line starts exactly there
      const tx = 1.5 * z * Math.cos(ang) + 19 * z * Math.sin(ang), ty = 1.5 * z * Math.sin(ang) - 19 * z * Math.cos(ang);
      this._rodTip = { x: hx + side * tx, y: hy + ty }; this._rodTipFor = pl;
    }
  }

  // hairstyle on top of the head (head sits at by-16z, ~7 tall, crown near by-23z)
  _hair(cx, by, z, style, color) {
    if (style === "bald") return;
    if (style === "mohawk") { this.box(cx, by - 24 * z, z, 5, color, 0.16, true); return; }
    this.box(cx, by - 23 * z, z, 3, color, 0.34, true); // base cap (also "short")
    if (style === "long") {
      this.box(cx - 5 * z, by - 17 * z, z, 6, color, 0.12, true);
      this.box(cx + 5 * z, by - 17 * z, z, 6, color, 0.12, true);
    } else if (style === "ponytail") {
      this.box(cx, by - 19 * z, z, 6, color, 0.1, true);
    } else if (style === "spiky") {
      this.box(cx - 2.2 * z, by - 25 * z, z, 2, color, 0.1, true);
      this.box(cx + 2.2 * z, by - 25 * z, z, 2, color, 0.1, true);
    }
  }

  // worn armour overlay on the torso, unique per tier (bronze / iron / steel)
  // worn chestplate + leggings — now data-driven (COSMETICS.body / .legs), tier-coloured via _cosmetic
  _armor(cx, by, z, bodyTier, legsTier, facing = 0) {
    if (legsTier > 0 && !legsTexReady(legsTier)) this._cosmetic(cx, by, z, COSMETICS.legs, legsTier); // textured legs cube is drawn earlier (under the shirt); this is the procedural fallback
    if (bodyTier > 0) {
      if (bodyTexReady(bodyTier)) { this._bodyCube(cx, by, z, facing, bodyTier); return; } // AI textured-cube chestplate
      this._cosmetic(cx, by, z, COSMETICS.body, bodyTier);
      const ctx = this.ctx, pal = GEAR_PAL[bodyTier] || GEAR_PAL[2];
      ctx.strokeStyle = pal[1]; ctx.lineWidth = Math.max(1, z);
      ctx.beginPath(); ctx.moveTo(cx, by - 14 * z); ctx.lineTo(cx, by - 4 * z); ctx.stroke(); // centre seam detail
      if (bodyTier === 3) { ctx.fillStyle = pal[2]; ctx.fillRect(cx - 1.4 * z, by - 11 * z, 2.8 * z, 2.8 * z); } // steel rivet
    }
  }
  // worn helmet — a knight's great-helm: an enclosing metal shell over the head with a GRILLED
  // visor (a dark opening crossed by vertical bars, the eyes glinting through). Steel gets a crest.
  // `facing` lines the visor up with the front-facing quadrant where _face draws the eyes.
  _helmet(cx, by, z, tier, facing) {
    const pal = GEAR_PAL[tier] || GEAR_PAL[2], base = pal[0], dark = pal[1], lite = pal[2], ctx = this.ctx;
    const C = this.helmetCfg || DEFAULT_HELMET_CFG;            // live-tunable via cosmetic-editor.html (r.helmetCfg)
    if (C.dome && C.dome.on) this._dome(cx, by - C.dome.baseY * z, z, C.dome.rxu, C.dome.ryu, base); // rounded crown
    if (C.neck && C.neck.on) { const ny = by - C.neck.y * z, hw = C.neck.halfW * z; ctx.strokeStyle = dark; ctx.lineWidth = Math.max(2, z * 1.1); ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(cx - hw, ny - 1 * z); ctx.lineTo(cx, ny + 1.6 * z); ctx.lineTo(cx + hw, ny - 1 * z); ctx.stroke(); } // iso "V" collar below the head
    if (facing === 1 || facing === 3) {                         // facing away -> back of the helm: a centre seam ridge
      ctx.strokeStyle = dark; ctx.lineWidth = Math.max(1.2, z * 0.6); ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(cx, by - 23 * z); ctx.lineTo(cx, by - 16.5 * z); ctx.stroke();
    } else {                                                    // facing the camera -> sleek great-helm with a clean T-shaped visor
      const V = C.visor, dir = facing === 2 ? 1 : -1, fx = cx + dir * V.fxOff * z, vw = V.vw * z;
      const slit = hexScale(base, 0.14);                         // near-black recessed visor
      ctx.fillStyle = hexScale(base, 1.14); ctx.fillRect(fx - vw, by - V.browY * z, vw * 2, 0.8 * z);   // subtle steel brow highlight (not stark white)
      ctx.fillStyle = slit;                 ctx.fillRect(fx - vw, by - V.slitY * z, vw * 2, V.slitH * z); // horizontal EYE SLIT (top bar of the T)
      ctx.fillStyle = slit;                 ctx.fillRect(fx - 0.8 * z, by - (V.slitY - V.slitH) * z, 1.6 * z, 3.6 * z); // vertical breathing slit (stem of the T)
      ctx.fillStyle = "rgba(228,238,244,0.6)"; ctx.fillRect(fx - 2.1 * z, by - V.eyeY * z, 1.3 * z, 0.9 * z); ctx.fillRect(fx + 0.8 * z, by - V.eyeY * z, 1.3 * z, 0.9 * z); // faint eye glints
    }
    if (tier === 3 && C.crest && C.crest.on) { ctx.fillStyle = lite; ctx.beginPath(); ctx.moveTo(cx, by - 27.5 * z); ctx.lineTo(cx + 1.7 * z, by - 24 * z); ctx.lineTo(cx - 1.7 * z, by - 24 * z); ctx.closePath(); ctx.fill(); } // steel crest
  }

  // wielded sword, unique per tier (bronze / iron / steel)
  _sword(ox, oy, z, tier, angle) {
    const ctx = this.ctx;
    const blade = ["#c89058", "#8b9299", "#dfe4e8"][tier - 1] || "#8b9299"; // iron darker than steel (steel near-white)
    const guard = tier >= 3 ? "#b8c0c8" : tier === 2 ? "#6f767d" : "#8a6038";
    const len = (13 + tier * 4) * z;
    ctx.save(); ctx.translate(ox, oy); ctx.rotate(angle);
    ctx.fillStyle = "#5a3e22"; ctx.fillRect(-1.4 * z, -4 * z, 2.8 * z, 5 * z);  // grip
    ctx.fillStyle = guard; ctx.fillRect(-4.5 * z, -5.5 * z, 9 * z, 2 * z);       // crossguard
    ctx.fillStyle = blade;
    ctx.beginPath();
    ctx.moveTo(-1.8 * z, -5 * z); ctx.lineTo(1.8 * z, -5 * z);
    ctx.lineTo(1.3 * z, -5 * z - len); ctx.lineTo(0, -5 * z - len - 2.5 * z); ctx.lineTo(-1.3 * z, -5 * z - len);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.45)"; ctx.fillRect(-0.5 * z, -5 * z - len, 1 * z, len * 0.7); // shine
    ctx.restore();
  }

  // RuneScape-style hit splat: an irregular spiky "splatter" blob (fixed shape, dark outline)
  _hitsplat(cx, cy, rx, ry, color) {
    const ctx = this.ctx;
    const R = [1.0, 0.5, 0.92, 0.45, 1.0, 0.52, 0.88, 0.47, 1.0, 0.46, 0.94, 0.5]; // 12 pts: spike/dip
    const path = (sc) => { ctx.beginPath(); for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2 - Math.PI / 2, r = R[i] * sc; const x = cx + Math.cos(a) * rx * r, py = cy + Math.sin(a) * ry * r; i ? ctx.lineTo(x, py) : ctx.moveTo(x, py); } ctx.closePath(); };
    ctx.fillStyle = "rgba(18,7,5,0.55)"; path(1.14); ctx.fill(); // dark outline
    ctx.fillStyle = color; path(1.0); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.18)"; path(0.5); ctx.fill(); // subtle highlight core
  }

  _roundRect(x, y, w, h, r) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // floating speech bubble above a player's head (recent chat message)
  _chatBubble(cx, cy, z, env, name) {
    if (!env.chatBubbles || !name) return;
    const b = env.chatBubbles.get(name);
    if (!b || b.until <= env.tNow) return;
    const ctx = this.ctx;
    const text = b.text.length > 48 ? b.text.slice(0, 46) + "…" : b.text;
    ctx.font = `${Math.max(10, 11 * z)}px Cinzel, serif`;
    const tw = ctx.measureText(text).width;
    const pad = 6 * z, bw = tw + pad * 2, bh = 16 * z;
    const bx = cx - bw / 2, by = cy - 50 * z;
    ctx.fillStyle = "rgba(248,250,244,0.96)";
    this._roundRect(bx, by, bw, bh, 5 * z); ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx - 4 * z, by + bh - 1); ctx.lineTo(cx + 4 * z, by + bh - 1); ctx.lineTo(cx, by + bh + 5 * z); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#1b2017"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, cx, by + bh / 2);
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
  }

  // trunk + canopy of a tree (no shadow), shared by the upright prop and the topple FX.
  // pal (optional) tints the canopy/trunk for a biome (snow = white, wilderness = dark).
  _treeShape(cx, cy, z, v, pal) {
    const trunkH = [18, 22, 16][v];
    this.box(cx, cy, z, trunkH, pal ? pal.trunk : "#6b4a2a", 0.3, true);
    const ty = cy - trunkH * z;
    const g1 = pal ? pal.g1 : ["#54b441", "#46963a", "#5cba48"][v];
    const g2 = pal ? pal.g2 : ["#63c850", "#54ad44", "#69cf58"][v];
    const tip = pal ? pal.tip : "#6fce58";
    if (v === 1) {
      this.box(cx, ty, z, 12, g1, 0.62, true);
      this.box(cx, ty - 9 * z, z, 11, g2, 0.5, true);
      this.box(cx, ty - 18 * z, z, 9, g1, 0.36, true);
      this.box(cx - 1 * z, ty - 25 * z, z, 6, tip, 0.22, true);
    } else if (v === 2) {
      this.box(cx, ty, z, 11, g1, 0.92, true);
      this.box(cx - 8 * z, ty - 4 * z, z, 9, g2, 0.48, true);
      this.box(cx + 8 * z, ty - 4 * z, z, 9, g1, 0.48, true);
      this.box(cx, ty - 10 * z, z, 9, g2, 0.66, true);
    } else {
      this.box(cx, ty, z, 13, g1, 0.78, true);
      this.box(cx - 6 * z, ty - 5 * z, z, 10, g2, 0.48, true);
      this.box(cx + 6 * z, ty - 5 * z, z, 10, g1, 0.48, true);
      this.box(cx, ty - 12 * z, z, 10, g2, 0.54, true);
      this.box(cx - 2 * z, ty - 20 * z, z, 6, tip, 0.3, true);
    }
  }

  // snow-laden spruce — soft stacked bough layers (drooping ellipses), snow heaped on top
  _pineShape(cx, cy, z, v, gx, gy) {
    const ctx = this.ctx, s = 0.85 + hash2(gx, gy, 41) * 0.45;
    this._shadow(cx, cy, z, 6 * s);
    const trunkH = (5 + (v % 2) * 2) * s;
    this.box(cx, cy, z, trunkH, "#4a3526", 0.16, true);                       // slim trunk
    let ty = cy - trunkH * z - 2 * z;
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
      const t = i / (tiers - 1);
      const rw = (17 - t * 13) * s * z, rh = rw * 0.42;                       // bough radius, tapering up
      ctx.fillStyle = "#234a30";                                              // shaded under-bough
      ctx.beginPath(); ctx.ellipse(cx, ty + rh * 0.4, rw, rh, 0, 0, 7); ctx.fill();
      ctx.fillStyle = i % 2 ? "#357149" : "#2c5e3c";                          // green needles
      ctx.beginPath(); ctx.ellipse(cx, ty, rw, rh, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#eef6fc";                                             // snow heaped on the bough
      ctx.beginPath(); ctx.ellipse(cx, ty - rh * 0.45, rw * 0.86, rh * 0.72, 0, 0, 7); ctx.fill();
      ty -= 6.5 * s * z;
    }
    ctx.fillStyle = "#f6fbff"; ctx.beginPath(); ctx.ellipse(cx, ty + 2 * z, 5 * s * z, 4 * s * z, 0, 0, 7); ctx.fill(); // snowy peak
  }

  // twisted dark-forest tree — leaning trunk, sparse irregular dark canopy, a dead branch
  _gnarledShape(cx, cy, z, v, gx, gy) {
    const s = 0.85 + hash2(gx, gy, 43) * 0.5;
    const lean = (hash2(gx, gy, 47) - 0.5) * 7 * z;
    const trunkH = (15 + (v % 3) * 5) * s;
    this.box(cx, cy, z, trunkH, "#34261a", 0.26, true);
    this.box(cx - 5 * z, cy - trunkH * 0.55 * z, z, 5 * s, "#2c2018", 0.1, true); // dead side branch
    const ty = cy - trunkH * z;
    this.box(cx + lean, ty, z, 9 * s, "#1e3a22", 0.6 * s, true);
    this.box(cx + lean - 6 * z, ty - 3 * z, z, 7 * s, "#284a2b", 0.4 * s, true);
    this.box(cx + lean + 6 * z, ty - 5 * z, z, 7 * s, "#22401f", 0.4 * s, true);
    this.box(cx + lean, ty - 9 * z, z, 7 * s, "#2e5230", 0.42 * s, true);
  }

  // ---- per-biome ground detail (sparse, deterministic per tile) ----
  _snowDetail(cx, cy, z, gx, gy) {
    const h = hash2(gx, gy, 19), ctx = this.ctx;
    if (h > 0.72) { ctx.fillStyle = "rgba(255,255,255,0.95)"; ctx.fillRect(cx + (hash2(gx, gy, 23) - 0.5) * 16 * z, cy + (hash2(gx, gy, 29) - 0.5) * 8 * z, 1.5 * z, 1.5 * z); } // sparkle
    else if (h > 0.58) this.box(cx + (h - 0.6) * 30 * z, cy, z, 2, "#f8fbfd", 0.16, true); // snow mound
  }
  _wildDetail(cx, cy, z, gx, gy) {
    const h = hash2(gx, gy, 21), ctx = this.ctx;
    if (h > 0.6) { ctx.strokeStyle = "#1f3a22"; ctx.lineWidth = Math.max(1, 1.1 * z); ctx.lineCap = "round"; const ox = (hash2(gx, gy, 27) - 0.5) * 14 * z; for (let i = 0; i < 3; i++) { const a = -Math.PI / 2 + (i - 1) * 0.5; ctx.beginPath(); ctx.moveTo(cx + ox, cy); ctx.lineTo(cx + ox + Math.cos(a) * 5 * z, cy + Math.sin(a) * 6 * z); ctx.stroke(); } } // dark fern
    else if (h > 0.5) { ctx.fillStyle = "rgba(150,170,120,0.45)"; ctx.fillRect(cx + (h - 0.55) * 30 * z, cy, 1.4 * z, 1.4 * z); }
  }
  _emberDetail(cx, cy, z, gx, gy) {
    const h = hash2(gx, gy, 25), ctx = this.ctx;
    if (h > 0.66) { ctx.strokeStyle = "rgba(255,110,30,0.55)"; ctx.lineWidth = Math.max(1, z); ctx.beginPath(); ctx.moveTo(cx - 6 * z, cy); ctx.lineTo(cx + 2 * z, cy + 2 * z); ctx.lineTo(cx + 7 * z, cy - 1 * z); ctx.stroke(); } // glowing crack
    else if (h > 0.54) { ctx.fillStyle = "rgba(255,150,40,0.7)"; ctx.fillRect(cx + (hash2(gx, gy, 31) - 0.5) * 14 * z, cy, 1.5 * z, 1.5 * z); } // ember
  }
  _sandDetail(cx, cy, z, gx, gy) {
    const h = hash2(gx, gy, 17), ctx = this.ctx;
    if (h > 0.74) { ctx.fillStyle = "rgba(120,100,70,0.5)"; ctx.fillRect(cx + (hash2(gx, gy, 33) - 0.5) * 16 * z, cy + (hash2(gx, gy, 37) - 0.5) * 8 * z, 1.7 * z, 1.7 * z); } // pebble
    else if (h > 0.6) { ctx.strokeStyle = "rgba(210,190,150,0.55)"; ctx.lineWidth = Math.max(1, z); ctx.beginPath(); ctx.moveTo(cx - 8 * z, cy); ctx.lineTo(cx + 8 * z, cy - 2 * z); ctx.stroke(); } // sand ripple
  }
  // a dark-blue fish silhouette swimming a slow loop, drawn semi-transparent so it reads as
  // being UNDER the water surface (deterministic per tile)
  _waterFish(cx, cy, z, gx, gy, wave) {
    const h = hash2(gx, gy, 91);
    if (h > 0.32) return;                                  // ~1/3 of open-water tiles have a fish
    const ctx = this.ctx, ph = h * 39.0, sp = 0.45 + h * 0.5;
    const ang = wave * sp + ph;
    const fx = cx + Math.cos(ang) * 9 * z, fy = cy + 4 * z + Math.sin(ang) * 4.5 * z; // elliptical path
    const dir = -Math.sin(ang) >= 0 ? 1 : -1;             // face the way it's swimming
    const wig = Math.sin(wave * 8 + ph) * 1.3 * z;        // tail wiggle
    ctx.save();
    ctx.globalAlpha = 0.5;                                // submerged: the water dims/blends it
    ctx.fillStyle = ["#16335f", "#1b3a66", "#142c54"][Math.floor(h * 997) % 3]; // dark blue, seen through the water
    ctx.beginPath(); ctx.moveTo(fx - dir * 2.6 * z, fy); ctx.lineTo(fx - dir * 5.4 * z, fy - 1.9 * z + wig); ctx.lineTo(fx - dir * 5.4 * z, fy + 1.9 * z + wig); ctx.closePath(); ctx.fill(); // tail
    ctx.beginPath(); ctx.ellipse(fx, fy, 3.3 * z, 1.8 * z, 0, 0, 7); ctx.fill(); // body
    ctx.restore();
  }

  // varied lava: bright molten pools vs cooling crust w/ glowing cracks + rising embers
  _lavaTile(cx, cy, z, gx, gy, wave) {
    const ctx = this.ctx, h = hash2(gx, gy, 7);
    this.flat(cx, cy + 3 * z, z, "#360c05", null, 1); // dark crust base
    const glow = 0.5 + 0.5 * Math.sin(wave * 2 + gx * 0.8 + gy * 0.6 + h * 6.28);
    if (h > 0.42) { // molten pool
      this.flat(cx, cy + 1.7 * z, z, glow > 0.5 ? "#ff9a36" : "#ec6418", null, 1);
      this.flat(cx, cy + 0.9 * z, z, glow > 0.66 ? "#ffe27a" : "#ff8a2a", null, 0.5); // hot core
    } else { // cooling crust w/ glowing cracks
      this.flat(cx, cy + 2.3 * z, z, "#561f10", null, 1);
      ctx.strokeStyle = `rgba(255,${(120 + glow * 110) | 0},40,${(0.4 + glow * 0.4).toFixed(2)})`;
      ctx.lineWidth = Math.max(1, 1.3 * z); ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(cx - 13 * z, cy - z); ctx.lineTo(cx - 3 * z, cy + 2 * z); ctx.lineTo(cx + 7 * z, cy - 2 * z); ctx.lineTo(cx + 13 * z, cy + z); ctx.stroke();
    }
    if (h > 0.82) { // rising ember
      const t = (wave * 0.5 + h) % 1;
      ctx.globalAlpha = 0.8 * (1 - t); ctx.fillStyle = "#ffd24a";
      ctx.beginPath(); ctx.arc(cx + (h - 0.82) * 40 * z - 4 * z, cy - t * 18 * z, 1.4 * z, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // ---- biome flora ----
  _cactus(cx, cy, z, v) {
    this._shadow(cx, cy, z, 7);
    this.box(cx, cy, z, 18 + (v % 2) * 6, "#3f8a3a", 0.4, true);          // trunk
    this.box(cx, cy - (12 + v) * z, z, 4, "#4fa047", 0.36, true);         // lit upper segment
    if (v !== 2) { this.box(cx - 6 * z, cy - 6 * z, z, 8, "#3f8a3a", 0.3, true); this.box(cx - 6 * z, cy - 13 * z, z, 4, "#4fa047", 0.3, true); } // left arm
    if (v !== 1) { this.box(cx + 6 * z, cy - 9 * z, z, 7, "#46963f", 0.3, true); this.box(cx + 6 * z, cy - 15 * z, z, 4, "#4fa047", 0.28, true); } // right arm
    if (v === 0) { const ctx = this.ctx; ctx.fillStyle = "#e8c0d8"; ctx.beginPath(); ctx.arc(cx, cy - 21 * z, 2 * z, 0, 7); ctx.fill(); } // bloom
  }
  _deadbush(cx, cy, z) {
    this._shadow(cx, cy, z, 5);
    const ctx = this.ctx; ctx.strokeStyle = "#7a5a36"; ctx.lineWidth = Math.max(1, 1.3 * z); ctx.lineCap = "round";
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i - 2) * 0.5; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * 7 * z, cy + Math.sin(a) * 9 * z); ctx.stroke(); }
  }
  _mushroom(cx, cy, z, v) {
    this._shadow(cx, cy, z, 5);
    this.box(cx, cy, z, 6, "#e6ddc8", 0.22, true);                        // pale stem
    this.box(cx, cy - 6 * z, z, 4, v === 0 ? "#c0392b" : "#7a4a86", 0.42, true); // red / purple cap
    const ctx = this.ctx; ctx.fillStyle = "rgba(245,240,228,0.9)";        // spots
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(cx + (i - 1) * 3 * z, cy - 9 * z, 1.1 * z, 0, 7); ctx.fill(); }
  }
  _deadtree(cx, cy, z) {
    this._shadow(cx, cy, z, 8);
    this.box(cx, cy, z, 22, "#2c241e", 0.28, true);                       // charred trunk
    this.box(cx - 5 * z, cy - 14 * z, z, 7, "#372c24", 0.16, true);       // bare branches
    this.box(cx + 5 * z, cy - 18 * z, z, 6, "#372c24", 0.16, true);
    this.box(cx, cy - 23 * z, z, 4, "#1f1916", 0.14, true);
  }

  // render the actual tree (its variant) once to an offscreen sprite, cached per zoom,
  // so the topple animation uses the SAME tree rather than a placeholder
  _treeSprite(variant, z) {
    const key = `tree|${variant}|${z.toFixed(2)}`;
    let spr = this._tileCache.get(key);
    if (spr !== undefined) return spr;
    const w = Math.ceil(86 * z), h = Math.ceil(108 * z), bx = w / 2, by = h - 6 * z;
    const off = makeCanvas(w, h);
    if (off) {
      const prev = this.ctx;
      this.ctx = off.getContext("2d");
      this._treeShape(bx, by, z, variant % 3);
      this.ctx = prev;
      spr = { c: off, w, h, bx, by };
    } else spr = null;
    if (this._tileCache.size > 220) this._tileCache.clear();
    this._tileCache.set(key, spr);
    return spr;
  }

  // a chopped tree toppling over before it becomes a stump (uses the real tree sprite)
  _fallingTree(cx, cy, z, variant, prog, dir) {
    const spr = this._treeSprite(variant, z);
    const ctx = this.ctx;
    const ang = (dir || 1) * prog * prog * 1.5; // accelerating topple, ~86°
    ctx.save();
    ctx.globalAlpha = prog > 0.75 ? 1 - (prog - 0.75) / 0.25 : 1;
    ctx.translate(cx, cy); ctx.rotate(ang); // pivot at the stump base
    if (spr) ctx.drawImage(spr.c, -spr.bx, -spr.by);
    else this._treeShape(0, 0, z, variant % 3); // fallback: draw upright tree at the pivot
    ctx.restore(); ctx.globalAlpha = 1;
  }

  // a mined rock shattering into fragments that pop and fall
  _breakingRock(cx, cy, z, variant, prog) {
    const ctx = this.ctx, cols = ["#9aa0a2", "#868c8e", "#aeb4b5", "#8a8f8c"];
    ctx.save(); ctx.globalAlpha = Math.max(0, 1 - prog * prog);
    const frags = [[-1, -0.5, 5], [1, -0.4, 5], [-0.6, 0.6, 4], [0.7, 0.5, 4], [0, 1, 3], [0.25, -1, 3.5]];
    for (let k = 0; k < frags.length; k++) {
      const [dx, dy, base] = frags[k], d = prog * 24 * z;
      const fall = -Math.sin(prog * Math.PI) * 12 * z + prog * prog * 22 * z;
      const fx = cx + dx * d, fy = cy - 5 * z + dy * d * 0.5 + fall;
      const sz = Math.max(1, base - prog * 2.5) * z;
      ctx.fillStyle = cols[(k + variant) % cols.length];
      ctx.fillRect(fx - sz / 2, fy - sz / 2, sz, sz);
    }
    ctx.restore(); ctx.globalAlpha = 1;
  }

  _remote(cx, cy, z, o, env) {
    const pl = {
      gx: o.x, gy: o.y, facing: o.facing, moving: o.moving, animT: (env.now || 0) + (o.x + o.y),
      swingT: o.swingT || 0, swingMax: o.swingMax || 0.3, swingTool: o.swingTool || null,
      equip: o.equip === "item" ? { kind: "item", color: "#cdbd8a" } : { kind: "tool", tool: o.equip || "hand" },
      weaponTier: o.weaponTier || 0, helmetTier: o.helmetTier || 0, bodyTier: o.bodyTier || 0, legsTier: o.legsTier || 0,
      // until the server syncs appearance, derive a distinct look from the name
      appearance: o.appearance || (this.looks ? looksFromName(o.name || "farmer", this.looks) : DEFAULT_LOOK),
    };
    this._player(cx, cy, z, pl);
    // name tag + Combat level (RuneScape style, "name  (12)"). The combined label is cached per
    // player name so the hot path does no per-frame string building; it rebuilds only on level-up.
    const ctx = this.ctx;
    const name = (o.name || "farmer").slice(0, 16);
    const lvl = (o.combatLevel | 0) || 1;
    if (!this._tags) this._tags = new Map(); // name -> {lvl, label}
    let tag = this._tags.get(name);
    if (!tag || tag.lvl !== lvl) { if (this._tags.size > 400) this._tags.clear(); tag = { lvl, label: `Lvl ${lvl} ${name}` }; this._tags.set(name, tag); } // bound the cache across long sessions
    ctx.font = `bold ${Math.max(9, 9 * z)}px Cinzel, serif`;
    ctx.textAlign = "center";
    const tw = ctx.measureText(tag.label).width;
    const ty = cy - 30 * z;
    ctx.fillStyle = "rgba(18,20,16,0.62)";
    ctx.fillRect(cx - tw / 2 - 4, ty - 10 * z, tw + 8, 12 * z);
    ctx.fillStyle = "#ffff00"; // classic RuneScape overhead-name yellow
    ctx.textBaseline = "middle";
    ctx.fillText(tag.label, cx, ty - 4 * z);
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
    // health bar when hurt
    if (typeof o.health === "number" && o.health < 100) {
      const w = 18 * z, by = cy - 36 * z;
      ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fillRect(cx - w / 2, by, w, 3 * z);
      ctx.fillStyle = "#c93b34"; ctx.fillRect(cx - w / 2, by, w * Math.max(0, o.health) / 100, 3 * z);
    }
  }

  // Voxel wolf built from many small cuboids (hindquarters/chest/neck/head/snout/
  // legs/ears/tail) with a darker "saddle", fur-clump bumps and contact AO so the
  // faces read as 3D instead of flat slabs.
  // dispatch + shared health bar
  _mob(cx, cy, z, m) {
    const t = m.type || "wolf";
    const model = MOB_MODELS[t] || MOB_MODELS.wolf;
    const elite = !!m.elite; // server-rolled elite variant — pure presentation here (server owns hp/dmg/drops)
    const scale = model.scale || 1;
    // cache the sprite at a FIXED voxel size, then draw it SCALED by zoom — so the mob grows/shrinks
    // linearly with the world (the old z-based size clamped at a minimum, making mobs huge when zoomed out)
    const E = Math.max(3, Math.round(3 * scale));
    const f = (z * 1.6 * scale * (elite ? 1.2 : 1)) / E; // elites draw ~1.2x (same cached sprite, bigger blit)
    // walk cycle: cycle leg frames while moving, idle (planted) when still
    const frame = m.moving ? 1 + (Math.floor((m.animT || 0) * 9) % WALK_FRAMES) : 0;
    const spr = voxelSprite8(t, model, m.facing | 0, E, frame, LEG_H[t] || 0); // 8-dir + walk anim
    const big = t === "yeti" || t === "pharaoh" || t === "obsidian" || t === "treant"; // the new big mobs cast big shadows
    this._shadow(cx, cy, z, big ? 15 : t === "bear" ? 15 : t === "bat" ? 7 : t === "chicken" ? 8 : 11);
    // attack lunge: body jabs toward the target (shadow stays put)
    let lx = 0, ly = 0;
    if (m.lungeT > 0 && m.lungeMax) {
      const amt = Math.sin(Math.max(0, Math.min(1, m.lungeT / m.lungeMax)) * Math.PI) * 0.55;
      lx = (m.lungeDX - m.lungeDY) * (TILE_W / 2) * z * amt;
      ly = (m.lungeDX + m.lungeDY) * (TILE_H / 2) * z * amt;
    }
    cx += lx; cy += ly;
    if (spr) {
      const bob = m.moving ? Math.abs(Math.sin((m.animT || 0) * 9)) * 2 * z : 0;
      const dx = Math.round(cx - spr.ax * f), dy = Math.round(cy - spr.ay * f - bob);
      this.ctx.drawImage(spr.canvas, dx, dy, spr.canvas.width * f, spr.canvas.height * f);
      if (elite) { // pulsing gold rim — same sprite-masked compositing trick as the hurt flash
        const a = 0.25 * (0.55 + 0.45 * Math.sin((this._now || 0) * 5));
        this._mobTint(spr, dx, dy, f, `rgba(255,216,74,${a.toFixed(3)})`);
      }
      if (m.hurtT > 0) this._mobHurt(spr, dx, dy, f);
    } else { // no offscreen canvas (some test envs) -> slab fallback
      if (t === "boar") this._boar(cx, cy, z, m);
      else if (t === "chicken") this._chicken(cx, cy, z, m);
      else if (t === "bear") this._bear(cx, cy, z, m);
      else this._wolf(cx, cy, z, m);
    }
    const barH = (big ? 46 : t === "bear" ? 36 : t === "bat" ? 20 : t === "chicken" ? 18 : 30) * (elite ? 1.2 : 1); // lift the bar/name over the 1.2x elite body
    if (m.hp < m.maxHp) {
      const ctx = this.ctx, w = (elite ? 22 : 18) * z, hy = cy - barH * z;
      ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fillRect(cx - w / 2, hy, w, 3 * z);
      ctx.fillStyle = elite ? "#ffd84a" : "#c93b34"; ctx.fillRect(cx - w / 2, hy, w * (m.hp / m.maxHp), 3 * z);
    }
    if (elite) { // gold "Giant <Label>" name tag above the health bar (the elite variant is DISPLAYED as "Giant" — they draw 1.2x; the internal schema field stays `elite`)
      const ctx = this.ctx, name = "Giant " + ((MOB_TYPES[t] && MOB_TYPES[t].label) || t);
      ctx.font = `bold ${Math.max(9, 9 * z)}px Cinzel, serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const tw = ctx.measureText(name).width, ty = cy - (barH + 7) * z;
      ctx.fillStyle = "rgba(24,18,6,0.66)"; ctx.fillRect(cx - tw / 2 - 4, ty - 6 * z, tw + 8, 12 * z);
      ctx.fillStyle = "#ffd84a"; ctx.fillText(name, cx, ty);
      ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
    }
  }

  // decorative voxel building (cottage/cabin/townhouse). Rendered at face 2 so the
  // Detailed town fountain: round stepped stone basin + voxel pedestal/bowl + an animated
  // central jet with droplets arcing OUT into the pool. cx,cy = the basin centre.
  _fountain(cx, cy, z) {
    const ctx = this.ctx, t = this._now || 0;
    const rx = 30 * z, ry = 16 * z;            // outer basin radii (iso ellipse)
    const el = (ex, ey, erx, ery, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(ex, ey, erx, ery, 0, 0, 7); ctx.fill(); };
    // contact shadow
    el(cx, cy + 4 * z, rx + 4 * z, ry + 3 * z, "rgba(0,0,0,0.18)");
    // stepped stone rim (outer base -> mid -> top lip) with a little height
    el(cx, cy + 4 * z, rx + 3 * z, ry + 2 * z, "#6f7477");      // base shadow side
    el(cx, cy + 1.5 * z, rx + 3 * z, ry + 2 * z, "#9aa0a2");    // base top
    el(cx, cy, rx, ry, "#b2b8ba");                              // rim top (lighter)
    el(cx, cy - 1.5 * z, rx, ry, "#c2c8ca");                    // rim highlight lip
    // water pool
    const wr = rx - 4 * z, wry = ry - 2.5 * z;
    el(cx, cy - 1 * z, wr, wry, "#2b7fc0");                     // deep water
    el(cx, cy - 1.5 * z, wr * 0.92, wry * 0.92, "#3a9ad8");     // mid
    // animated concentric ripples
    for (let i = 0; i < 3; i++) {
      const rp = (t * 0.5 + i / 3) % 1;
      ctx.strokeStyle = `rgba(190,230,250,${(0.45 * (1 - rp)).toFixed(2)})`; ctx.lineWidth = Math.max(1, 1.2 * z);
      ctx.beginPath(); ctx.ellipse(cx, cy - 1.5 * z, wr * (0.2 + rp * 0.8), wry * (0.2 + rp * 0.8), 0, 0, 7); ctx.stroke();
    }
    el(cx, cy - 2.5 * z, wr * 0.42, wry * 0.42, "rgba(150,210,245,0.55)"); // bright centre
    // central voxel pedestal + tiered bowls
    this.box(cx, cy - 2 * z, z, 10, "#9aa0a2", 0.3, true);      // column
    this.box(cx, cy - 12 * z, z, 2, "#b2b8ba", 0.52, true);     // lower bowl rim
    el(cx, cy - 13.5 * z, 8 * z, 4 * z, "#3a9ad8");             // lower bowl water
    el(cx, cy - 14 * z, 8 * z, 4 * z, "rgba(160,215,245,0.5)");
    this.box(cx, cy - 14 * z, z, 6, "#9aa0a2", 0.16, true);     // upper stem
    this.box(cx, cy - 20 * z, z, 2, "#b2b8ba", 0.3, true);      // top bowl
    // ---- water spraying OUT of the top (animated) ----
    const topY = cy - 22 * z;
    const jetH = (9 + Math.sin(t * 5) * 1.5) * z;
    const grad = ctx.createLinearGradient(cx, topY - jetH, cx, topY);
    grad.addColorStop(0, "rgba(225,245,255,0.15)"); grad.addColorStop(1, "rgba(170,222,246,0.85)");
    ctx.fillStyle = grad; ctx.fillRect(cx - 1.7 * z, topY - jetH, 3.4 * z, jetH);
    const N = 11;
    for (let i = 0; i < N; i++) {
      const ang = (i / N) * Math.PI * 2;
      const ph = (t * 1.3 + i * 0.37) % 1;                      // droplet lifetime 0..1
      const out = (3 + ph * 24) * z;
      const px = cx + Math.cos(ang) * out;
      const py = topY - Math.sin(ph * Math.PI) * 10 * z + ph * ph * 22 * z + Math.sin(ang) * out * 0.5 * ph; // up then fall, iso-skewed
      ctx.fillStyle = `rgba(195,232,250,${(0.85 * (1 - ph * 0.6)).toFixed(2)})`;
      ctx.beginPath(); ctx.arc(px, py, Math.max(0.6, (1.7 - ph) * z), 0, 7); ctx.fill();
    }
  }

  // a simple 4-legged mount the player rides (faster travel)
  _steed(cx, cy, z, type, animT) {
    const col = type === "stag" ? "#9a6e3e" : type === "boar" ? "#534334" : "#6e4a2e";
    const dark = hexShade(col, 0.7), leg = hexShade(col, 0.62);
    this._shadow(cx, cy, z, 10);
    const sw = animT ? Math.sin(animT * 9) * 1.6 * z : 0;
    this.box(cx - 5 * z, cy + 1 * z + sw, z, 5, leg, 0.1, true); this.box(cx + 5 * z, cy + 1 * z - sw, z, 5, leg, 0.1, true);
    this.box(cx - 3 * z, cy + 3 * z - sw, z, 5, leg, 0.1, true); this.box(cx + 3 * z, cy + 3 * z + sw, z, 5, leg, 0.1, true);
    this.box(cx, cy, z, 6, col, 0.6, true);                 // body
    this.box(cx, cy - 2 * z, z, 1, dark, 0.62, true);       // saddle band
    this.box(cx - 6 * z, cy - 1 * z, z, 6, col, 0.22, true); // head/neck (toward camera)
    if (type === "stag") { this.box(cx - 6 * z, cy - 7 * z, z, 3, "#caa46a", 0.1, true); } // antlers
    this.box(cx + 7 * z, cy - 1 * z, z, 4, dark, 0.08, true); // tail
  }

  // casino spinner wheel on a post (slowly turning, coloured segments)
  _spinner(cx, cy, z) {
    const ctx = this.ctx;
    this._shadow(cx, cy, z, 7);
    this.box(cx, cy, z, 14, "#6b4a2a", 0.16, true);            // post
    const wy = cy - 19 * z, R = 9 * z, cols = ["#d23b32", "#f3c63a", "#3a9ad8", "#5fb84a", "#e58ab0", "#9a5ad8", "#e8902a", "#eceadd"];
    const spin = ((this._now || 0) * 0.6) % (Math.PI * 2);
    ctx.save(); ctx.translate(cx, wy); ctx.scale(1, 0.62);     // iso squash
    for (let i = 0; i < cols.length; i++) { ctx.fillStyle = cols[i]; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, spin + (i / cols.length) * 6.283, spin + ((i + 1) / cols.length) * 6.283); ctx.closePath(); ctx.fill(); }
    ctx.strokeStyle = "#3a2a18"; ctx.lineWidth = 1.5 * z; ctx.beginPath(); ctx.arc(0, 0, R, 0, 6.283); ctx.stroke();
    ctx.fillStyle = "#2a1a10"; ctx.beginPath(); ctx.arc(0, 0, 1.8 * z, 0, 6.283); ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#eceadd"; ctx.beginPath(); ctx.moveTo(cx, wy - R * 0.62 - 3 * z); ctx.lineTo(cx - 2.5 * z, wy - R * 0.62 + 1 * z); ctx.lineTo(cx + 2.5 * z, wy - R * 0.62 + 1 * z); ctx.closePath(); ctx.fill(); // pointer
  }

  // tutorial guide NPC — robed elder with a staff, name label + a quest "!" bubble
  _npc(cx, cy, z, npc, env) {
    const ctx = this.ctx;
    const by = cy - Math.sin((this._now || 0) * 1.6 + (npc.x + npc.y) * 0.7) * 0.8 * z; // faint idle sway; phase from WORLD pos (not screen cx) so it doesn't jump as the camera scrolls
    // render EXACTLY like a player (same body/limbs), in this NPC's colours
    const look = npc.look || { skin: "#caa07a", hair: "#e4ded0", hairStyle: "long", shirt: "#46597e", pants: "#3a4866" };
    const pl = {
      appearance: look, moving: false, animT: 0, facing: 0, swingT: 0, swingMax: 0.3, swingTool: null,
      equip: { kind: "tool", tool: "hand" }, weaponTier: 0, armorTier: 0, mount: null,
    };
    this._player(cx, by, z, pl);
    if (npc.beard) { // grey beard on the chin of the RIGGED model's face (old offsets landed on the chest after the voxel-player merge)
      ctx.fillStyle = look.hair || "#e4ded0";
      ctx.fillRect(cx - 3.4 * z, by - 19 * z, 8.4 * z, 4.4 * z);
      ctx.fillRect(cx - 1.8 * z, by - 14.6 * z, 5 * z, 1.8 * z);
    }
    const name = npc.name || "Guide";
    ctx.font = `${Math.max(9, 9 * z)}px Cinzel, serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const tw = ctx.measureText(name).width;
    ctx.fillStyle = "rgba(18,20,16,0.62)"; ctx.fillRect(cx - tw / 2 - 4, by - 34 * z, tw + 8, 12 * z);
    ctx.fillStyle = "#e3e7d6"; ctx.fillText(name, cx, by - 28 * z);
    if (npc._gift) { ctx.fillStyle = "#ffe14a"; ctx.font = `bold ${Math.max(12, 13 * z)}px Cinzel, serif`; ctx.fillText("!", cx, by - 42 * z - Math.abs(Math.sin((this._now || 0) * 4)) * 2 * z); }
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
  }

  // a mine entrance — rock mound with a dark timber-framed opening (walk in to descend)
  _caveMouth(cx, cy, z) {
    const ctx = this.ctx;
    this._shadow(cx, cy, z, 12);
    this.box(cx, cy, z, 17, "#646a70", 0.95, true);                 // rock mound
    this.box(cx, cy - 13 * z, z, 4, "#71777d", 0.66, true);         // top
    ctx.fillStyle = "#0a0a0c";                                      // dark opening
    ctx.beginPath();
    ctx.moveTo(cx - 6 * z, cy + 1 * z); ctx.lineTo(cx - 6 * z, cy - 7 * z);
    ctx.quadraticCurveTo(cx, cy - 14 * z, cx + 6 * z, cy - 7 * z); ctx.lineTo(cx + 6 * z, cy + 1 * z); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#5a3f24";                                      // timber frame (mine entrance)
    ctx.fillRect(cx - 8.2 * z, cy - 9 * z, 2.4 * z, 11 * z); ctx.fillRect(cx + 5.8 * z, cy - 9 * z, 2.4 * z, 11 * z);
    ctx.fillRect(cx - 8.2 * z, cy - 11 * z, 16.4 * z, 2.6 * z);
    ctx.fillStyle = "rgba(255,196,86,0.85)"; ctx.beginPath(); ctx.arc(cx + 7 * z, cy - 6 * z, 1.7 * z, 0, 7); ctx.fill(); // lantern
  }

  // the Volcano rift — a glowing molten tear you step into (in the Wilderness)
  _volcanoRift(cx, cy, z) {
    const ctx = this.ctx;
    this._shadow(cx, cy, z, 11);
    this.box(cx, cy, z, 6, "#2e2629", 1.0, true);                  // charred basalt base
    const g = ctx.createRadialGradient(cx, cy - 7 * z, 1, cx, cy - 7 * z, 11 * z);
    g.addColorStop(0, "#fff2c0"); g.addColorStop(0.35, "#ff8a2a"); g.addColorStop(0.7, "#d8331a"); g.addColorStop(1, "rgba(120,20,10,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy - 7 * z, 6.5 * z, 12 * z, 0, 0, 7); ctx.fill(); // molten glow
    ctx.fillStyle = "#1a0e0c"; ctx.beginPath(); ctx.ellipse(cx, cy - 7 * z, 2.2 * z, 7 * z, 0, 0, 7); ctx.fill(); // dark rift core
  }

  // the way out of the cave — a ladder up into daylight (press Use to climb)
  _caveExit(cx, cy, z) {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(220,235,250,0.45)"; ctx.beginPath(); ctx.ellipse(cx, cy - 15 * z, 5.5 * z, 3 * z, 0, 0, 7); ctx.fill(); // daylight
    ctx.strokeStyle = "#8a6038"; ctx.lineWidth = Math.max(1.5, 1.7 * z); ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - 3 * z, cy + 2 * z); ctx.lineTo(cx - 3 * z, cy - 14 * z); ctx.moveTo(cx + 3 * z, cy + 2 * z); ctx.lineTo(cx + 3 * z, cy - 14 * z);
    for (let r = 0; r < 6; r++) { const ry = cy + 1 * z - r * 2.6 * z; ctx.moveTo(cx - 3 * z, ry); ctx.lineTo(cx + 3 * z, ry); }
    ctx.stroke();
    ctx.fillStyle = "#eef4fa"; ctx.font = `bold ${Math.max(11, 12 * z)}px Cinzel, serif`; ctx.textAlign = "center"; ctx.fillText("↑", cx, cy - 17 * z); ctx.textAlign = "start";
  }

  // a death-drop headstone (glows so you can find your loot)
  _tombstone(cx, cy, z, tb) {
    const ctx = this.ctx;
    this._shadow(cx, cy, z, 8);
    const g = ctx.createRadialGradient(cx, cy - 4 * z, 0, cx, cy - 4 * z, 15 * z);
    g.addColorStop(0, "rgba(150,200,255,0.2)"); g.addColorStop(1, "rgba(150,200,255,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy - 4 * z, 15 * z, 0, 7); ctx.fill(); // ghostly glow
    this.box(cx, cy + 2 * z, z, 2, "#5a4a36", 0.7, true);          // grave mound
    this.box(cx, cy, z, 11, "#8a8f92", 0.4, true);                 // headstone
    this.box(cx, cy - 11 * z, z, 2, "#9aa0a2", 0.46, true);        // rounded cap
    ctx.fillStyle = "#5a5e60"; ctx.fillRect(cx - z, cy - 9 * z, 2 * z, 6 * z); ctx.fillRect(cx - 3 * z, cy - 8 * z, 6 * z, 2 * z); // cross
  }

  // authored front (door + windows) faces the camera (down-left).
  _building(cx, cy, z, b) {
    const model = BUILDING_MODELS[b.model] || BUILDING_MODELS.cottage;
    // soft contact shadow under the footprint so it sits on the ground, not floats
    const f = (b.foot || 3), ctx = this.ctx;
    const sw = f * TILE_W * 0.5 * z, sh = f * TILE_H * 0.5 * z, scy = cy + (f - 1) * (TILE_H / 2) * z * 0.5;
    const g = ctx.createRadialGradient(cx, scy, 0, cx, scy, sw);
    g.addColorStop(0, "rgba(0,0,0,0.28)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save(); ctx.translate(cx, scy); ctx.scale(1, sh / sw); ctx.translate(-cx, -scy);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, scy, sw, 0, 7); ctx.fill(); ctx.restore();
    // sized so a 3-tile footprint covers ~3 tiles on screen (tile = TILE_W*z wide)
    const E = Math.max(4, Math.round(z * 7 * (model.scale || 1)));
    const spr = voxelSprite("bld_" + b.model, model, b.face === "se" ? 3 : 2, E); // se -> rotate so the door graphic is on the east face
    if (spr) ctx.drawImage(spr.canvas, Math.round(cx - spr.ax), Math.round(cy - spr.ay));
  }

  // brief red flash on hit — tint a copy of the sprite through itself as a mask
  _mobHurt(spr, dx, dy, f = 1) { this._mobTint(spr, dx, dy, f, "rgba(220,60,40,0.55)"); }
  // sprite-masked colour wash (hurt flash / elite gold rim): composite the fill through the sprite's own alpha
  _mobTint(spr, dx, dy, f, fill) {
    const c = spr.canvas;
    const t = (typeof OffscreenCanvas !== "undefined") ? new OffscreenCanvas(c.width, c.height)
      : (typeof document !== "undefined" ? Object.assign(document.createElement("canvas"), { width: c.width, height: c.height }) : null);
    if (!t) return;
    const tc = t.getContext("2d");
    tc.drawImage(c, 0, 0);
    tc.globalCompositeOperation = "source-atop";
    tc.fillStyle = fill; tc.fillRect(0, 0, c.width, c.height);
    this.ctx.drawImage(t, dx, dy, c.width * f, c.height * f);
  }

  // shared quadruped rig: returns positioning helpers + animation state
  _rig(cx, cy, z, m) {
    const hurt = m.hurtT > 0;
    const gait = m.moving ? Math.sin(m.animT * 12) : 0;
    const HW = (TILE_W / 2) * z, HH = (TILE_H / 2) * z;
    const fwd = m.facing === 0 ? [0, 1] : m.facing === 1 ? [-1, 0] : m.facing === 2 ? [1, 0] : [0, -1];
    const side = [-fwd[1], fwd[0]];
    const at = (ox, oy, lift) => ({ x: cx + (ox - oy) * HW, y: cy + (ox + oy) * HH - lift * z });
    const cube = (ox, oy, lift, w, d, h, c) => { const p = at(ox, oy, lift); this.boxR(p.x, p.y, z, w, d, h, c, true); };
    const eyes = (fwdAmt, lift, sp, col) => {
      if (m.facing !== 0 && m.facing !== 2) return;
      this.ctx.fillStyle = col || "#f0d24a";
      for (const s of [-sp, sp]) { const e = at(fwd[0] * fwdAmt + side[0] * s, fwd[1] * fwdAmt + side[1] * s, lift); this.ctx.fillRect(e.x - 1.1 * z, e.y - 1.1 * z, 2.2 * z, 2.2 * z); }
    };
    return { hurt, gait, fwd, side, horiz: fwd[0] !== 0, at, cube, eyes };
  }

  // Minecraft-style proportions: tall distinct legs lift a clean box body off the
  // ground, a separate head cube sits forward with a blocky snout + ears + tail.
  _wolf(cx, cy, z, m) {
    z *= 0.82;
    const { hurt, gait, fwd, side, horiz, cube, eyes } = this._rig(cx, cy, z, m);
    const fur = hurt ? "#cf6a52" : "#9a9c96", back = hurt ? "#b15440" : "#6f716b";
    const head = hurt ? "#d77a60" : "#a6a8a1", dark = hurt ? "#923f30" : "#4a4c51";
    const muz = hurt ? "#3b2420" : "#34352f", chest = hurt ? "#e0a48a" : "#e6e8e2";
    const leg = (f, s, lift) => cube(fwd[0] * f + side[0] * s, fwd[1] * f + side[1] * s, lift, 0.13, 0.13, 11, dark);
    const bw = horiz ? 0.5 : 0.34, bd = horiz ? 0.34 : 0.5; // narrow across so the 4 legs read
    this._shadow(cx, cy, z, 12); this._shadow(cx, cy, z, 8);
    cube(fwd[0] * -0.48, fwd[1] * -0.48, 14, 0.13, 0.13, 8, fur); // raised tail
    leg(-0.26, -0.17, Math.max(0, -gait) * 2.2); leg(-0.26, 0.17, Math.max(0, gait) * 2.2);
    leg(0.28, -0.17, Math.max(0, gait) * 2.2); leg(0.28, 0.17, Math.max(0, -gait) * 2.2);
    cube(fwd[0] * -0.02, fwd[1] * -0.02, 11, bw, bd, 9, fur);             // body
    cube(fwd[0] * -0.02, fwd[1] * -0.02, 19.4, bw - 0.05, bd - 0.05, 1.4, back); // saddle
    cube(fwd[0] * 0.24, fwd[1] * 0.24, 10, bw - 0.1, bd - 0.1, 5, chest);  // chest ruff
    cube(fwd[0] * 0.46, fwd[1] * 0.46, 11, 0.48, 0.48, 12, head);          // big cubic head
    cube(fwd[0] * 0.74, fwd[1] * 0.74, 11.5, 0.24, 0.3, 5, muz);           // snout
    for (const s of [-0.16, 0.16]) cube(fwd[0] * 0.38 + side[0] * s, fwd[1] * 0.38 + side[1] * s, 22, 0.11, 0.11, 5, head); // ears
    eyes(0.58, 18, 0.14, "#1f1f1f");
  }

  _boar(cx, cy, z, m) {
    z *= 0.88;
    const { hurt, gait, fwd, side, horiz, cube, at, eyes } = this._rig(cx, cy, z, m);
    const fur = hurt ? "#b15a44" : "#7a5538", dark = hurt ? "#8a4030" : "#46301f", snout = hurt ? "#9a5848" : "#5c4030", tusk = "#e8e2cc";
    const leg = (f, s, lift) => cube(fwd[0] * f + side[0] * s, fwd[1] * f + side[1] * s, lift, 0.15, 0.15, 7, dark);
    const bw = horiz ? 0.56 : 0.38, bd = horiz ? 0.38 : 0.56;
    this._shadow(cx, cy, z, 13); this._shadow(cx, cy, z, 9);
    cube(fwd[0] * -0.5, fwd[1] * -0.5, 9, 0.07, 0.07, 4, dark); // tail stub
    leg(-0.3, -0.16, Math.max(0, -gait) * 2); leg(-0.3, 0.16, Math.max(0, gait) * 2);
    leg(0.3, -0.16, Math.max(0, gait) * 2); leg(0.3, 0.16, Math.max(0, -gait) * 2);
    cube(fwd[0] * -0.04, fwd[1] * -0.04, 7, bw, bd, 10, fur);            // body
    cube(fwd[0] * -0.04, fwd[1] * -0.04, 16.6, bw - 0.06, bd - 0.06, 1.6, dark); // spine
    cube(fwd[0] * 0.42, fwd[1] * 0.42, 7, 0.5, 0.5, 10, fur);            // big head
    cube(fwd[0] * 0.7, fwd[1] * 0.7, 8, 0.26, 0.3, 4, snout);            // flat snout
    for (const s of [-0.13, 0.13]) cube(fwd[0] * 0.76 + side[0] * s, fwd[1] * 0.76 + side[1] * s, 7.5, 0.05, 0.05, 3, tusk); // tusks
    for (const s of [-0.17, 0.17]) cube(fwd[0] * 0.34 + side[0] * s, fwd[1] * 0.34 + side[1] * s, 16, 0.1, 0.1, 3, dark); // ears
    eyes(0.58, 12, 0.16, "#1a1a1a");
  }

  _bear(cx, cy, z, m) {
    z *= 1.18;
    const { hurt, gait, fwd, side, horiz, cube, eyes } = this._rig(cx, cy, z, m);
    const fur = hurt ? "#9a4a36" : "#5f4029", dark = hurt ? "#7a3a2a" : "#3a261a", muz = hurt ? "#caa07a" : "#9a7c5a";
    const leg = (f, s, lift) => cube(fwd[0] * f + side[0] * s, fwd[1] * f + side[1] * s, lift, 0.18, 0.18, 9, dark);
    const bw = horiz ? 0.58 : 0.44, bd = horiz ? 0.44 : 0.58;
    this._shadow(cx, cy, z, 15); this._shadow(cx, cy, z, 10);
    leg(-0.3, -0.19, Math.max(0, -gait) * 2); leg(-0.3, 0.19, Math.max(0, gait) * 2);
    leg(0.3, -0.19, Math.max(0, gait) * 2); leg(0.3, 0.19, Math.max(0, -gait) * 2);
    cube(fwd[0] * -0.04, fwd[1] * -0.04, 9, bw, bd, 12, fur);            // big body
    cube(fwd[0] * 0.1, fwd[1] * 0.1, 20.5, bw - 0.12, bd - 0.12, 2.5, dark); // shoulder hump
    cube(fwd[0] * 0.46, fwd[1] * 0.46, 11, 0.52, 0.52, 12, fur);         // big head
    cube(fwd[0] * 0.68, fwd[1] * 0.68, 11, 0.3, 0.32, 4, muz);           // snout
    cube(fwd[0] * 0.84, fwd[1] * 0.84, 11.5, 0.12, 0.12, 2.5, "#241a14"); // nose
    for (const s of [-0.2, 0.2]) cube(fwd[0] * 0.38 + side[0] * s, fwd[1] * 0.38 + side[1] * s, 22.5, 0.15, 0.15, 4, fur); // round ears
    eyes(0.6, 16, 0.18, "#f0c84a");
  }

  _chicken(cx, cy, z, m) {
    z *= 0.6;
    const { gait, fwd, side, cube, at } = this._rig(cx, cy, z, m);
    const body = "#f4f1e8", wing = "#dcd6c6", beak = "#e8a02a", comb = "#d23b32", legc = "#e8a02a";
    this._shadow(cx, cy, z, 9);
    const ctx = this.ctx;
    for (const s of [-0.12, 0.12]) {
      const p = at(fwd[0] * 0.04 + side[0] * s, fwd[1] * 0.04 + side[1] * s, Math.max(0, s > 0 ? gait : -gait) * 2);
      ctx.strokeStyle = legc; ctx.lineWidth = Math.max(1, 1.5 * z);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - 5 * z); ctx.stroke();           // shank
      ctx.beginPath(); ctx.moveTo(p.x - 1.6 * z, p.y); ctx.lineTo(p.x + 1.6 * z, p.y); ctx.stroke(); // foot
    }
    cube(0, 0, 5, 0.36, 0.4, 9, body);                                    // plump body
    cube(fwd[0] * -0.3, fwd[1] * -0.3, 11, 0.16, 0.16, 5, wing);           // upright tail
    for (const s of [-0.2, 0.2]) cube(side[0] * s, side[1] * s, 7, 0.07, 0.3, 6, wing); // wings
    cube(fwd[0] * 0.3, fwd[1] * 0.3, 13, 0.3, 0.3, 7, body);              // bigger cubic head
    cube(fwd[0] * 0.28, fwd[1] * 0.28, 19.5, 0.1, 0.13, 3, comb);          // comb
    cube(fwd[0] * 0.54, fwd[1] * 0.54, 14.5, 0.1, 0.08, 2, beak);          // beak
    cube(fwd[0] * 0.48, fwd[1] * 0.48, 12.5, 0.06, 0.06, 2, comb);         // wattle
    if (m.facing === 0 || m.facing === 2) {
      ctx.fillStyle = "#1a1a1a";
      for (const s of [-0.1, 0.1]) { const e = at(fwd[0] * 0.38 + side[0] * s, fwd[1] * 0.38 + side[1] * s, 16); ctx.fillRect(e.x - 1 * z, e.y - 1 * z, 2 * z, 2 * z); }
    }
  }

  _face(cx, by, z, facing) {
    const ctx = this.ctx;
    // only the two camera-facing iso directions show a face; the features sit on
    // the FRONT face of the head (the side the character faces), not centred.
    if (facing === 1 || facing === 3) return;
    const dir = facing === 2 ? 1 : -1;          // +1 = right face (D), -1 = left face (S)
    const fx = cx + dir * 4.5 * z;              // centre of the front face, to that side
    const fy = by - 18 * z;
    // two LEVEL eyes on the front face (kept flat — no iso slant)
    const eye = (sx) => {
      const ex = fx + dir * sx * z, ey = fy;
      ctx.fillStyle = "#fbf6ee"; ctx.fillRect(ex - 1.4 * z, ey - 1.4 * z, 2.8 * z, 2.8 * z);
      ctx.fillStyle = "#26303a"; ctx.fillRect(ex - 0.8 * z + dir * 0.4 * z, ey - 0.3 * z, 1.6 * z, 1.7 * z);
    };
    eye(-2.2); eye(2.2);
    // level eyebrows above the eyes
    ctx.strokeStyle = "#7a5a32"; ctx.lineWidth = Math.max(1, 1.1 * z); ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(fx + dir * -3.5 * z, fy - 2.4 * z); ctx.lineTo(fx + dir * -1 * z, fy - 2.4 * z);
    ctx.moveTo(fx + dir * 1 * z, fy - 2.4 * z); ctx.lineTo(fx + dir * 3.5 * z, fy - 2.4 * z);
    ctx.stroke();
    // gentle symmetric smile below the eyes
    ctx.strokeStyle = "#8a4a3a"; ctx.lineWidth = Math.max(1, 1.2 * z);
    ctx.beginPath();
    ctx.moveTo(fx - 2.2 * z, fy + 3.4 * z);
    ctx.quadraticCurveTo(fx, fy + 4.6 * z, fx + 2.2 * z, fy + 3.4 * z);
    ctx.stroke();
    // a cheek toward the front corner
    ctx.fillStyle = "rgba(228,120,120,0.3)";
    ctx.beginPath(); ctx.arc(fx + dir * 4.4 * z, fy + 3 * z, 1.4 * z, 0, Math.PI * 2); ctx.fill();
  }

  _heldTool(ox, oy, z, tool, angle, tier) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(angle);
    const len = 15 * z;
    const wood = "#7a4f2a", woodHi = "#9c6c3a"; let steel = "#b9c0c7", steelHi = "#e6eaee", steelLo = "#878e96";
    if (tool === "pick" && tier) { // pick head tinted by pickaxe tier: bronze / iron / steel (matches the sword palette)
      steel = ["#c08040", "#cfd4d8", "#9fb0c0"][tier - 1] || steel;
      steelHi = ["#e6b878", "#eef1f4", "#cdd8e2"][tier - 1] || steelHi;
      steelLo = ["#8a5a2c", "#9aa0a6", "#74808e"][tier - 1] || steelLo;
    }
    const handle = (w = 2.2) => { ctx.fillStyle = wood; ctx.fillRect(-w * z, -len, 2 * w * z, len); ctx.fillStyle = woodHi; ctx.fillRect(-w * z, -len, w * 0.8 * z, len); }; // 2-tone shaft
    if (tool === "can") { // watering can: lit body + shaded spout
      ctx.fillStyle = steel; ctx.fillRect(-4 * z, -9 * z, 9 * z, 9 * z); ctx.fillStyle = steelHi; ctx.fillRect(-4 * z, -9 * z, 3.2 * z, 9 * z);
      ctx.fillStyle = steelLo; ctx.fillRect(4 * z, -8 * z, 6 * z, 2.4 * z); ctx.restore(); return;
    }
    if (tool === "seed") { // seed pouch
      ctx.fillStyle = "#8a6a3a"; ctx.beginPath(); ctx.arc(0, -4 * z, 4.6 * z, 0, 7); ctx.fill();
      ctx.fillStyle = "#b58a4a"; ctx.beginPath(); ctx.arc(-1.6 * z, -5 * z, 2.3 * z, 0, 7); ctx.fill();
      ctx.fillStyle = "#6fce58"; ctx.fillRect(-1.4 * z, -9 * z, 2.8 * z, 3 * z); ctx.restore(); return;
    }
    if (tool === "rod") { // fishing rod: tapered shaft + line
      ctx.strokeStyle = wood; ctx.lineWidth = 2.6 * z; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(1.5 * z, -len - 4 * z); ctx.stroke();
      ctx.strokeStyle = "rgba(235,235,235,0.65)"; ctx.lineWidth = Math.max(1, 0.8 * z); ctx.beginPath(); ctx.moveTo(1.5 * z, -len - 4 * z); ctx.lineTo(6 * z, -2 * z); ctx.stroke();
      ctx.restore(); return;
    }
    handle();
    if (tool === "axe") { // faceted steel head (lit + base facet)
      ctx.fillStyle = steel; ctx.beginPath(); ctx.moveTo(0, -len + 1 * z); ctx.lineTo(8 * z, -len + 2 * z); ctx.lineTo(7 * z, -len + 9 * z); ctx.lineTo(0, -len + 6.5 * z); ctx.closePath(); ctx.fill();
      ctx.fillStyle = steelHi; ctx.beginPath(); ctx.moveTo(0, -len + 1 * z); ctx.lineTo(8 * z, -len + 2 * z); ctx.lineTo(5 * z, -len + 3.6 * z); ctx.lineTo(0, -len + 3 * z); ctx.closePath(); ctx.fill();
    } else if (tool === "pick") { // faceted pick head
      ctx.fillStyle = steel; ctx.beginPath(); ctx.moveTo(-8 * z, -len + 5 * z); ctx.lineTo(0, -len - 1.5 * z); ctx.lineTo(8 * z, -len + 5 * z); ctx.lineTo(7 * z, -len + 3 * z); ctx.lineTo(0, -len + 1 * z); ctx.lineTo(-7 * z, -len + 3 * z); ctx.closePath(); ctx.fill();
      ctx.fillStyle = steelHi; ctx.beginPath(); ctx.moveTo(0, -len - 1.5 * z); ctx.lineTo(8 * z, -len + 5 * z); ctx.lineTo(7 * z, -len + 3 * z); ctx.lineTo(0, -len + 1 * z); ctx.closePath(); ctx.fill();
    } else { // hoe / generic — L-shaped blade
      ctx.fillStyle = steel; ctx.fillRect(-1.4 * z, -len, 7 * z, 3 * z); ctx.fillStyle = steelHi; ctx.fillRect(-1.4 * z, -len, 7 * z, 1.2 * z);
      ctx.fillStyle = steelLo; ctx.fillRect(4.2 * z, -len, 2.6 * z, 5 * z);
    }
    ctx.restore();
  }

  // a voxel cube carried at the side (bigger than before, but clear of the face)
  _heldItem(ox, oy, z, color) {
    this.box(ox + 2 * z, oy + 6 * z, z, 6, color, 0.26, true);
  }
}
