import { fbm, hash2, makeRng } from "./noise.js";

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
};

// Map sharding: the 80×80 world is cut into 4 pieces, each its own server room and the
// only piece you see/sync at a time. The split is at 54 (not 40) so the central town
// (farm/shops/bank/pond/village) sits WHOLE inside the NW piece "0_0"; the other three
// pieces are the eastern/southern wilderness.
export const MAP_SPLIT = 54;
export function mapIdAt(gx, gy) { return `${gx < MAP_SPLIT ? 0 : 1}_${gy < MAP_SPLIT ? 0 : 1}`; }
export function mapBounds(id) {
  const [bx, by] = String(id).split("_").map(Number);
  return { x0: bx ? MAP_SPLIT : 0, x1: bx ? 80 : MAP_SPLIT, y0: by ? MAP_SPLIT : 0, y1: by ? 80 : MAP_SPLIT };
}

// Biomes (RuneScape-flavoured): NW town/grass · SW snow · SE desert · NE dark forest,
// with a lava pit along the NE north edge (demons + giants).
export const LAVA_DEPTH = 16; // how far south the lava pit reaches into the NE piece
export function biomeAt(x, y) {
  const east = x >= MAP_SPLIT, south = y >= MAP_SPLIT;
  if (!east && !south) return "town";   // NW
  if (!east && south) return "snow";    // SW
  if (east && south) return "desert";   // SE
  return y < LAVA_DEPTH ? "lava" : "forest"; // NE = dark forest + lava pit up north
}
export function pieceBiome(mapId) {     // a piece's primary biome (for mob spawns)
  const m = String(mapId);
  return m === "0_0" ? "town" : m === "0_1" ? "snow" : m === "1_1" ? "desert" : "forest";
}

// PvP zones — players can damage each other only inside these tile rectangles. The whole
// NE piece (the Dark Forest + Lava Pit) is the PvP wilderness.
export const PVP_ZONES = [
  { x: MAP_SPLIT, y: 0, w: 80 - MAP_SPLIT, h: MAP_SPLIT, name: "Dark Forest" },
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
export const FISH = {
  minnow:  { name: "Minnow",   value: 15,  color: "#9fb6c2", rarity: 1.0 },
  carp:    { name: "Carp",     value: 35,  color: "#a7895a", rarity: 0.8 },
  bass:    { name: "Bass",     value: 70,  color: "#6f8f6a", rarity: 0.6 },
  salmon:  { name: "Salmon",   value: 120, color: "#d98a6a", rarity: 0.35 },
  pufferfish: { name: "Pufferfish", value: 180, color: "#d8c24a", rarity: 0.18 },
  goldfish: { name: "Golden Fish", value: 450, color: "#f0c33a", rarity: 0.05 },
};

// Crop definitions: stages of growth, days per stage, sell value, seed cost
export const CROPS = {
  turnip:     { name: "Turnip",     stages: 4, daysPerStage: 1, sell: 60,  seed: 20, color: "#c9b6e4" },
  potato:     { name: "Potato",     stages: 5, daysPerStage: 1, sell: 90,  seed: 30, color: "#d8c98a" },
  carrot:     { name: "Carrot",     stages: 4, daysPerStage: 1, sell: 75,  seed: 25, color: "#d68a4c" },
  tomato:     { name: "Tomato",     stages: 5, daysPerStage: 1, sell: 110, seed: 35, color: "#d23b32" },
  strawberry: { name: "Strawberry", stages: 4, daysPerStage: 1, sell: 95,  seed: 30, color: "#e0506a" },
  corn:       { name: "Corn",       stages: 6, daysPerStage: 1, sell: 140, seed: 45, color: "#e8c33a" },
  wheat:      { name: "Wheat",      stages: 4, daysPerStage: 1, sell: 55,  seed: 18, color: "#d8c46a" },
  pumpkin:    { name: "Pumpkin",    stages: 6, daysPerStage: 2, sell: 320, seed: 60, color: "#cf7b34" },
  parsnip:    { name: "Parsnip",    stages: 4, daysPerStage: 1, sell: 50,  seed: 16, color: "#e6ddb8" },
  cauliflower:{ name: "Cauliflower",stages: 5, daysPerStage: 1, sell: 130, seed: 40, color: "#eef0e4" },
  kale:       { name: "Kale",       stages: 4, daysPerStage: 1, sell: 85,  seed: 28, color: "#4f8a45" },
  beet:       { name: "Beet",       stages: 4, daysPerStage: 1, sell: 80,  seed: 24, color: "#a23b66" },
  melon:      { name: "Melon",      stages: 6, daysPerStage: 2, sell: 260, seed: 50, color: "#5fae54" },
  blueberry:  { name: "Blueberry",  stages: 5, daysPerStage: 1, sell: 150, seed: 45, color: "#4a6bd0" },
  eggplant:   { name: "Eggplant",   stages: 5, daysPerStage: 1, sell: 120, seed: 38, color: "#7a3f9e" },
  grape:      { name: "Grape",      stages: 5, daysPerStage: 1, sell: 175, seed: 48, color: "#8e5fc4" },
  sunflower:  { name: "Sunflower",  stages: 5, daysPerStage: 1, sell: 100, seed: 32, color: "#f0c233" },
  hotpepper:  { name: "Hot Pepper", stages: 5, daysPerStage: 1, sell: 145, seed: 42, color: "#d63a2a" },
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

    // Shipping bin (sell point) just E of center
    this.bin = { x: fc.x + 3, y: fc.y };
    this.props[this.idx(this.bin.x, this.bin.y)] = null;

    // Gear trader (armor + weapons) just W of center
    this.trader = { x: fc.x - 4, y: fc.y };
    this.props[this.idx(this.trader.x, this.trader.y)] = null;

    // Bank vault (separate storage) just SE of center
    this.bank = { x: fc.x + 3, y: fc.y + 3 };
    this.props[this.idx(this.bank.x, this.bank.y)] = null;

    // ---- spawn house (just north of the farm) ----
    this.house = { x: fc.x - 2, y: fc.y - 8, w: 5, h: 4 };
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
    // dirt path from the porch down to the farm
    for (let y = h1y + 2; y <= fc.y; y++)
      if (this.inBounds(this.houseDoor.x, y)) this.ground[this.idx(this.houseDoor.x, y)] = T.DIRT;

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

    // ---- decorative voxel village, west of the farm ----
    this.houses = [
      { x: fc.x - 17, y: fc.y - 7, foot: 3, model: "cottage" },
      { x: fc.x - 17, y: fc.y - 1, foot: 3, model: "cabin" },
      { x: fc.x - 17, y: fc.y + 5, foot: 3, model: "townhouse" },
      { x: fc.x - 11, y: fc.y - 7, foot: 3, model: "cabin" },
      { x: fc.x - 11, y: fc.y + 5, foot: 3, model: "cottage" },
    ];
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
      // a little dirt path tile at the front (the door faces +y / down-left on screen)
      const fx = b.x + (b.foot >> 1), fy = b.y + b.foot;
      if (this.inBounds(fx, fy)) this.ground[this.idx(fx, fy)] = T.DIRT;
    }

    // ---- paint biomes over the wilderness pieces (NW town keeps its grass) ----
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const bio = biomeAt(x, y);
      if (bio === "town") continue;
      const i = this.idx(x, y), g = this.ground[i];
      if (g === T.WATER || g === T.STONE || g === T.WOOD || g === T.DOCK) continue;
      if (bio === "snow") this.ground[i] = T.SNOW;
      else if (bio === "desert") this.ground[i] = T.SAND;
      else if (bio === "forest") this.ground[i] = T.DGRASS;
      else if (bio === "lava") { this.ground[i] = hash2(x, y, 7) > 0.6 ? T.LAVA : T.CHARCOAL; this.props[i] = null; } // scorched
    }

    this.bed = null; // the bed lives inside the house now
  }

  isWater(x, y) { return this.inBounds(x, y) && this.ground[this.idx(x, y)] === T.WATER; }

  // Solid = can't walk through
  isSolid(x, y) {
    if (!this.inBounds(x, y)) return true;
    if (this.isWater(x, y)) return true;
    if (this.ground[this.idx(x, y)] === T.LAVA) return true; // can't walk on lava
    const p = this.props[this.idx(x, y)];
    if (p && (p.type === "tree" || p.type === "rock")) return true;
    // the shop stall + trader are solid (interact from an adjacent tile)
    if (this.bin && x === this.bin.x && y === this.bin.y) return true;
    if (this.trader && x === this.trader.x && y === this.trader.y) return true;
    if (this.bank && x === this.bank.x && y === this.bank.y) return true;
    // the house body is solid except its doorway
    if (this.house) {
      const ho = this.house;
      if (x >= ho.x && x <= ho.x + ho.w - 1 && y >= ho.y && y <= ho.y + ho.h - 1 &&
          !(x === this.houseDoor.x && y === this.houseDoor.y)) return true;
    }
    // decorative village houses are fully solid
    if (this.houses) {
      for (const b of this.houses)
        if (x >= b.x && x < b.x + b.foot && y >= b.y && y < b.y + b.foot) return true;
    }
    return false;
  }

  till(x, y) {
    if (!this.inBounds(x, y)) return false;
    const i = this.idx(x, y);
    if (this.props[i]) return false;
    if (this.ground[i] === T.GRASS || this.ground[i] === T.DIRT) {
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
    this.crops.set(i, { crop: cropKey, stage: 0, growth: 0, watered: false });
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
      this.ground[i] = T.DIRT; // soil reverts to path after harvest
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
      p.hp -= 1;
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

// A small, cosy interior room you step into from the house door.
// Implements just enough of the World surface for movement/render/tools.
export function makeInterior() {
  const w = 9, h = 7;
  const ground = new Uint8Array(w * h).fill(T.WOOD);
  const props = new Array(w * h).fill(null);
  const idx = (x, y) => y * w + x;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
  const exit = { x: w >> 1, y: h - 1 };

  // border walls
  for (let x = 0; x < w; x++) { props[idx(x, 0)] = { type: "wall", inner: true }; props[idx(x, h - 1)] = { type: "wall" }; }
  for (let y = 0; y < h; y++) { props[idx(0, y)] = { type: "wall" }; props[idx(w - 1, y)] = { type: "wall" }; }
  // doorway out
  props[idx(exit.x, exit.y)] = { type: "mat" };
  // furniture
  props[idx(6, 2)] = { type: "table" };
  props[idx(4, 3)] = { type: "rug" };
  const bed = { x: 2, y: 1 };

  return {
    kind: "interior", w, h, ground, props, crops: new Map(),
    bed, exit, spawnInside: { x: exit.x, y: exit.y - 1 },
    idx, inBounds,
    isWater() { return false; },
    isSolid(x, y) {
      if (!inBounds(x, y)) return true;
      const p = props[idx(x, y)];
      return !!(p && p.type === "wall");
    },
    // tools are no-ops indoors
    till() { return false; }, plant() { return false; }, water() { return false; },
    harvest() { return null; }, hitProp() { return null; }, newDay() {},
  };
}
