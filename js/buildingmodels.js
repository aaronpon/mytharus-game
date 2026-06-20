// Voxel building models — authored in the same box format as the mobs (voxelmodels.js)
// and rendered through voxel.js's voxelSprite, so the village matches the crisp
// voxel-cube look. Coords: x = width, y = depth (front toward LOW y so the door faces
// the camera / +screen), z = up. Walls are hollow (perimeter only) to keep voxel counts
// down; the door is a dark closed slab (these are decorative, non-enterable). `foot`
// is the collision/placement footprint in TILES; `scale` sizes the sprite vs zoom.

export const BUILDING_MODELS = {
  // cosy plaster cottage with a red hip roof
  cottage: {
    scale: 0.8, foot: 3,
    glass: ["g"],
    palette: {
      w: "#f1e7d0", b: "#a07c52", r: "#c8603f", p: "#a84830", d: "#7a4a28", dd: "#542f16",
      g: "#bfe2f0", tr: "#f7f2e6", sh: "#6f9a6a", fb: "#6a4528", f1: "#e0584f", f2: "#f3c63a",
      f3: "#e58ab0", lt: "#ffd24a", c: "#a06a50", k: "#4a3420", v: "#5a9a45", vd: "#140f0a", hd: "#d8b24a",
    },
    boxes: [
      [1, 9, 0, 9, 9, 8, "w"], [1, 1, 0, 1, 9, 8, "w"], [9, 1, 0, 9, 9, 8, "w"], // cream plaster walls
      [1, 1, 0, 3, 1, 8, "w"], [7, 1, 0, 9, 1, 8, "w"], [4, 1, 7, 6, 1, 8, "w"], // front split for door (gap z0-6)
      // delicate half-timber framing
      [1, 0, 0, 1, 0, 8, "b"], [9, 0, 0, 9, 0, 8, "b"], [1, 0, 4, 9, 0, 4, "b"], [1, 0, 8, 9, 0, 8, "b"], [1, 0, 0, 9, 0, 0, "b"],
      [1, 1, 0, 1, 1, 8, "b"], [9, 1, 0, 9, 1, 8, "b"], [1, 9, 0, 1, 9, 8, "b"], [9, 9, 0, 9, 9, 8, "b"], // corner posts
      // doorway: dark transom recess + a paneled wooden door (handle + fanlight) + frame
      [4, 2, 0, 6, 2, 6, "vd"],                                 // dark recess (shows above the door as a transom)
      [4, 1, 0, 6, 1, 5, "d"], [4, 1, 0, 4, 1, 5, "dd"], [6, 1, 0, 6, 1, 5, "dd"], [4, 1, 3, 6, 1, 3, "dd"], // door leaf + stiles + rail
      [5, 1, 4, 5, 1, 4, "g"], [6, 1, 2, 6, 1, 2, "hd"],       // fanlight pane + brass handle
      [3, 1, 0, 3, 1, 7, "k"], [7, 1, 0, 7, 1, 7, "k"], [3, 1, 7, 7, 1, 7, "k"], // door frame + lintel
      [3, 0, 6, 7, 0, 6, "r"], [3, 0, 7, 7, 0, 7, "p"],          // porch hood
      [7, 0, 0, 7, 0, 2, "k"], [7, 0, 3, 7, 0, 3, "lt"],         // lantern post + lit top
      // windows: glass + white trim + flower boxes with blooms
      [2, 1, 3, 3, 1, 5, "g"], [7, 1, 3, 8, 1, 5, "g"],
      [2, 1, 6, 3, 1, 6, "tr"], [7, 1, 6, 8, 1, 6, "tr"],       // white window heads
      [2, 0, 2, 3, 0, 2, "fb"], [7, 0, 2, 8, 0, 2, "fb"],       // flower boxes
      [2, 0, 3, 2, 0, 3, "f1"], [3, 0, 3, 3, 0, 3, "f2"], [7, 0, 3, 7, 0, 3, "f3"], [8, 0, 3, 8, 0, 3, "f1"], // blooms
      [0, 4, 3, 0, 4, 7, "v"], [0, 6, 5, 0, 6, 8, "v"],         // ivy on the side wall
      // gable roof: terracotta shingle bands + white fascia + ridge cap + finials
      [0, 0, 8, 10, 10, 8, "r"], [0, 0, 8, 10, 0, 8, "tr"], [0, 10, 8, 10, 10, 8, "tr"], // eave + white fascia
      [0, 1, 9, 10, 9, 9, "p"], [0, 2, 10, 10, 8, 10, "r"], [0, 3, 11, 10, 7, 11, "p"], [0, 4, 12, 10, 6, 12, "r"], [0, 5, 13, 10, 5, 13, "p"],
      [0, 5, 14, 10, 5, 14, "k"], [0, 5, 14, 0, 5, 15, "k"], [10, 5, 14, 10, 5, 15, "k"], // ridge cap + finials
      [2, 3, 8, 3, 4, 12, "c"], [2, 3, 12, 3, 4, 12, "k"],      // chimney + cap
    ],
  },
  // rustic log cabin
  cabin: {
    scale: 0.82, foot: 3,
    glass: ["g"],
    palette: {
      w: "#9a6e44", b: "#5a3a1c", r: "#6e4a30", p: "#553822", d: "#6a4523", dd: "#43290f",
      g: "#bfe2f0", tr: "#e8dcc4", fb: "#54361e", f1: "#e0584f", f2: "#f3c63a", f3: "#e58ab0",
      lt: "#ffd24a", s: "#8a8276", k: "#3a2614", v: "#5a9a45", vd: "#130e09", hd: "#d8b24a",
    },
    boxes: [
      [1, 9, 0, 9, 9, 8, "w"], [1, 1, 0, 1, 9, 8, "w"], [9, 1, 0, 9, 9, 8, "w"], // log walls
      [1, 1, 0, 3, 1, 8, "w"], [7, 1, 0, 9, 1, 8, "w"], [4, 1, 7, 6, 1, 8, "w"], // front split (door gap z0-6)
      [1, 0, 2, 9, 0, 2, "b"], [1, 0, 6, 9, 0, 6, "b"],          // log courses (sticks)
      [1, 1, 0, 1, 1, 8, "b"], [9, 1, 0, 9, 1, 8, "b"], [1, 9, 0, 1, 9, 8, "b"], [9, 9, 0, 9, 9, 8, "b"], // corner logs
      [4, 2, 0, 6, 2, 6, "vd"],                                  // transom recess
      [4, 1, 0, 6, 1, 5, "d"], [4, 1, 0, 4, 1, 5, "dd"], [6, 1, 0, 6, 1, 5, "dd"], [4, 1, 3, 6, 1, 3, "dd"], [5, 1, 4, 5, 1, 4, "g"], [6, 1, 2, 6, 1, 2, "hd"], // paneled door
      [3, 1, 0, 3, 1, 7, "k"], [7, 1, 0, 7, 1, 7, "k"], [3, 1, 7, 7, 1, 7, "k"],
      [3, 0, 6, 7, 0, 6, "r"], [3, 0, 7, 7, 0, 7, "p"],          // porch hood
      [7, 0, 0, 7, 0, 2, "k"], [7, 0, 3, 7, 0, 3, "lt"],         // lantern
      [2, 1, 3, 3, 1, 5, "g"], [7, 1, 3, 8, 1, 5, "g"],
      [2, 1, 6, 3, 1, 6, "tr"], [7, 1, 6, 8, 1, 6, "tr"],       // window heads
      [2, 0, 2, 3, 0, 2, "fb"], [7, 0, 2, 8, 0, 2, "fb"], [2, 0, 3, 2, 0, 3, "f1"], [3, 0, 3, 3, 0, 3, "f2"], [7, 0, 3, 7, 0, 3, "f3"], [8, 0, 3, 8, 0, 3, "f1"], // flower boxes
      [0, 4, 3, 0, 4, 7, "v"],                                    // ivy
      [0, 0, 8, 10, 10, 8, "r"], [0, 0, 8, 10, 0, 8, "tr"], [0, 10, 8, 10, 10, 8, "tr"],
      [0, 1, 9, 10, 9, 9, "p"], [0, 2, 10, 10, 8, 10, "r"], [0, 3, 11, 10, 7, 11, "p"], [0, 4, 12, 10, 6, 12, "r"], [0, 5, 13, 10, 5, 13, "p"],
      [0, 5, 14, 10, 5, 14, "k"], [0, 5, 14, 0, 5, 15, "k"], [10, 5, 14, 10, 5, 15, "k"],
      [2, 3, 8, 3, 4, 12, "s"], [2, 3, 12, 3, 4, 12, "k"],      // stone chimney + cap
    ],
  },
  // grand marble bank — columned portico, gold cornice + coin sign
  bank: {
    scale: 0.9, foot: 4,
    glass: ["g"],
    palette: { w: "#e4ded0", b: "#cfc8b6", r: "#59636f", p: "#474f5a", d: "#4a3522", g: "#8fc6df", s: "#9a948a", t: "#e8c33a", f: "#3a2a18", vd: "#100c08", dd: "#2e2014", hd: "#e8c33a" },
    boxes: [
      [1, 11, 0, 11, 11, 9, "w"], [1, 1, 0, 1, 11, 9, "w"], [11, 1, 0, 11, 11, 9, "w"], // back + sides (no base slab)
      [1, 1, 0, 4, 1, 9, "w"], [8, 1, 0, 11, 1, 9, "w"], [5, 1, 7, 7, 1, 9, "w"], // front split (door gap z0-6)
      [5, 2, 0, 7, 2, 6, "vd"], [4, 1, 6, 8, 1, 6, "f"],        // transom recess + lintel
      [5, 1, 0, 7, 1, 5, "d"], [5, 1, 0, 5, 1, 5, "dd"], [7, 1, 0, 7, 1, 5, "dd"], [5, 1, 3, 7, 1, 3, "dd"], [6, 1, 4, 6, 1, 4, "g"], [7, 1, 2, 7, 1, 2, "hd"], // grand panelled door
      [2, 1, 4, 3, 1, 7, "g"], [9, 1, 4, 10, 1, 7, "g"],                        // tall windows
      [1, 1, 4, 1, 1, 7, "f"], [11, 1, 4, 11, 1, 7, "f"],                       // pilaster trim
      [1, 0, 0, 1, 0, 8, "b"], [4, 0, 0, 4, 0, 8, "b"], [8, 0, 0, 8, 0, 8, "b"], [11, 0, 0, 11, 0, 8, "b"], // free-standing columns (sticks)
      [1, 0, 8, 1, 0, 9, "w"], [4, 0, 8, 4, 0, 9, "w"], [8, 0, 8, 8, 0, 9, "w"], [11, 0, 8, 11, 0, 9, "w"], // capitals
      [0, 0, 9, 12, 12, 9, "b"], [0, 0, 10, 12, 12, 10, "t"],                   // entablature + gold cornice
      [0, 0, 11, 12, 12, 11, "r"], [0, 0, 11, 12, 0, 11, "t"], [0, 12, 11, 12, 12, 11, "t"], // eave + gold fascia
      [0, 1, 12, 12, 11, 12, "p"], [0, 2, 13, 12, 10, 13, "r"], [0, 3, 14, 12, 9, 14, "p"], [0, 4, 15, 12, 8, 15, "r"], [0, 5, 16, 12, 7, 16, "p"], [0, 6, 17, 12, 6, 17, "r"], // gable slopes -> ridge
      [0, 6, 18, 0, 6, 19, "t"], [12, 6, 18, 12, 6, 19, "t"],                   // gold finials
      [5, 1, 11, 7, 1, 13, "t"],                                                // gold coin sign on the gable front
    ],
  },
  // timber general store — striped awning, barrels, hanging sign
  store: {
    scale: 0.85, foot: 3,
    glass: ["g"],
    palette: { w: "#caa46a", b: "#7a5230", r: "#8a3b32", p: "#6e2e28", d: "#46301a", g: "#bfe2f0", s: "#8a8276", a: "#d23b32", a2: "#f0ece0", k: "#5a3a1c", tr: "#f4eedd", fb: "#5a3a1c", f1: "#e0584f", f2: "#f3c63a", f3: "#e58ab0", vd: "#150f0a", dd: "#2e1f10", hd: "#d8b24a" },
    boxes: [
      [1, 9, 0, 9, 9, 9, "w"], [1, 1, 0, 1, 9, 9, "w"], [9, 1, 0, 9, 9, 9, "w"], // walls (no base slab)
      [1, 1, 0, 3, 1, 9, "w"], [7, 1, 0, 9, 1, 9, "w"], [4, 1, 7, 6, 1, 9, "w"], // front split (door gap z0-6)
      [4, 2, 0, 6, 2, 6, "vd"],                                  // transom recess
      [4, 1, 0, 6, 1, 5, "d"], [4, 1, 0, 4, 1, 5, "dd"], [6, 1, 0, 6, 1, 5, "dd"], [4, 1, 3, 6, 1, 3, "dd"], [5, 1, 4, 5, 1, 4, "g"], [6, 1, 2, 6, 1, 2, "hd"], // paneled door
      [2, 1, 4, 3, 1, 6, "g"], [7, 1, 4, 8, 1, 6, "g"],          // shop windows
      [1, 0, 0, 1, 0, 9, "b"], [9, 0, 0, 9, 0, 9, "b"], [3, 0, 0, 3, 0, 9, "b"], [7, 0, 0, 7, 0, 9, "b"], // timber studs
      [1, 0, 3, 9, 0, 3, "b"], [1, 0, 8, 9, 0, 8, "b"], [1, 0, 0, 9, 0, 0, "b"], // mid-rail, plate, sill
      [1, 1, 0, 1, 1, 9, "b"], [9, 1, 0, 9, 1, 9, "b"], [1, 9, 0, 1, 9, 9, "b"], [9, 9, 0, 9, 9, 9, "b"], // corner posts
      [3, 1, 0, 3, 1, 7, "k"], [7, 1, 0, 7, 1, 7, "k"], [3, 1, 7, 7, 1, 7, "k"], // door frame
      [0, 0, 6, 10, 0, 6, "a"], [0, 0, 6, 1, 0, 6, "a2"], [4, 0, 6, 5, 0, 6, "a2"], [8, 0, 6, 9, 0, 6, "a2"], // striped awning
      [2, 0, 0, 2, 0, 2, "fb"], [3, 0, 0, 3, 0, 2, "fb"], [2, 0, 3, 2, 0, 3, "f2"], [3, 0, 3, 3, 0, 3, "f1"], // flower boxes by the door
      [4, 0, 7, 6, 0, 8, "k"],                                    // hanging sign
      [0, 0, 9, 10, 10, 9, "r"], [0, 0, 9, 10, 0, 9, "tr"], [0, 10, 9, 10, 10, 9, "tr"], // eave + white fascia
      [0, 1, 10, 10, 9, 10, "p"], [0, 2, 11, 10, 8, 11, "r"], [0, 3, 12, 10, 7, 12, "p"], [0, 4, 13, 10, 6, 13, "r"], [0, 5, 14, 10, 5, 14, "p"],
      [0, 5, 15, 10, 5, 15, "k"], [0, 5, 15, 0, 5, 16, "k"], [10, 5, 15, 10, 5, 16, "k"], // ridge cap + finials
    ],
  },
  // dark stone armoury — steel shield emblem, anvil, glowing forge chimney
  armory: {
    scale: 0.85, foot: 3,
    glass: ["g"],
    palette: { w: "#6e6a64", b: "#44423e", r: "#3a3836", p: "#2c2a28", d: "#6a4a2c", g: "#8f99a0", s: "#777067", m: "#c8ccd0", t: "#9aa0a6", e: "#ff7a2a", k: "#1f1c1a", vd: "#0c0b0a", dd: "#46301a", hd: "#e8c33a" },
    boxes: [
      [1, 9, 0, 9, 9, 9, "w"], [1, 1, 0, 1, 9, 9, "w"], [9, 1, 0, 9, 9, 9, "w"], // walls (no base slab)
      [1, 1, 0, 3, 1, 9, "w"], [7, 1, 0, 9, 1, 9, "w"], [4, 1, 7, 6, 1, 9, "w"], // front split (door gap z0-6)
      [4, 2, 0, 6, 2, 6, "vd"],                                  // transom recess
      [4, 1, 0, 6, 1, 5, "d"], [4, 1, 0, 4, 1, 5, "dd"], [6, 1, 0, 6, 1, 5, "dd"], [4, 1, 3, 6, 1, 3, "dd"], [5, 1, 4, 5, 1, 4, "g"], [6, 1, 2, 6, 1, 2, "hd"], // warm wood door (contrasts the dark stone)
      [2, 1, 4, 3, 1, 6, "g"], [7, 1, 4, 8, 1, 6, "g"],          // barred windows
      [1, 0, 0, 1, 0, 9, "b"], [9, 0, 0, 9, 0, 9, "b"], [3, 0, 0, 3, 0, 9, "b"], [7, 0, 0, 7, 0, 9, "b"], // iron straps (sticks)
      [1, 0, 3, 9, 0, 3, "b"], [1, 0, 8, 9, 0, 8, "b"],          // mid + top straps
      [1, 1, 0, 1, 1, 9, "b"], [9, 1, 0, 9, 1, 9, "b"], [1, 9, 0, 1, 9, 9, "b"], [9, 9, 0, 9, 9, 9, "b"], // corner posts
      [3, 1, 0, 3, 1, 7, "k"], [7, 1, 0, 7, 1, 7, "k"], [3, 1, 7, 7, 1, 7, "k"], // door frame
      [4, 1, 6, 6, 1, 8, "m"], [5, 1, 7, 5, 1, 9, "t"],          // steel shield + blade emblem
      [2, 0, 0, 3, 0, 0, "k"], [2, 0, 0, 2, 0, 1, "k"], [2, 0, 1, 4, 0, 1, "m"], // anvil
      [0, 0, 9, 10, 10, 9, "r"], [0, 0, 9, 10, 0, 9, "t"], [0, 10, 9, 10, 10, 9, "t"], // eave + steel fascia
      [0, 1, 10, 10, 9, 10, "p"], [0, 2, 11, 10, 8, 11, "r"], [0, 3, 12, 10, 7, 12, "p"], [0, 4, 13, 10, 6, 13, "r"], [0, 5, 14, 10, 5, 14, "p"],
      [0, 5, 15, 10, 5, 15, "k"], [0, 5, 15, 0, 5, 16, "k"], [10, 5, 15, 10, 5, 16, "k"], // ridge cap + finials
      [7, 7, 9, 8, 8, 14, "s"], [7, 7, 14, 8, 8, 14, "e"],       // forge chimney
    ],
  },
  // two-storey townhouse
  townhouse: {
    scale: 0.78, foot: 3,
    glass: ["g"],
    palette: {
      w: "#d2dae3", b: "#5a6470", r: "#4a5663", p: "#39434f", d: "#6a4a2c", dd: "#46301a",
      g: "#bfe2f0", tr: "#f4f2ea", fb: "#54422f", f1: "#e0584f", f2: "#f3c63a", f3: "#e58ab0",
      lt: "#ffd24a", s: "#7a7268", t: "#d4ac0d", k: "#333a42", vd: "#0f0c0a", hd: "#d8b24a",
    },
    boxes: [
      [1, 9, 0, 9, 9, 13, "w"], [1, 1, 0, 1, 9, 13, "w"], [9, 1, 0, 9, 9, 13, "w"], // walls
      [1, 1, 0, 3, 1, 13, "w"], [7, 1, 0, 9, 1, 13, "w"], [4, 1, 7, 6, 1, 13, "w"], // front split (door gap z0-6)
      [1, 0, 0, 1, 0, 13, "b"], [9, 0, 0, 9, 0, 13, "b"], [3, 0, 0, 3, 0, 13, "b"], [7, 0, 0, 7, 0, 13, "b"], // studs
      [1, 0, 7, 9, 0, 7, "t"], [1, 0, 12, 9, 0, 12, "b"], [1, 0, 0, 9, 0, 0, "b"], // gold storey band, plate, sill
      [1, 1, 0, 1, 1, 13, "b"], [9, 1, 0, 9, 1, 13, "b"], [1, 9, 0, 1, 9, 13, "b"], [9, 9, 0, 9, 9, 13, "b"], // corners
      [4, 2, 0, 6, 2, 6, "vd"],                                  // transom recess
      [4, 1, 0, 6, 1, 5, "d"], [4, 1, 0, 4, 1, 5, "dd"], [6, 1, 0, 6, 1, 5, "dd"], [4, 1, 3, 6, 1, 3, "dd"], [5, 1, 4, 5, 1, 4, "g"], [6, 1, 2, 6, 1, 2, "hd"], // paneled door
      [3, 1, 0, 3, 1, 7, "k"], [7, 1, 0, 7, 1, 7, "k"], [3, 1, 7, 7, 1, 7, "k"],
      [3, 0, 6, 7, 0, 6, "r"],                                    // door hood
      [7, 0, 0, 7, 0, 2, "k"], [7, 0, 3, 7, 0, 3, "lt"],         // lantern
      [2, 1, 3, 3, 1, 5, "g"], [7, 1, 3, 8, 1, 5, "g"],          // ground windows
      [2, 1, 9, 3, 1, 11, "g"], [7, 1, 9, 8, 1, 11, "g"], [4, 1, 9, 6, 1, 11, "g"], // upper windows
      [2, 1, 6, 3, 1, 6, "tr"], [7, 1, 6, 8, 1, 6, "tr"], [2, 1, 12, 3, 1, 12, "tr"], [7, 1, 12, 8, 1, 12, "tr"], [4, 1, 12, 6, 1, 12, "tr"], // window heads
      [2, 0, 8, 3, 0, 8, "fb"], [7, 0, 8, 8, 0, 8, "fb"], [2, 0, 9, 2, 0, 9, "f1"], [3, 0, 9, 3, 0, 9, "f2"], [7, 0, 9, 7, 0, 9, "f3"], [8, 0, 9, 8, 0, 9, "f1"], // upper flower boxes
      [0, 0, 13, 10, 10, 13, "r"], [0, 0, 13, 10, 0, 13, "tr"], [0, 10, 13, 10, 10, 13, "tr"],
      [0, 1, 14, 10, 9, 14, "p"], [0, 2, 15, 10, 8, 15, "r"], [0, 3, 16, 10, 7, 16, "p"], [0, 4, 17, 10, 6, 17, "r"], [0, 5, 18, 10, 5, 18, "p"],
      [0, 5, 19, 10, 5, 19, "k"], [0, 5, 19, 0, 5, 20, "k"], [10, 5, 19, 10, 5, 20, "k"], // ridge + finials
      [2, 3, 13, 3, 4, 17, "s"], [2, 3, 17, 3, 4, 17, "k"],     // chimney + cap
    ],
  },
};
