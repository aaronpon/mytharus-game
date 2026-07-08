import { fbm, hash2, makeRng } from "./noise.js?v=78";

// Ground tile types
export const T = {
  WATER: 0,
  SAND:  1,
  GRASS: 2,
  DIRT:  3,   // worn path
  TILLED: 4,  // hoed soil, ready for seeds
  STONE:  5,  // house foundation / paving
  WOOD:   6,  // interior floor
  DOCK:   7,  // wooden plank dock over water (walkable)
  SNOW:   8,  // snowy biome floor
  DGRASS: 9,  // dark-forest floor
  LAVA:   10, // molten lava (solid — can't walk on)
  CHARCOAL: 11, // scorched rock around the lava pit
  CAVE: 12, // dark cave/mine floor
  FARMLAND: 13, // a dedicated farm plot — the ONLY ground you can hoe/plant on (distinct rich soil)
};

// Map sharding — a CROSS: a 3×3 grid of cells where only the centre + 4 arms are real
// pieces (the corners are open water/void). Each piece is its own server room and the
// only piece you see/sync at a time; you cross between them at the edges.
//   [ ][N][ ]   centre 1_1 = peaceful spawn town; N 1_0 = wilderness (lava up top);
//   [W][C][E]   S 1_2 = desert; W 0_1 = snow; E 2_1 = grass.
//   [ ][S][ ]
export const MAP_BANDS = [0, 36, 72, 108]; // 3 bands per axis: every cell 36x36 (square). The hardcoded town layout below was authored for the old 80x80 world (centre 40) and is shifted by SX/SY to the new centre.
const bandOf = (v) => (v < MAP_BANDS[1] ? 0 : v < MAP_BANDS[2] ? 1 : 2);
export function isCrossCell(c, r) { return c >= 0 && c <= 2 && r >= 0 && r <= 2 && (c === 1 || r === 1); }
export function mapIdAt(gx, gy) { return `${bandOf(gx)}_${bandOf(gy)}`; }
export function mapBounds(id) {
  const [c, r] = String(id).split("_").map(Number);
  return { x0: MAP_BANDS[c], x1: MAP_BANDS[c + 1], y0: MAP_BANDS[r], y1: MAP_BANDS[r + 1] };
}

// Biomes: centre Town · N Wilderness (lava pit up top) · S Desert · W Snow · E Grass.
export const LAVA_DEPTH = 14; // lava reaches this many tiles down from the top of the N arm (arm is 48 tall now; 14 keeps the volcano rift near the top edge)
export function biomeAt(x, y) {
  const c = bandOf(x), r = bandOf(y);
  if (!isCrossCell(c, r)) return "void";        // corner -> open water
  if (c === 1 && r === 1) return "town";        // centre
  if (c === 1 && r === 0) return "wilderness"; // N arm — lava removed (the Deep Wild gets fiery instead, see makeDeepMap)
  if (c === 1 && r === 2) return "desert";      // S arm
  if (c === 0 && r === 1) return "snow";        // W arm
  return "grass";                               // E arm (2,1)
}
export function pieceBiome(mapId) {             // a piece's primary biome (for mob spawns)
  const m = String(mapId);
  return m === "1_1" ? "town" : m === "1_0" ? "wilderness" : m === "1_2" ? "desert" : m === "0_1" ? "snow" : "grass";
}

// PvP zones — players can damage each other only inside these rectangles. The whole
// North arm (the Wilderness + Lava Pit) is PvP.
export const PVP_ZONES = [
  // 5-row SAFE buffer on the town side (y 31-35): you step several tiles INTO the Wilderness arm before
  // PvP starts, so a mis-click across the border can't get you ganked on the doorstep. The red boundary
  // line is drawn client-side ONLY where a PvP tile borders this safe buffer (render.js); server shares this rect.
  { x: MAP_BANDS[1], y: 0, w: MAP_BANDS[2] - MAP_BANDS[1], h: MAP_BANDS[1] - 5, name: "Wilderness" },
];
export function inPvpZone(x, y) {
  for (const z of PVP_ZONES) if (x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h) return true;
  return false;
}
// the named zone at a tile, or null
export function pvpZoneAt(x, y) {
  for (const z of PVP_ZONES) if (x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h) return z;
  return null;
}

// Fish you can catch, by rarity/value
export const FISH = { // values cut 10x (2026-07-04): fishing out-earned farming by an order of magnitude
  sardine: { name: "Sardine",  value: 1,  color: "#b8c4cc", rarity: 1.0 }, // the only catch early on
  minnow:  { name: "Minnow",   value: 2,  color: "#9fb6c2", rarity: 1.0 },
  carp:    { name: "Carp",     value: 4,  color: "#a7895a", rarity: 0.8 },
  bass:    { name: "Bass",     value: 7,  color: "#6f8f6a", rarity: 0.6 },
  salmon:  { name: "Salmon",   value: 12, color: "#d98a6a", rarity: 0.35 },
  pufferfish: { name: "Pufferfish", value: 18, color: "#d8c24a", rarity: 0.18 },
  goldfish: { name: "Golden Fish", value: 45, color: "#f0c33a", rarity: 0.05 },
};

// Crop definitions: stages of growth, days per stage, sell value, seed cost
// kind = visual archetype (root/leafy/stalk/bush/gourd) so each crop reads distinctly; see render.js _crop
// Farming level requirements are RS-style: staples plant at level 1-2 and the ladder climbs with
// crop value (pumpkin 45 is the capstone). The server gates econ_plant on this; XP scales with lvl.
export const CROPS = {
  turnip:     { name: "Turnip",     kind: "root",  stages: 4, daysPerStage: 1, sell: 6,  seed: 4,  color: "#c9b6e4", lvl: 1 },
  potato:     { name: "Potato",     kind: "root",  stages: 5, daysPerStage: 1, sell: 9,  seed: 6,  color: "#d8c98a", lvl: 8 },
  carrot:     { name: "Carrot",     kind: "root",  stages: 4, daysPerStage: 1, sell: 8,  seed: 5,  color: "#d68a4c", lvl: 4 },
  tomato:     { name: "Tomato",     kind: "bush",  stages: 5, daysPerStage: 1, sell: 11, seed: 7,  color: "#d23b32", lvl: 12 },
  strawberry: { name: "Strawberry", kind: "bush",  stages: 4, daysPerStage: 1, sell: 10, seed: 6,  color: "#e0506a", lvl: 15 },
  corn:       { name: "Corn",       kind: "stalk", stages: 6, daysPerStage: 1, sell: 14, seed: 9,  color: "#e8c33a", lvl: 27 },
  wheat:      { name: "Wheat",      kind: "stalk", stages: 4, daysPerStage: 1, sell: 6,  seed: 4,  color: "#d8c46a", lvl: 1 },
  pumpkin:    { name: "Pumpkin",    kind: "gourd", stages: 6, daysPerStage: 2, sell: 32, seed: 12, color: "#cf7b34", lvl: 45 },
  parsnip:    { name: "Parsnip",    kind: "root",  stages: 4, daysPerStage: 1, sell: 5,  seed: 3,  color: "#e6ddb8", lvl: 1 },
  cauliflower:{ name: "Cauliflower",kind: "leafy", stages: 5, daysPerStage: 1, sell: 13, seed: 8,  color: "#eef0e4", lvl: 18 },
  kale:       { name: "Kale",       kind: "leafy", stages: 4, daysPerStage: 1, sell: 9,  seed: 6,  color: "#4f8a45", lvl: 10 },
  beet:       { name: "Beet",       kind: "root",  stages: 4, daysPerStage: 1, sell: 8,  seed: 5,  color: "#a23b66", lvl: 6 },
  melon:      { name: "Melon",      kind: "gourd", stages: 6, daysPerStage: 2, sell: 26, seed: 10, color: "#5fae54", lvl: 40 },
  blueberry:  { name: "Blueberry",  kind: "bush",  stages: 5, daysPerStage: 1, sell: 15, seed: 9,  color: "#4a6bd0", lvl: 30 },
  eggplant:   { name: "Eggplant",   kind: "bush",  stages: 5, daysPerStage: 1, sell: 12, seed: 8,  color: "#7a3f9e", lvl: 24 },
  grape:      { name: "Grape",      kind: "bush",  stages: 5, daysPerStage: 1, sell: 18, seed: 10, color: "#8e5fc4", lvl: 36 },
  sunflower:  { name: "Sunflower",  kind: "stalk", stages: 5, daysPerStage: 1, sell: 10, seed: 6,  color: "#f0c233", lvl: 21 },
  hotpepper:  { name: "Hot Pepper", kind: "bush",  stages: 5, daysPerStage: 1, sell: 15, seed: 8,  color: "#d63a2a", lvl: 33 },
};

// roster the admin editor can re-place (teachers keep their role + tool-gift so onboarding still works) + a plain villager
export const NPC_ROSTER = {
  elder:    { name: "Elder Rowan",         role: "tutor",       look: { skin: "#caa07a", hair: "#e4ded0", hairStyle: "long", shirt: "#46597e", pants: "#3a4866" }, beard: true },
  maren:    { name: "Maren the Farmer",     role: "farming",     tools: ["hoe", "seed", "can"], look: { skin: "#c89060", hair: "#8a5a2a", hairStyle: "ponytail", shirt: "#4a8a3a", pants: "#6a4a2a" } },
  bjorn:    { name: "Bjorn the Woodcutter", role: "woodcutting", tools: ["axe"],  look: { skin: "#caa074", hair: "#7a4020", hairStyle: "short", shirt: "#b03a30", pants: "#5a4030" }, beard: true },
  doran:    { name: "Doran the Miner",      role: "mining",      tools: ["pick"], look: { skin: "#b88858", hair: "#3a2a1a", hairStyle: "short", shirt: "#6a6e74", pants: "#3a3e44" }, beard: true },
  wren:     { name: "Wren the Fisher",      role: "fishing",     tools: ["rod"],  look: { skin: "#caa078", hair: "#caa84a", hairStyle: "long", shirt: "#3a7ab0", pants: "#3a4654" } },
  pol:      { name: "Pol the Cook",         role: "cooking",     give: { flint: 2, wood: 6 }, look: { skin: "#caa078", hair: "#5a3a1a", hairStyle: "short", shirt: "#ece4d4", pants: "#6a4a2a" } },
  villager: { name: "Villager",             role: "villager",    look: { skin: "#c8a070", hair: "#6a4a2a", hairStyle: "short", shirt: "#7a6aa0", pants: "#4a4658" } },
  potions:  { name: "Potions Master",        role: "shop_potions", look: { skin: "#c89878", hair: "#4a2a5a", hairStyle: "long", shirt: "#6a3a8a", pants: "#3a2a4a" }, beard: true },
};

export class World {
  constructor(width, height, seed) {
    this.w = width;
    this.h = height;
    this.seed = seed;
    this.ground = new Uint8Array(width * height);
    this.props = new Array(width * height).fill(null); // {type:'tree'|'rock'|'bush', variant}
    this.crops = new Map(); // index -> {crop, stage, growth, watered}
    this.generate();
  }

  idx(x, y) { return y * this.w + x; }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }

  // ---- admin map-editor: place / remove a building (mirrors the constructor's town setup) ----
  // apron + stone foundation + door tile + dirt path, then register in houses/doors so collision
  // (isSolid reads houses) and rendering pick it up. `admin:true` marks it removable.
  addBuilding(b) {
    const foot = b.foot || 3;
    for (let y = b.y - 1; y <= b.y + foot; y++) for (let x = b.x - 1; x <= b.x + foot; x++) { // clear an apron
      if (!this.inBounds(x, y)) continue; const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS;
    }
    for (let y = b.y; y < b.y + foot; y++) for (let x = b.x; x < b.x + foot; x++) if (this.inBounds(x, y)) this.ground[this.idx(x, y)] = T.STONE; // foundation
    const face = b.face === "se" ? "se" : "sw";
    const dx = face === "se" ? b.x + foot - 1 : b.x + (foot >> 1);
    const dy = face === "se" ? b.y + (foot >> 1) : b.y + foot - 1;
    const fx = face === "se" ? b.x + foot : b.x + (foot >> 1), fy = face === "se" ? b.y + (foot >> 1) : b.y + foot;
    if (this.inBounds(fx, fy)) this.ground[this.idx(fx, fy)] = T.DIRT; // dirt path in front of the door
    const built = { x: b.x, y: b.y, foot, model: b.model, face, door: { x: dx, y: dy }, admin: true };
    if (this.houses) this.houses.push(built);
    if (this.doors) this.doors.push({ x: dx, y: dy, model: b.model, face });
    return built;
  }
  // remove the ADMIN-placed building whose footprint contains (x,y) (never the core town buildings); restore grass.
  // remove ANY building whose footprint contains (x,y) — core town buildings included; restore grass. Returns the removed building (with .admin flag) or null.
  removeBuilding(x, y) {
    if (!this.houses) return null;
    const i = this.houses.findIndex((b) => x >= b.x && x < b.x + b.foot && y >= b.y && y < b.y + b.foot);
    if (i < 0) return null;
    const b = this.houses[i];
    this.houses.splice(i, 1);
    if (this.doors && b.door) { const di = this.doors.findIndex((d) => d.x === b.door.x && d.y === b.door.y); if (di >= 0) this.doors.splice(di, 1); }
    for (let yy = b.y; yy < b.y + b.foot; yy++) for (let xx = b.x; xx < b.x + b.foot; xx++) if (this.inBounds(xx, yy)) this.ground[this.idx(xx, yy)] = T.GRASS;
    return b;
  }
  // remove the nearest NPC within ~3 tiles of (x,y); returns it (with its origin x,y) or null
  removeNpc(x, y) {
    if (!this.npcs) return null;
    let bi = -1, bd = 3.5;
    for (let i = 0; i < this.npcs.length; i++) { const n = this.npcs[i], d = Math.abs(n.x - x) + Math.abs(n.y - y); if (d < bd) { bd = d; bi = i; } }
    if (bi < 0) return null;
    const n = this.npcs[bi]; this.npcs.splice(bi, 1); return n;
  }
  // place a roster NPC at (x,y); returns it or null. Teachers carry their role/tools so they still teach + gift.
  addNpc(x, y, key) {
    const r = NPC_ROSTER[key]; if (!r || !this.npcs) return null;
    if (pvpZoneAt(x, y)) return null; // never place an NPC in a PvP/wilderness zone
    const n = { x, y, name: r.name, role: r.role, tools: r.tools, give: r.give, look: r.look, beard: r.beard };
    this.npcs.push(n); return n;
  }

  generate() {
    const { w, h, seed } = this;
    const rng = makeRng(seed ^ 0x9e3779b9);

    // fbm (with the imul hash) lands ~[0.29 .. 0.63]; thresholds are tuned to that.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = this.idx(x, y);
        const e = fbm(x / 14, y / 14, seed, 4);          // elevation-ish
        const m = fbm(x / 9 + 50, y / 9 + 50, seed + 7, 3); // moisture

        let t;
        if (e < 0.345) t = T.WATER;
        else if (e < 0.365) t = T.SAND;
        else t = T.GRASS;
        this.ground[i] = t;

        // scatter props on grass; trees favour high, moist ground (forest clumps)
        if (t === T.GRASS) {
          const r = hash2(x, y, seed + 99);
          if (e > 0.54 && m > 0.5 && r > 0.62) {
            this.props[i] = { type: "tree", variant: (r * 100 | 0) % 3, hp: 3 };
          } else if (r > 0.955) {
            this.props[i] = { type: "rock", variant: (r * 137 | 0) % 4, hp: 2 };
          } else if (m > 0.52 && r > 0.9) {
            this.props[i] = { type: "bush", variant: 0, berries: r > 0.95 };
          }
        }
      }
    }

    // Sandy beaches: grass tiles bordering water become sand (farm/house override later).
    const beach = [];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (this.ground[this.idx(x, y)] !== T.GRASS) continue;
        if (this.isWater(x + 1, y) || this.isWater(x - 1, y) || this.isWater(x, y + 1) || this.isWater(x, y - 1))
          beach.push(this.idx(x, y));
      }
    for (const i of beach) { this.ground[i] = T.SAND; this.props[i] = null; }

    // Carve a clear farmstead area in the center so the player always spawns usable land.
    this.farmCenter = { x: (w / 2) | 0, y: (h / 2) | 0 };
    const fc = this.farmCenter;
    // The town/NPC/cave/volcano/farm coords below were hand-authored for the old 80x80 world (centre 40,40).
    // SX/SY shift them to the current centre so they stay correctly placed when MAP_BANDS / world size change.
    const SX = fc.x - 40, SY = fc.y - 40;
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -5; dx <= 5; dx++) {
        const x = fc.x + dx, y = fc.y + dy;
        if (!this.inBounds(x, y)) continue;
        const i = this.idx(x, y);
        if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS;
        this.props[i] = null;
      }
    }
    // A little dirt path leading out of the farm
    for (let dx = 0; dx <= 6; dx++) {
      const i = this.idx(fc.x + dx, fc.y);
      if (this.inBounds(fc.x + dx, fc.y)) this.ground[i] = T.DIRT;
    }

    // Shop stalls sit BESIDE each building's door (so the door-front tile stays clear to
    // walk through). Door tile = (b.x + foot/2, b.y + foot - 1); stall is one tile to its left.
    const fpx = fc.x - 1, fpy = fc.y + 6;          // fountain / plaza centre
    this.bank = { x: fpx - 9, y: fpy - 4 };        // beside Bank's door (NW, foot 4)
    this.trader = { x: fpx + 5, y: fpy - 4 };      // beside Armoury's door (NE)
    this.bin = { x: fpx - 9, y: fpy + 7 };         // beside Store's door (SW)
    for (const o of [this.bank, this.trader, this.bin]) if (this.inBounds(o.x, o.y)) this.props[this.idx(o.x, o.y)] = null;

    // ---- spawn house (just north of the farm) ----
    this.house = { x: fc.x - 1, y: fc.y - 7, w: 3, h: 3 }; // match the other buildings' footprint (was 5x4, rendered oversized)
    const ho = this.house;
    const h1x = ho.x + ho.w - 1, h1y = ho.y + ho.h - 1;
    // clear an apron around the house
    for (let y = ho.y - 1; y <= h1y + 2; y++)
      for (let x = ho.x - 1; x <= h1x + 1; x++) {
        if (!this.inBounds(x, y)) continue;
        const i = this.idx(x, y);
        this.props[i] = null;
        if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS;
      }
    // stone foundation under the house + a porch row in front
    for (let y = ho.y; y <= h1y + 1; y++)
      for (let x = ho.x; x <= h1x; x++)
        if (this.inBounds(x, y)) this.ground[this.idx(x, y)] = T.STONE;

    this.houseDoor = { x: ho.x + (ho.w >> 1), y: h1y }; // front-centre tile
    this.spawn = { x: this.houseDoor.x, y: h1y + 1 };    // on the porch
    this.npc = { x: this.houseDoor.x + 2, y: h1y + 1, name: "Elder Rowan" }; // tutorial guide by the porch
    // dirt path from the porch down to the farm
    for (let y = h1y + 2; y <= fc.y; y++)
      if (this.inBounds(this.houseDoor.x, y)) this.ground[this.idx(this.houseDoor.x, y)] = T.DIRT;
    // a small PERSONAL farm plot beside the house (so the tutorial "till + plant" has a patch to hand)
    this.homePlot = { x0: ho.x + ho.w + 1, y0: ho.y + 1, x1: ho.x + ho.w + 3, y1: ho.y + 3 };
    { const p = this.homePlot;
      for (let y = p.y0; y <= p.y1; y++) for (let x = p.x0; x <= p.x1; x++) if (this.inBounds(x, y)) {
        const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] !== T.WATER) this.ground[i] = T.FARMLAND;
      }
    }

    // ---- fishing pond + dock, south-east of the farm ----
    const pond = { x: fc.x + 9, y: fc.y + 7, r: 3.6 };
    for (let dy = -5; dy <= 5; dy++)
      for (let dx = -5; dx <= 5; dx++) {
        const x = pond.x + dx, y = pond.y + dy;
        if (this.inBounds(x, y) && Math.hypot(dx, dy) <= pond.r) {
          this.ground[this.idx(x, y)] = T.WATER; this.props[this.idx(x, y)] = null;
        }
      }
    // sandy rim around the pond
    for (let dy = -5; dy <= 5; dy++)
      for (let dx = -5; dx <= 5; dx++) {
        const x = pond.x + dx, y = pond.y + dy; if (!this.inBounds(x, y)) continue;
        const i = this.idx(x, y);
        if (this.ground[i] === T.GRASS &&
            (this.isWater(x + 1, y) || this.isWater(x - 1, y) || this.isWater(x, y + 1) || this.isWater(x, y - 1)))
          this.ground[i] = T.SAND;
      }
    // plank dock reaching out over the water
    const dockY = pond.y - 1, dockX0 = pond.x - 4;
    for (let dx = 0; dx <= 6; dx++) {
      const x = dockX0 + dx;
      if (this.inBounds(x, dockY)) { this.ground[this.idx(x, dockY)] = T.DOCK; this.props[this.idx(x, dockY)] = null; }
    }
    this.dock = { x: dockX0, y: dockY, len: 7 };

    // ---- shop buildings ringing the spawn plaza + a little village to the west ----
    this.houses = [
      { x: fpx - 10, y: fpy - 8, foot: 4, model: "bank", face: "se" },    // NW — entrance faces EAST
      { x: fpx + 5, y: fpy - 7, foot: 3, model: "armory", face: "se" },   // NE — entrance faces EAST
      { x: fpx - 9, y: fpy + 4, foot: 3, model: "store" },    // SW
      { x: fpx + 5, y: fpy + 5, foot: 3, model: "apothecary", face: "se" }, // SE — the Potions Master's shop; entrance faces EAST (clear of Pol's cottage + the pond)
      { x: 49 + SX, y: 24 + SY, foot: 5, model: "church" }, // NE of the spawn house — the Prayer chapel (interior altar + an outdoor altar beside it; site chosen clear of the baked live-map edits)
    ]; // (decorative no-NPC cottage + cabin removed — purposeless clutter by the bank)
    for (const b of this.houses) {
      // clear an apron, then lay a stone foundation under the footprint
      for (let y = b.y - 1; y <= b.y + b.foot; y++)
        for (let x = b.x - 1; x <= b.x + b.foot; x++) {
          if (!this.inBounds(x, y)) continue;
          const i = this.idx(x, y);
          this.props[i] = null;
          if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS;
        }
      for (let y = b.y; y < b.y + b.foot; y++)
        for (let x = b.x; x < b.x + b.foot; x++)
          if (this.inBounds(x, y)) this.ground[this.idx(x, y)] = T.STONE;
      // door tile (footprint edge cell — carved walkable in isSolid) + a dirt path in front of it.
      // se = door on the east (+x) wall; default sw = door on the south (+y) wall.
      b.door = { x: b.face === "se" ? b.x + b.foot - 1 : b.x + (b.foot >> 1), y: b.face === "se" ? b.y + (b.foot >> 1) : b.y + b.foot - 1 };
      const fx = b.face === "se" ? b.x + b.foot : b.x + (b.foot >> 1);
      const fy = b.face === "se" ? b.y + (b.foot >> 1) : b.y + b.foot;
      if (this.inBounds(fx, fy)) this.ground[this.idx(fx, fy)] = T.DIRT;
    }
    // enterable doorways: the front-centre footprint tile (carved walkable in isSolid),
    // stepped onto from the dirt path in front. Each leads to an interior.
    this.doors = this.houses.map((b) => ({ x: b.door.x, y: b.door.y, model: b.model, face: b.face })); // isSolid carves b.door walkable; face -> which wall the door/exit is on

    // ---- the church's outdoor stone ALTAR (Prayer recharge) — a WORLD-space tile so the server's
    // pray_altar handler can proximity-check it (this.altar). It sits on the church's cleared apron,
    // by the SW corner — 2 tiles from the door path, so praying from the doorway works too.
    {
      const ch = this.houses.find((b) => b.model === "church");
      this.altar = ch ? { x: ch.x, y: ch.y + ch.foot } : null;
      if (this.altar && this.inBounds(this.altar.x, this.altar.y)) {
        const ai = this.idx(this.altar.x, this.altar.y);
        this.props[ai] = { type: "altar" };
        if (this.ground[ai] === T.WATER) this.ground[ai] = T.GRASS;
      }
    }

    // ---- carve the world into a CROSS: corners = open water, arms = biome land ----
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const i = this.idx(x, y), bio = biomeAt(x, y);
      if (bio === "void") { this.ground[i] = T.WATER; this.props[i] = null; continue; } // corners
      if (bio === "town") continue;                       // centre keeps its terrain + structures
      const g = this.ground[i];
      this.props[i] = null;                               // arms: clear base props; biome props added next
      if (g === T.STONE || g === T.WOOD || g === T.DOCK) continue;
      if (bio === "snow") this.ground[i] = T.SNOW;
      else if (bio === "desert") this.ground[i] = T.SAND;
      else if (bio === "grass") this.ground[i] = T.GRASS;
      else if (bio === "wilderness") this.ground[i] = T.DGRASS;
      else if (bio === "lava") this.ground[i] = hash2(x, y, 7) > 0.6 ? T.LAVA : T.CHARCOAL;
    }
    // ---- populate each biome with themed flora/features (Minecraft-style) ----
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const bio = biomeAt(x, y);
      if (bio === "town" || bio === "void") continue;
      const i = this.idx(x, y);
      if (this.props[i] || this.isSolid(x, y)) continue;       // skip occupied/water/lava
      const g = this.ground[i];
      if (g === T.STONE || g === T.WOOD || g === T.DOCK) continue;
      const r = hash2(x, y, 13), r2 = hash2(x, y, 29);
      if (bio === "snow") {                                     // snowy pines + boulders + dead shrubs
        if (r > 0.84) this.props[i] = { type: "tree", variant: (r2 * 3) | 0 };
        else if (r > 0.79) this.props[i] = { type: "rock", variant: 0 };
        else if (r > 0.74) this.props[i] = { type: "deadbush" };
      } else if (bio === "desert") {                            // cacti, dead bushes, rocks — denser so it reads as a living desert, not bare sand
        if (r > 0.85) this.props[i] = { type: "cactus", variant: (r2 * 3) | 0 };
        else if (r > 0.76) this.props[i] = { type: "deadbush" };
        else if (r > 0.70) this.props[i] = { type: "rock", variant: (r2 > 0.5 ? 0 : 2) };
      } else if (bio === "grass") {                             // lush oaks + berry bushes
        if (r > 0.80) this.props[i] = { type: "tree", variant: (r2 * 3) | 0 };
        else if (r > 0.74) this.props[i] = { type: "bush", berries: r2 > 0.7 };
      } else if (bio === "wilderness") {                        // dense gnarled dark forest + mushrooms
        if (r > 0.72) this.props[i] = { type: "tree", variant: (r2 * 3) | 0 };
        else if (r > 0.68) this.props[i] = { type: "mushroom", variant: (r2 * 2) | 0 };
        else if (r > 0.64) this.props[i] = { type: "deadtree" };
      } else if (bio === "lava") {                              // basalt columns + charred trees
        if (r > 0.82) this.props[i] = { type: "rock", variant: 1 };
        else if (r > 0.76) this.props[i] = { type: "deadtree" };
      }
    }
    // land bridges so you can walk from the centre out into each arm (no water blocking)
    const cc = mapBounds("1_1"), mx = (cc.x0 + cc.x1) >> 1, my = (cc.y0 + cc.y1) >> 1;
    const lane = (x0, x1, y0, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { if (!this.inBounds(x, y)) continue; const i = this.idx(x, y); if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS; this.props[i] = null; } };
    lane(mx - 3, mx + 3, cc.y0 - 2, cc.y0 + 2); // north opening
    lane(mx - 3, mx + 3, cc.y1 - 3, cc.y1 + 1); // south opening
    lane(cc.x0 - 2, cc.x0 + 2, my - 3, my + 3); // west opening
    lane(cc.x1 - 3, cc.x1 + 1, my - 3, my + 3); // east opening

    // ---- a stone water fountain DEAD CENTRE of the mainland ----
    const fx = fc.x, fy = fc.y;
    // dry out natural lakes around the spawn so the plaza reads cleanly (pond is farther SE)
    for (let dy = -9; dy <= 9; dy++) for (let dx = -10; dx <= 10; dx++) {
      const x = fx + dx, y = fy + dy;
      if (this.inBounds(x, y) && Math.hypot(dx, dy) <= 9 && this.ground[this.idx(x, y)] === T.WATER) { this.ground[this.idx(x, y)] = T.GRASS; this.props[this.idx(x, y)] = null; }
    }
    for (let y = fy - 2; y <= fy + 2; y++) for (let x = fx - 2; x <= fx + 2; x++)
      if (this.inBounds(x, y)) { const i = this.idx(x, y); this.props[i] = null; this.ground[i] = T.STONE; } // paved plaza
    this.fountain = { x: fx, y: fy }; // the 3x3 basin is rendered as a voxel structure (see render._fountain)
    // stone paths linking the fountain to each shop door (the spawn plaza)
    const pave = (x0, y0, x1, y1) => { let x = x0, y = y0; for (let n = 0; n < 40; n++) { if (this.inBounds(x, y) && this.ground[this.idx(x, y)] !== T.WATER) { this.props[this.idx(x, y)] = null; this.ground[this.idx(x, y)] = T.STONE; } if (x === x1 && y === y1) break; if (x !== x1) x += Math.sign(x1 - x); else if (y !== y1) y += Math.sign(y1 - y); } };
    for (const o of [this.bank, this.trader, this.bin]) { pave(fx, fy, o.x, o.y); pave(fx - 1, fy, o.x, o.y); }
    this.trader = null; this.bin = null; // remove the NPC-less outdoor Store/Armoury shop triggers — shops open via their building keepers now (paths above already drawn)

    // (casino spinner wheel removed — user request)

    this.bed = null; // the bed lives inside the house now

    // ---- skill-teacher NPCs + their occupation homes, placed near their resource ----
    // (added LAST so the homes sit on top of the finished biome terrain). Each teacher
    // hands you the skill's tool and is rendered as a player-style character.
    const teachers = [
      { hx: 37, hy: 44, model: "cottage", nx: 36, ny: 51, name: "Maren the Farmer",     role: "farming",     tools: ["hoe", "seed", "can"], look: { skin: "#c89060", hair: "#8a5a2a", hairStyle: "ponytail", shirt: "#4a8a3a", pants: "#6a4a2a" } }, // NPC stands inside her farm (below)
      { hx: 64, hy: 38, model: "lodge",   nx: 64, ny: 42, name: "Bjorn the Woodcutter", role: "woodcutting", tools: ["axe"],               look: { skin: "#caa074", hair: "#7a4020", hairStyle: "short", shirt: "#b03a30", pants: "#5a4030" }, beard: true },
      { hx: 51, hy: 39, model: "hut",     nx: 48, ny: 42, name: "Doran the Miner",      role: "mining",      tools: ["pick"],              look: { skin: "#b88858", hair: "#3a2a1a", hairStyle: "short", shirt: "#6a6e74", pants: "#3a3e44" }, beard: true },
      { hx: 53, hy: 49, model: "hut",     nx: 51, ny: 52, name: "Wren the Fisher",      role: "fishing",     tools: ["rod"],               look: { skin: "#caa078", hair: "#caa84a", hairStyle: "long", shirt: "#3a7ab0", pants: "#3a4654" } },
      { hx: 40, hy: 49, model: "cottage", nx: 42, ny: 52, name: "Pol the Cook",         role: "cooking",     give: { flint: 2, wood: 6 }, face: "se", look: { skin: "#caa078", hair: "#5a3a1a", hairStyle: "short", shirt: "#ece4d4", pants: "#6a4a2a" } }, // npc moved off 44,51 — that tile is now the apothecary's corner
    ];
    this.npcs = [{ x: this.npc.x, y: this.npc.y, name: this.npc.name, role: "tutor", look: { skin: "#caa07a", hair: "#e4ded0", hairStyle: "long", shirt: "#46597e", pants: "#3a4866" }, beard: true }];
    for (const t of teachers) {
      const foot = 3, hx = t.hx + SX, hy = t.hy + SY, nx = t.nx + SX, ny = t.ny + SY; // shift the authored coords to the current centre
      for (let y = hy - 1; y <= hy + foot; y++) for (let x = hx - 1; x <= hx + foot; x++) { // clear an apron
        if (!this.inBounds(x, y)) continue; const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS;
      }
      for (let y = hy; y < hy + foot; y++) for (let x = hx; x < hx + foot; x++) if (this.inBounds(x, y)) this.ground[this.idx(x, y)] = T.STONE; // foundation
      const face = t.face === "se" ? "se" : "sw";
      const dx = face === "se" ? hx + foot - 1 : hx + (foot >> 1); // SE-facing -> door on the right wall
      const dy = face === "se" ? hy + (foot >> 1) : hy + foot - 1;
      const b = { x: hx, y: hy, foot, model: t.model, face, door: { x: dx, y: dy } };
      this.houses.push(b);
      this.doors.push({ x: dx, y: dy, model: t.model, face });
      for (let y = ny - 1; y <= ny + 1; y++) for (let x = nx - 1; x <= nx + 1; x++) { // clear the ground where the teacher stands (Bjorn used to spawn inside a biome tree)
        if (!this.inBounds(x, y)) continue; const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS;
      }
      this.npcs.push({ x: nx, y: ny, name: t.name, role: t.role, tools: t.tools, give: t.give, look: t.look, beard: t.beard });
    }
    // Potions Master — keeps shop at his APOTHECARY building (SE of the plaza). He stands
    // beside (never ON) the door-front tile so the doorway stays walkable; talking to him
    // opens the potions shop (role shop_potions). His interior is makeInterior("apothecary").
    {
      const ap = this.houses.find((b) => b.model === "apothecary");
      const px = ap ? ap.door.x + 1 : fpx + 9, py = ap ? ap.door.y + 1 : fpy + 5; // one tile SE of his east-facing door
      for (let y = py - 1; y <= py + 1; y++) for (let x = px - 1; x <= px + 1; x++) { if (!this.inBounds(x, y)) continue; const i = this.idx(x, y); if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS; this.props[i] = null; }
      this.npcs.push({ x: px, y: py, name: "Potions Master", role: "shop_potions", look: { skin: "#c89878", hair: "#4a2a5a", hairStyle: "long", shirt: "#6a3a8a", pants: "#3a2a4a" }, beard: true });
    }
    // safety: no NPC may sit in a PvP/wilderness zone (keeps teachers + shopkeepers out of the dangerous arms)
    this.npcs = this.npcs.filter((n) => !pvpZoneAt(n.x, n.y));

    // ---- spawn map: clear all the scattered natural water, then carve ONE big central pond ----
    for (let y = MAP_BANDS[1] + 1; y < MAP_BANDS[2]; y++) for (let x = MAP_BANDS[1] + 1; x < MAP_BANDS[2]; x++) {
      const i = this.idx(x, y);
      if (this.ground[i] === T.WATER) { this.ground[i] = T.GRASS; this.props[i] = null; }
    }
    // (pond removed — user request; the mainland stays dry)

    // ---- the Mine entrance: ONLY the cave-mouth object sits on the town surface; the cave
    // itself is a SEPARATE world (makeCaveWorld) that loads when you step into the mouth. ----
    this.caveMouth = { x: 54 + SX, y: 35 + SY };          // the cave-mouth object, set apart from Doran
    this.caveMouthOut = { x: 54 + SX, y: 36 + SY };       // where the ladder drops you back (just below the mouth)
    for (let y = 33 + SY; y <= 37 + SY; y++) for (let x = 52 + SX; x <= 56 + SX; x++) if (this.inBounds(x, y)) { // clear a grassy apron round the mouth
      const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS;
    }

    // ---- the Volcano rift: a portal at the top of the Wilderness (just below the lava) into a
    // SEPARATE volcano world (makeVolcanoWorld). Sits in the walkable wilderness (N arm). ----
    this.volcanoRift = { x: 40 + SX, y: LAVA_DEPTH + 2 };       // step on it to enter the volcano
    this.volcanoRiftOut = { x: 40 + SX, y: LAVA_DEPTH + 3 };    // where you return, just below the rift
    for (let y = LAVA_DEPTH + 1; y <= LAVA_DEPTH + 4; y++) for (let x = 37 + SX; x <= 43 + SX; x++) if (this.inBounds(x, y)) { // clear a charred apron round the rift
      const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] === T.LAVA) this.ground[i] = T.CHARCOAL;
    }

    // ---- the Wilderness TOP edge crosses into the Deep Wild along its WHOLE width (no lava maze now):
    // clear the top two rows of the N arm so every edge tile is walkable + crossable. ----
    this.deepWildEdge = { x: 40 + SX }; // fallback return x (the actual return uses where you crossed)
    for (let y = 0; y <= 1; y++) for (let x = MAP_BANDS[1]; x < MAP_BANDS[2]; x++) if (this.inBounds(x, y)) {
      const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] === T.WATER) this.ground[i] = T.DGRASS;
    }

    // ---- the Dunes SOUTH edge crosses into the Deep Dunes along its WHOLE width; clear the bottom two rows. ----
    this.deepDuneEdge = { x: 40 + SX }; // fallback return x
    for (let y = this.h - 2; y <= this.h - 1; y++) for (let x = MAP_BANDS[1]; x < MAP_BANDS[2]; x++) if (this.inBounds(x, y)) {
      const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] === T.WATER || this.ground[i] === T.DOCK) this.ground[i] = T.SAND;
    }

    // ---- Maren's fenced farm (cows + chickens roam inside; she works here), just south of her cottage ----
    this.farm = { x0: 33 + SX, y0: 48 + SY, x1: 39 + SX, y1: 54 + SY, gate: { x: 36 + SX, y: 48 + SY } };
    {
      const f = this.farm;
      for (let y = f.y0; y <= f.y1; y++) for (let x = f.x0; x <= f.x1; x++) if (this.inBounds(x, y)) { // clear the plot to grass
        const i = this.idx(x, y); this.props[i] = null; if (this.ground[i] === T.WATER) this.ground[i] = T.GRASS;
      }
      for (let y = f.y0 + 1; y < f.y1; y++) for (let x = f.x0 + 1; x < f.x1; x++) if (this.inBounds(x, y) && !this.props[this.idx(x, y)]) this.ground[this.idx(x, y)] = T.FARMLAND; // the plantable farm-plot rows (the ONLY tiles you can hoe)
      const fence = (x, y) => { if (this.inBounds(x, y) && !(x === f.gate.x && y === f.gate.y)) this.props[this.idx(x, y)] = { type: "fence" }; };
      for (let x = f.x0; x <= f.x1; x++) { fence(x, f.y0); fence(x, f.y1); } // top + bottom rails (gate gap in the top)
      for (let y = f.y0; y <= f.y1; y++) { fence(f.x0, y); fence(f.x1, y); } // left + right rails
    }
    // keep every map-piece edge clear of props so a tree/rock can't block a crossing (walk-to-edge teleport)
    for (let cr = 0; cr <= 2; cr++) for (let cc = 0; cc <= 2; cc++) {
      if (!isCrossCell(cc, cr)) continue;
      const x0 = MAP_BANDS[cc], x1 = MAP_BANDS[cc + 1], y0 = MAP_BANDS[cr], y1 = MAP_BANDS[cr + 1];
      for (let x = x0; x < x1; x++) { this.props[this.idx(x, y0)] = null; this.props[this.idx(x, y1 - 1)] = null; }
      for (let y = y0; y < y1; y++) { this.props[this.idx(x0, y)] = null; this.props[this.idx(x1 - 1, y)] = null; }
    }
  }

  isWater(x, y) { return this.inBounds(x, y) && this.ground[this.idx(x, y)] === T.WATER; }

  // Any tile inside a building's FULL footprint (INCLUDING the walkable door) — for spawn/placement
  // blocking, so mobs don't spawn/sit on a house and campfires can't be dropped on one. (isSolid
  // intentionally leaves the door walkable for players; this does NOT, since nothing should be placed there.)
  onBuilding(x, y) {
    if (this.house) { const h = this.house; if (x >= h.x && x <= h.x + h.w - 1 && y >= h.y && y <= h.y + h.h - 1) return true; }
    if (this.houses) { for (const b of this.houses) if (x >= b.x && x < b.x + b.foot && y >= b.y && y < b.y + b.foot) return true; }
    return false;
  }

  // Solid = can't walk through
  isSolid(x, y) {
    if (!this.inBounds(x, y)) return true;
    if (this.isWater(x, y)) return true;
    if (this.ground[this.idx(x, y)] === T.LAVA) return true; // can't walk on lava
    const p = this.props[this.idx(x, y)];
    if (p && (p.type === "tree" || p.type === "rock" || p.type === "cactus" || p.type === "deadtree" || p.type === "shack" || p.type === "fence")) return true;
    if (this.fountain && Math.abs(x - this.fountain.x) + Math.abs(y - this.fountain.y) <= 1) return true; // round basin: block the centre + 4 edges, leave the corners walkable so you can walk around it
    if (this.npcs) { for (const n of this.npcs) if (x === n.x && y === n.y) return true; } // NPCs (interact adjacent)
    // (bin/trader/bank interaction tiles are walkable now — no floating stalls; you trade
    //  by standing near each shop's door, proximity-checked client-side)
    // the house body is solid except its doorway
    if (this.house) {
      const ho = this.house;
      if (x >= ho.x && x <= ho.x + ho.w - 1 && y >= ho.y && y <= ho.y + ho.h - 1 &&
          !(x === this.houseDoor.x && y === this.houseDoor.y)) return true;
    }
    // decorative village houses are fully solid
    if (this.houses) {
      for (const b of this.houses) {
        const dx = b.door ? b.door.x : b.x + (b.foot >> 1), dy = b.door ? b.door.y : b.y + b.foot - 1;
        if (x >= b.x && x < b.x + b.foot && y >= b.y && y < b.y + b.foot && !(x === dx && y === dy)) return true; // door tile walkable
      }
    }
    return false;
  }

  till(x, y) {
    if (!this.inBounds(x, y)) return false;
    const i = this.idx(x, y);
    if (this.props[i]) return false;
    if (this.ground[i] === T.FARMLAND) { // farming is restricted to dedicated farm plots
      this.ground[i] = T.TILLED;
      return true;
    }
    return false;
  }

  plant(x, y, cropKey) {
    if (!this.inBounds(x, y)) return false;
    const i = this.idx(x, y);
    if (this.ground[i] !== T.TILLED) return false;
    if (this.crops.has(i)) return false;
    // optimistic plantAt/ripeAt so the growth timer shows INSTANTLY (server snapshot confirms/corrects);
    // 300000ms per stage-day matches the live server (server/index.js GROW_UNIT)
    const def = CROPS[cropKey], now = Date.now();
    this.crops.set(i, { crop: cropKey, stage: 0, growth: 0, watered: false, plantAt: now, ripeAt: def ? now + (def.stages - 1) * def.daysPerStage * 300000 : now });
    return true;
  }

  water(x, y) {
    if (!this.inBounds(x, y)) return false;
    const c = this.crops.get(this.idx(x, y));
    if (c && !c.watered) { c.watered = true; return true; }
    return false;
  }

  // Returns harvested crop key, or null
  harvest(x, y) {
    if (!this.inBounds(x, y)) return null;
    const i = this.idx(x, y);
    const c = this.crops.get(i);
    if (c && c.stage >= CROPS[c.crop].stages - 1) {
      this.crops.delete(i);
      this.ground[i] = T.FARMLAND; // reverts to the farm plot (needs re-tilling for the next crop)
      return c.crop;
    }
    return null;
  }

  // Chop / mine a prop; returns the loot type or null
  hitProp(x, y) {
    if (!this.inBounds(x, y)) return null;
    const i = this.idx(x, y);
    const p = this.props[i];
    if (!p) return null;
    if (p.type === "tree" || p.type === "rock") {
      p.hp = (Number(p.hp) || 0) - 1; // coerce: a NaN/undefined hp must still go <=0 and break, never loop forever
      if (p.hp <= 0) {
        if (p.type === "tree") { this.props[i] = { type: "stump", variant: p.variant }; return "wood"; }
        this.props[i] = null; return "stone";
      }
      return "hit";
    }
    if (p.type === "bush" && p.berries) {
      p.berries = false;
      return "berry";
    }
    return null;
  }

  // Advance one day: grow watered crops, dry them out.
  newDay() {
    for (const [i, c] of this.crops) {
      const def = CROPS[c.crop];
      if (c.watered && c.stage < def.stages - 1) {
        c.growth += 1;
        if (c.growth >= def.daysPerStage) {
          c.growth = 0;
          c.stage += 1;
        }
      }
      c.watered = false;
    }
  }
}

// A themed interior room you step into from a building door (bank/store/armory/house).
// Implements just enough of the World surface for movement/render/tools.
const INTERIOR_SOLID = { wall: 1, window: 1, painting: 1, lamp: 1, counter: 1, vault: 1, shelf: 1, rack: 1, anvil: 1, forge: 1, crate: 1, table: 1, barrel: 1, cauldron: 1, altar: 1, sofa: 1, sofaext: 1, armchair: 1, stove: 1 }; // sofaext = the wide sofa's second tile (invisible; the anchor draws the whole couch)
// the church interior's altar tile (back-centre of the 9x7 nave) — exported so the server's
// pray_altar handler can proximity-check a player praying INSIDE the church (interiors report
// interior-LOCAL coords to the server while `inside` is set).
export const CHURCH_ALTAR = { x: 4, y: 1 };
// Per-kind furniture layouts ([type, x, y, extra?]) for the 9x7 interior room. Pieces listed in
// INTERIOR_SOLID block movement; rugs/chairs/plants stay walkable décor. Every layout keeps BOTH
// possible exit corridors clear — the x=4 column down to a south (sw) door and the y=3 row across
// to an east (se) door — plus (4,1)/(4,3) beside the shopkeeper at (4,2), so either facing works.
// y=0 entries REPLACE back-wall segments (window/painting/lamp render as décor on a low wall).
const INTERIOR_FURNISH = {
  house: [ // cosy home: lounge (couch + wingback around a hearth rug), dining nook, bookshelf, pantry corner (bed added separately at 2,1)
    ["window", 2, 0], ["painting", 4, 0], ["lamp", 6, 0],
    ["sofaext", 4, 1], ["sofa", 5, 1, { wide: true }], // plush couch along the back wall, spanning (4,1)-(5,1)
    ["armchair", 6, 1, { color: "#4e6b3a" }],          // moss-green seat against the wall, beside the couch under the lamp
    ["rug", 4, 2, { big: true }],                      // hearth rug spanning (4,2)-(5,2), right in front of the couch (flat, walkable)
    ["shelf", 7, 1],
    ["table", 2, 4], ["chair", 3, 4], ["chair", 2, 5], // dining nook by the pantry
    ["stove", 7, 4], ["plant", 1, 3], ["crate", 1, 4], ["barrel", 1, 5], // stove: stand next to it to cook raw fish/meat
  ],
  store: [ // general store: stocked shelves behind a teller counter line, crates + barrels of goods
    ["window", 2, 0], ["painting", 4, 0], ["lamp", 6, 0],
    ["shelf", 2, 1], ["shelf", 3, 1], ["shelf", 5, 1], ["shelf", 6, 1],
    ["counter", 2, 2], ["counter", 3, 2], ["counter", 5, 2], ["counter", 6, 2],
    ["barrel", 1, 3], ["crate", 1, 4], ["crate", 1, 5], ["barrel", 7, 4], ["crate", 7, 5],
    ["rug", 4, 3],
  ],
  bank: [ // bank lobby: vaults + ledger shelves, teller counters, a writing desk, lobby plants, blue carpet
    ["painting", 2, 0], ["lamp", 4, 0], ["painting", 6, 0],
    ["vault", 2, 1], ["shelf", 3, 1], ["shelf", 5, 1], ["vault", 6, 1],
    ["counter", 2, 2], ["counter", 3, 2], ["counter", 5, 2], ["counter", 6, 2],
    ["plant", 1, 1], ["plant", 7, 1], ["table", 1, 4], ["chair", 1, 3],
    ["rug", 4, 3, { color: "#3a5a8c", edge: "rgba(20,40,80,0.5)" }],
  ],
  armory: [ // smithy: weapon racks behind the counter, forge + anvil corner, supply crates
    ["window", 2, 0], ["lamp", 4, 0], ["window", 6, 0],
    ["rack", 2, 1], ["rack", 3, 1], ["rack", 5, 1], ["shelf", 6, 1],
    ["counter", 2, 2], ["counter", 3, 2], ["counter", 5, 2], ["counter", 6, 2],
    ["anvil", 1, 4], ["forge", 1, 5], ["barrel", 1, 3], ["crate", 7, 4], ["crate", 7, 5],
    ["rug", 4, 3, { color: "#5a5e66", edge: "rgba(30,32,38,0.5)" }],
  ],
  apothecary: [ // herbalist: potion shelves, bubbling cauldron, potted herbs, moody lamps, purple carpet
    ["lamp", 2, 0], ["painting", 4, 0], ["lamp", 6, 0],
    ["shelf", 2, 1], ["shelf", 3, 1], ["shelf", 5, 1], ["shelf", 6, 1],
    ["counter", 2, 2], ["counter", 3, 2], ["counter", 5, 2], ["counter", 6, 2],
    ["plant", 1, 1], ["plant", 7, 1], ["plant", 1, 3], ["cauldron", 1, 4], ["barrel", 1, 5], ["crate", 7, 4],
    ["rug", 4, 3, { color: "#6a4a8a", edge: "rgba(60,30,90,0.5)" }],
  ],
  church: [ // chapel nave: stone altar at the back-centre under stained-glass windows, three pew rows flanking a crimson aisle runner, wall sconces
    ["window", 1, 0], ["window", 2, 0], ["painting", 4, 0], ["window", 6, 0], ["window", 7, 0], // stained-glass back wall + a central icon over the altar
    ["altar", CHURCH_ALTAR.x, CHURCH_ALTAR.y], ["lamp", 5, 1], // altar + a candle (the priest stands at 3,1 on the altar's left)
    ["plant", 1, 1], ["plant", 7, 1],
    ["chair", 2, 2], ["chair", 3, 2], ["chair", 5, 2], ["chair", 6, 2], // pews — three rows each side (chairs stay walkable décor)
    ["chair", 2, 3], ["chair", 3, 3], ["chair", 5, 3], ["chair", 6, 3],
    ["chair", 2, 4], ["chair", 3, 4], ["chair", 5, 4], ["chair", 6, 4],
    ["lamp", 1, 3], ["lamp", 7, 3], // wall sconces down the nave
    ["rug", 4, 2, { color: "#8a2f3c", edge: "rgba(90,20,30,0.5)" }], ["rug", 4, 3, { color: "#8a2f3c", edge: "rgba(90,20,30,0.5)" }], ["rug", 4, 4, { color: "#8a2f3c", edge: "rgba(90,20,30,0.5)" }], ["rug", 4, 5, { color: "#8a2f3c", edge: "rgba(90,20,30,0.5)" }], // crimson aisle runner from the doorway up to the altar
  ],
};
export function makeInterior(kind = "house", face = "sw") {
  const w = 9, h = 7;
  const ground = new Uint8Array(w * h).fill(kind === "church" ? T.STONE : T.WOOD); // the chapel gets a stone flagstone floor
  const props = new Array(w * h).fill(null);
  const idx = (x, y) => y * w + x;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
  // the doorway out sits on the wall matching the building's facing: SE/east -> east wall, else south wall.
  const east = face === "se";
  const exit = east ? { x: w - 1, y: h >> 1 } : { x: w >> 1, y: h - 1 };
  const spawnInside = east ? { x: w - 2, y: h >> 1 } : { x: w >> 1, y: h - 2 }; // 1 tile inside the doorway
  const put = (x, y, t, extra) => { props[idx(x, y)] = Object.assign({ type: t }, extra); };

  // inner = the two FAR edges (y=0 row + x=0 column) — rendered as tall backdrop walls the art
  // hangs on; the two near edges stay low so the camera sees into the room. The y-loop starts at 1
  // so it doesn't downgrade the (w-1, 0) corner the x-loop already marked tall.
  for (let x = 0; x < w; x++) { props[idx(x, 0)] = { type: "wall", inner: true }; props[idx(x, h - 1)] = { type: "wall" }; }
  for (let y = 1; y < h; y++) { props[idx(0, y)] = { type: "wall", inner: true }; props[idx(w - 1, y)] = { type: "wall" }; }
  // furnish the room from the per-kind layout (see INTERIOR_FURNISH above)
  for (const f of INTERIOR_FURNISH[kind] || INTERIOR_FURNISH.house) put(f[1], f[2], f[0], f[3]);
  put(exit.x, exit.y, "mat"); // doorway out (overwrites the wall segment; placed AFTER furnishing so nothing covers it)
  // homes keep a bed; shops get a clickable shopkeeper NPC who opens the matching shop UI on talk.
  let bed = null, npcs = null;
  const SHOPKEEP = {
    store:  { name: "Shopkeeper", role: "shop_store",  look: { skin: "#caa078", hair: "#5a3a1a", hairStyle: "short", shirt: "#3a7ab0", pants: "#3a4654" } },
    bank:   { name: "Banker",     role: "shop_bank",   look: { skin: "#c89060", hair: "#3a2a1a", hairStyle: "short", shirt: "#2e6e4e", pants: "#3a3e44" }, beard: true },
    armory: { name: "Armourer",   role: "shop_armory", look: { skin: "#b88858", hair: "#7a4020", hairStyle: "short", shirt: "#8a3a30", pants: "#4a3a2a" }, beard: true },
    apothecary: { name: "Potions Master", role: "shop_potions", look: { skin: "#c89878", hair: "#4a2a5a", hairStyle: "long", shirt: "#6a3a8a", pants: "#3a2a4a" }, beard: true },
  }[kind];
  if (SHOPKEEP) {
    npcs = [{ x: w >> 1, y: 2, ...SHOPKEEP }]; // in the counter-line gap at (4,2), off the doorway + reachable from spawn
    // a walkable carpet runner from the doorway to the counter, matching the kind's rug colour
    const rugDef = (INTERIOR_FURNISH[kind] || []).find((f) => f[0] === "rug");
    for (const [rx, ry] of (east ? [[5, 3], [6, 3]] : [[4, 4], [4, 5]])) put(rx, ry, "rug", rugDef && rugDef[3]);
  }
  else if (kind === "church") npcs = [{ x: 3, y: 1, name: "Priest", role: "priest", beard: true, look: { skin: "#c8a884", hair: "#dcdcdc", hairStyle: "short", shirt: "#ece6d4", pants: "#cfc8b4" } }]; // a robed priest at the altar's left — talk (from the aisle) to recharge prayer
  else bed = { x: 2, y: 1 }; // homes keep a bed; the church nave has none

  return {
    kind, w, h, ground, props, crops: new Map(),
    bed, npcs, exit, spawnInside,
    altar: kind === "church" ? { x: CHURCH_ALTAR.x, y: CHURCH_ALTAR.y } : null, // the temple nave's altar (server pray_altar proximity-checks this; without it the interior kneel was dead code)
    idx, inBounds,
    isWater() { return false; },
    isSolid(x, y) {
      if (!inBounds(x, y)) return true;
      const p = props[idx(x, y)];
      return !!(p && INTERIOR_SOLID[p.type]);
    },
    till() { return false; }, plant() { return false; }, water() { return false; },
    harvest() { return null; }, hitProp() { return null; }, newDay() {},
  };
}

// A standalone underground MINE world that loads when you step into the cave mouth (its own
// Colyseus room server-side, so ore is server-verified). DETERMINISTIC (server + client build
// the identical layout) — dark floor, rock walls, ore scattered organically with distinct types.
export function makeCaveWorld() {
  const w = 40, h = 34; // extended mine — bigger to explore, more ore (was 26x22)
  const ground = new Uint8Array(w * h).fill(T.CAVE);
  const props = new Array(w * h).fill(null);
  const idx = (x, y) => y * w + x;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
  const ch = (x, y, s) => { let n = (x * 374761393 + y * 668265263 + s * 1013904223) >>> 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = idx(x, y);
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { props[i] = { type: "rock", hp: 8, variant: (x + y) % 3, ore: null }; continue; } // sealed wall
    if (ch(x, y, 7) < 0.44) {                                          // organic ore (you mine through it)
      const o = ch(x, y, 13);
      const ore = o > 0.96 ? "gold" : o > 0.80 ? "iron" : o > 0.45 ? "coal" : null;
      props[i] = { type: "rock", hp: ore === "gold" ? 5 : 3, variant: Math.floor(ch(x, y, 21) * 3), ore };
    }
  }
  const exit = { x: w >> 1, y: h - 2 };                                // ladder back to the surface
  const spawnInside = { x: w >> 1, y: h - 3 };                         // you arrive here
  for (let y = h - 4; y <= h - 2; y++) for (let x = (w >> 1) - 2; x <= (w >> 1) + 2; x++) if (inBounds(x, y)) props[idx(x, y)] = null; // starting pocket
  return {
    kind: "cave", isCave: true, w, h, ground, props, crops: new Map(),
    exit, spawnInside, caveExit: exit,
    idx, inBounds,
    isWater() { return false; },
    isSolid(x, y) { if (!inBounds(x, y)) return true; const p = props[idx(x, y)]; return !!(p && (p.type === "rock" || p.type === "tree" || p.type === "wall")); },
    hitProp(x, y) { // mine ore: chip the rock, break it at hp 0 (the server grants the typed ore)
      if (!inBounds(x, y)) return null;
      const i = idx(x, y), p = props[i];
      if (!p || p.type !== "rock") return null;
      p.hp = (Number(p.hp) || 0) - 1; // coerce: a NaN/undefined hp must still go <=0 and break, never loop forever
      if (p.hp <= 0) { props[i] = null; return "stone"; }
      return "hit";
    },
    till() { return false; }, plant() { return false; }, water() { return false; },
    harvest() { return null; }, newDay() {},
  };
}

// The Volcano — a SEPARATE world north of the Wilderness (reached through a rift). A combat arena:
// charcoal floor, impassable lava pools, basalt columns; the server spawns demons/giants here.
export function makeVolcanoWorld() {
  const w = 30, h = 26;
  const ground = new Uint8Array(w * h).fill(T.CHARCOAL);
  const props = new Array(w * h).fill(null);
  const idx = (x, y) => y * w + x;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
  const ch = (x, y, s) => { let n = (x * 374761393 + y * 668265263 + s * 1013904223) >>> 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = idx(x, y);
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { props[i] = { type: "rock", hp: 99, variant: (x + y) % 3, ore: null }; continue; } // basalt wall
    const n = ch(x, y, 5);
    if (n > 0.82) ground[i] = T.LAVA;                                              // lava pool (impassable hazard)
    else if (n > 0.74) props[i] = { type: "rock", hp: 99, variant: Math.floor(ch(x, y, 9) * 3), ore: null }; // basalt column
  }
  const exit = { x: w >> 1, y: h - 2 };          // rift back to the Wilderness
  const spawnInside = { x: w >> 1, y: h - 3 };
  for (let y = h - 5; y <= h - 2; y++) for (let x = (w >> 1) - 2; x <= (w >> 1) + 2; x++) if (inBounds(x, y)) { props[idx(x, y)] = null; ground[idx(x, y)] = T.CHARCOAL; } // safe arrival pocket
  const safe = { x0: (w >> 1) - 2, y0: h - 5, x1: (w >> 1) + 2, y1: h - 2 }; // no-aggro pocket around the rift/spawn (mobs won't target you here)
  return {
    kind: "volcano", isVolcano: true, isCave: true, w, h, ground, props, crops: new Map(), // isCave reuses the interior enter/exit plumbing
    exit, spawnInside, caveExit: exit, safe,
    inSafe(x, y) { return x >= safe.x0 && x <= safe.x1 && y >= safe.y0 && y <= safe.y1; }, // arena safe pocket — the server skips mob aggro here
    idx, inBounds,
    isWater() { return false; },
    isSolid(x, y) { if (!inBounds(x, y)) return true; if (ground[idx(x, y)] === T.LAVA) return true; const p = props[idx(x, y)]; return !!(p && (p.type === "rock" || p.type === "wall")); },
    hitProp() { return null; }, // basalt is unbreakable
    till() { return false; }, plant() { return false; }, water() { return false; },
    harvest() { return null; }, newDay() {},
  };
}

// Deep maps: SEPARATE worlds chained off the Wilderness (north), the Dunes (south), Frostpeak (west)
// and Greenwood (east). Each level is darker/denser/tougher. Reuse the cave interior plumbing (isCave).
// kind "wild" = gnarled dark forest; "desert" = dunes (+ pyramids, added by the server-side decorate);
// "snow" = frozen wastes (pines -> bare rock/ice, NO lava); "grass" = dense deep forest (thickening
// groves). You arrive at the shallow edge and descend at the far edge (desert deepens SOUTH/bottom;
// wild/snow/grass deepen NORTH/top).
export function makeDeepMap(kind, level) {
  const w = 36, h = 30, desert = kind === "desert", snow = kind === "snow", grass = kind === "grass";
  const baseTile = desert ? T.SAND : snow ? T.SNOW : T.DGRASS;
  const ground = new Uint8Array(w * h).fill(baseTile);
  const props = new Array(w * h).fill(null);
  const idx = (x, y) => y * w + x;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
  const ch = (x, y, s) => { let n = (x * 374761393 + y * 668265263 + (s + level * 97) * 1013904223) >>> 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  // Wilderness fire escalates by depth: II (L1) a hint of lava among dark trees, III (L2) lots of lava,
  // IV (L3) a firey hell. (deepReachable + the cleared corridor/edge bands below still guarantee a path.)
  const lavaChance = [0, 0.05, 0.18, 0.32][level] || 0;   // T.LAVA pool density per depth
  const charChance = [0, 0.10, 0.42, 0.66][level] || 0;   // scorched CHARCOAL floor density per depth
  // Deep Snow escalation: L1 sparse pines on snow -> L2 barer, more rock/ice -> L3 harsh frozen wastes (NO lava)
  const pineChance = [0, 0.08, 0.05, 0.02][level] || 0;   // living pines thin out with depth
  const iceChance  = [0, 0.03, 0.08, 0.13][level] || 0;   // "ice" boulders (rock props read as ice on snow) thicken
  const bareChance = [0, 0.02, 0.05, 0.09][level] || 0;   // frozen dead trees thicken
  // Deep Grass escalation: L1 woods -> L2 thick grove -> L3 heartwood (denser trees + undergrowth)
  const groveChance = [0, 0.10, 0.14, 0.18][level] || 0;  // tree density per depth
  const brushChance = [0, 0.05, 0.07, 0.09][level] || 0;  // bush undergrowth per depth
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = idx(x, y);
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { if (desert || snow) props[i] = { type: "rock", hp: 8, variant: (x + y) % 4, ore: null }; continue; } // border: rock wall in the Dunes + icy cliff in the Frost; OPEN ground in the Wilderness/Woods (out-of-bounds isSolid still pens you in)
    const r = ch(x, y, 7);
    if (desert) {
      if (r < 0.05) props[i] = { type: "cactus", variant: (ch(x, y, 3) * 3) | 0 };
      else if (r > 0.965) props[i] = { type: "rock", variant: (ch(x, y, 5) * 4) | 0, hp: 2, ore: null };
    } else if (snow) {
      // frozen wastes: snowy pines thin out while ice boulders + frozen dead trees take over with depth
      if (r < pineChance) props[i] = { type: "tree", variant: (ch(x, y, 3) * 3) | 0 };
      else if (ch(x, y, 11) < iceChance) props[i] = { type: "rock", variant: (ch(x, y, 5) * 4) | 0, hp: 2, ore: null };
      else if (ch(x, y, 13) < bareChance) props[i] = { type: "deadtree" };
    } else if (grass) {
      // deep forest: trees + bushes thicken with depth, carpeted with toadstools, ferns + old stumps
      // (the cleared bands/lane below keep it traversable). Undergrowth thickens the deeper you go.
      if (r < groveChance) props[i] = { type: "tree", variant: (ch(x, y, 3) * 3) | 0 };
      else if (ch(x, y, 9) < brushChance) props[i] = { type: "bush", variant: (ch(x, y, 15) * 3) | 0 };
      else if (ch(x, y, 17) < 0.03 + level * 0.012) props[i] = { type: "mushroom", variant: (ch(x, y, 4) * 3) | 0 }; // toadstools carpet the woods, thicker deeper
      else if (ch(x, y, 19) < 0.045) props[i] = { type: "plant", variant: (ch(x, y, 6) * 3) | 0 };                   // ferns / leafy undergrowth
      else if (ch(x, y, 21) < 0.012) props[i] = { type: "stump", variant: (ch(x, y, 8) * 2) | 0 };                   // old cut stumps
      else if (r > 0.985) props[i] = { type: "rock", variant: (ch(x, y, 5) * 4) | 0, hp: 2, ore: null };
    } else {
      // Deep Wild: dark dead forest at L1, charred + lava-flooded the deeper you go (level 1 -> 3)
      if (ch(x, y, 11) < lavaChance) { ground[i] = T.LAVA; }                                 // molten lava POOLS — a hint at II, lots at III, a firey hell at IV
      else {
        if (ch(x, y, 13) < charChance) ground[i] = T.CHARCOAL;                              // scorched ground — escalates sharply with depth
        if (r < 0.08 + level * 0.015) props[i] = { type: "deadtree" };                      // sparse DARK dead forest (a touch denser deeper) — open enough to roam freely
        else if (r > 0.93) props[i] = { type: "rock", variant: (ch(x, y, 5) * 4) | 0, hp: 2, ore: null };
        else if (r > 0.86) props[i] = { type: "bush", variant: (ch(x, y, 9) * 3) | 0 };
      }
    }
  }
  const cx = w >> 1, cy = h >> 1, base = baseTile;
  // ORIENTATION per chain: the vertical arms (Wilderness = N, Dunes = S) cross top<->bottom; the
  // HORIZONTAL arms (Frost = W, Greenwood = E) cross left<->right — so the entrance sits on the SAME
  // side the surface arm connects from, and each deeper level extends the arm's real direction.
  const H = grass || snow;                 // horizontal chain (Greenwood east / Frost west)?
  const axis = H ? "h" : "v";
  let back, spawnInside, deeper, safe;
  if (desert) {                            // Dunes = S arm: enter from the N edge, descend S
    back = { x: cx, y: 1 }; spawnInside = { x: cx, y: 3 }; deeper = level < 3 ? { x: cx, y: h - 2 } : null; safe = { x0: cx - 2, y0: 1, x1: cx + 2, y1: 3 };
  } else if (grass) {                       // Greenwood = E arm: enter from the W edge, descend E
    back = { x: 1, y: cy }; spawnInside = { x: 3, y: cy }; deeper = level < 3 ? { x: w - 2, y: cy } : null; safe = { x0: 1, y0: cy - 2, x1: 3, y1: cy + 2 };
  } else if (snow) {                        // Frost = W arm: enter from the E edge, descend W
    back = { x: w - 2, y: cy }; spawnInside = { x: w - 4, y: cy }; deeper = level < 3 ? { x: 1, y: cy } : null; safe = { x0: w - 4, y0: cy - 2, x1: w - 2, y1: cy + 2 };
  } else {                                  // Wilderness = N arm: enter from the S edge, descend N
    back = { x: cx, y: h - 2 }; spawnInside = { x: cx, y: h - 3 }; deeper = level < 3 ? { x: cx, y: 1 } : null; safe = { x0: cx - 2, y0: h - 4, x1: cx + 2, y1: h - 2 };
  }
  // arrive 1 tile INSIDE the deep edge when climbing back UP (no instant re-descend)
  const arriveDeep = !deeper ? null : (H ? { x: deeper.x === 1 ? deeper.x + 1 : deeper.x - 1, y: cy } : { x: cx, y: deeper.y === 1 ? deeper.y + 1 : deeper.y - 1 });
  const declear = (i) => { props[i] = null; if (ground[i] === T.LAVA) ground[i] = base; }; // clear a prop + any lava
  const clear = (px, py) => { for (let yy = py - 1; yy <= py + 1; yy++) for (let xx = px - 2; xx <= px + 2; xx++) if (inBounds(xx, yy)) declear(idx(xx, yy)); };
  clear(back.x, back.y); clear(spawnInside.x, spawnInside.y); if (deeper) clear(deeper.x, deeper.y);
  // open walkable BANDS along BOTH crossing edges + a central lane linking them, so the deeper/back
  // edge is approachable from ANY position (not just a central corridor) — guarantees an edge-to-edge path.
  if (axis === "v") {
    for (let yy = 1; yy <= 3; yy++) for (let xx = 1; xx < w - 1; xx++) declear(idx(xx, yy));
    for (let yy = h - 4; yy <= h - 2; yy++) for (let xx = 1; xx < w - 1; xx++) declear(idx(xx, yy));
    for (let yy = 1; yy < h - 1; yy++) declear(idx(cx, yy));
  } else {
    for (let xx = 1; xx <= 3; xx++) for (let yy = 1; yy < h - 1; yy++) declear(idx(xx, yy));
    for (let xx = w - 4; xx < w - 1; xx++) for (let yy = 1; yy < h - 1; yy++) declear(idx(xx, yy));
    for (let xx = 1; xx < w - 1; xx++) declear(idx(xx, cy));
  }
  if (desert) { // a pyramid landmark off to one side, on a cleared sandy plaza
    const px = (w * 0.3) | 0, py = (h * 0.5) | 0;
    clear(px, py); props[idx(px, py)] = { type: "pyramid" };
  }
  if (grass) { // a distinct landmark per Deep Woods level, in a cleared glade OFF the central (y=cy) lane so it never blocks the crossing
    const lx = (w * 0.5) | 0, ly = (cy - 6) | 0;                                   // upper-middle glade
    for (let yy = ly - 3; yy <= ly + 3; yy++) for (let xx = lx - 4; xx <= lx + 4; xx++) if (inBounds(xx, yy)) declear(idx(xx, yy)); // clear the glade
    const ringOf = (type, rad, extra) => { for (let a = 0; a < 6.28; a += Math.PI / 6) { const px = Math.round(lx + Math.cos(a) * rad), py = Math.round(ly + Math.sin(a) * rad * 0.62); if (inBounds(px, py)) props[idx(px, py)] = { type, ...(extra || {}) }; } };
    if (level === 1) { ringOf("mushroom", 3, { variant: 1 }); props[idx(lx, ly)] = { type: "mushroom", variant: 2 }; }          // I: a fairy ring of toadstools
    else if (level === 2) { props[idx(lx, ly)] = { type: "shack" }; for (let k = 0; k < 6; k++) { const px = lx - 3 + ((ch(k, ly, 2) * 7) | 0), py = ly - 2 + ((ch(px, k, 3) * 5) | 0); if (inBounds(px, py) && !(px === lx && py === ly)) props[idx(px, py)] = { type: "stump", variant: (ch(px, py, 4) * 2) | 0 }; } } // II: a woodcutter's camp — a shack ringed by cut stumps
    else { ringOf("rock", 4, { variant: 2, hp: 8, ore: null }); props[idx(lx, ly)] = { type: "stump", variant: 1 }; }          // III: the Heartwood — a ring of ancient standing stones around a central stump-shrine (grey reads clearly against the green)
  }
  return {
    kind: "deep", isCave: true, isDeep: true, deepKind: kind, deepLevel: level, axis, w, h, ground, props, crops: new Map(),
    exit: back, back, spawnInside, deeper, arriveDeep, caveExit: back, safe,
    inSafe(x, y) { return x >= safe.x0 && x <= safe.x1 && y >= safe.y0 && y <= safe.y1; }, // arena safe pocket — the server skips mob aggro here
    idx, inBounds,
    isWater() { return false; },
    isSolid(x, y) { if (!inBounds(x, y)) return true; if (ground[idx(x, y)] === T.LAVA) return true; const p = props[idx(x, y)]; return !!(p && (p.type === "rock" || p.type === "tree" || p.type === "deadtree" || p.type === "wall" || p.type === "pyramid" || p.type === "cactus")); },
    hitProp(x, y) {
      if (!inBounds(x, y)) return null;
      const i = idx(x, y), p = props[i];
      if (!p) return null;
      if (p.type === "tree") { props[i] = { type: "stump", variant: p.variant }; return "wood"; }
      if (p.type === "rock") { p.hp -= 1; if (p.hp <= 0) { props[i] = null; return "stone"; } return "hit"; }
      if (p.type === "bush") { props[i] = null; return "berry"; }
      return null;
    },
    till() { return false; }, plant() { return false; }, water() { return false; },
    harvest() { return null; }, newDay() {},
  };
}
