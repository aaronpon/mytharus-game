import { fbm, hash2, makeRng } from "./noise.js";

// Ground tile types
export const T = {
  WATER: 0,
  SAND:  1,
  GRASS: 2,
  DIRT:  3,   // worn path
  TILLED: 4,  // hoed soil, ready for seeds
};

// Crop definitions: stages of growth, days per stage, sell value, seed cost
export const CROPS = {
  turnip:    { name: "Turnip",    stages: 4, daysPerStage: 1, sell: 60,  seed: 20, color: "#c9b6e4" },
  potato:    { name: "Potato",    stages: 5, daysPerStage: 1, sell: 90,  seed: 30, color: "#d8c98a" },
  carrot:    { name: "Carrot",    stages: 4, daysPerStage: 1, sell: 75,  seed: 25, color: "#d68a4c" },
  pumpkin:   { name: "Pumpkin",   stages: 6, daysPerStage: 2, sell: 320, seed: 60, color: "#cf7b34" },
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
            this.props[i] = { type: "rock", variant: (r * 50 | 0) % 2, hp: 2 };
          } else if (m > 0.52 && r > 0.9) {
            this.props[i] = { type: "bush", variant: 0, berries: r > 0.95 };
          }
        }
      }
    }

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

    // Place the bed (home) just NW of center
    this.bed = { x: fc.x - 2, y: fc.y - 2 };

    // Shipping bin (sell point) just E of center
    this.bin = { x: fc.x + 3, y: fc.y };
    this.props[this.idx(this.bin.x, this.bin.y)] = null;
  }

  isWater(x, y) { return this.inBounds(x, y) && this.ground[this.idx(x, y)] === T.WATER; }

  // Solid = can't walk through
  isSolid(x, y) {
    if (!this.inBounds(x, y)) return true;
    if (this.isWater(x, y)) return true;
    const p = this.props[this.idx(x, y)];
    if (p && (p.type === "tree" || p.type === "rock")) return true;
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
        this.props[i] = null;
        return p.type === "tree" ? "wood" : "stone";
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
