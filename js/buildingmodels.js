// Voxel building models — authored in the same box format as the mobs (voxelmodels.js)
// and rendered through voxel.js's voxelSprite, so the village matches the crisp
// voxel-cube look. Coords: x = width, y = depth (front toward LOW y so the door faces
// the camera / +screen), z = up. Walls are hollow (perimeter only) to keep voxel counts
// down; the door is a dark closed slab (these are decorative, non-enterable). `foot`
// is the collision/placement footprint in TILES; `scale` sizes the sprite vs zoom.

export const BUILDING_MODELS = {
  // cosy plaster cottage with a red hip roof
  cottage: {
    scale: 1.0, foot: 3,
    palette: { w: "#e9dfc6", b: "#6b4a2a", r: "#b04a3a", p: "#8f3b2e", d: "#5a3a22", g: "#8fc6df", s: "#8a8276", c: "#7a6a5a" },
    boxes: [
      [0, 0, 0, 11, 11, 0, "s"],                                  // stone foundation
      [1, 10, 1, 10, 10, 8, "w"], [1, 1, 1, 1, 10, 8, "w"], [10, 1, 1, 10, 10, 8, "w"], // back + sides
      [1, 1, 1, 4, 1, 8, "w"], [7, 1, 1, 10, 1, 8, "w"], [5, 1, 5, 6, 1, 8, "w"],        // front (split for door)
      [5, 1, 1, 6, 1, 4, "d"],                                    // door
      [2, 1, 4, 3, 1, 6, "g"], [8, 1, 4, 9, 1, 6, "g"],          // front windows
      [1, 4, 4, 1, 5, 6, "g"], [10, 6, 4, 10, 7, 6, "g"],        // side windows
      [1, 1, 1, 1, 1, 8, "b"], [10, 1, 1, 10, 1, 8, "b"], [1, 10, 1, 1, 10, 8, "b"], [10, 10, 1, 10, 10, 8, "b"], // corner beams
      [0, 0, 9, 11, 11, 9, "r"], [1, 1, 10, 10, 10, 10, "r"], [2, 2, 11, 9, 9, 11, "p"], // stepped hip roof
      [3, 3, 12, 8, 8, 12, "r"], [4, 4, 13, 7, 7, 13, "p"], [5, 5, 14, 6, 6, 14, "r"],
      [2, 3, 9, 3, 4, 13, "c"],                                   // chimney
    ],
  },
  // rustic log cabin
  cabin: {
    scale: 0.95, foot: 3,
    palette: { w: "#8a5e34", b: "#5a3a1c", r: "#4a3526", d: "#3a2614", g: "#a9c6b0", s: "#777067" },
    boxes: [
      [0, 0, 0, 9, 9, 0, "s"],
      [1, 8, 1, 8, 8, 7, "w"], [1, 1, 1, 1, 8, 7, "w"], [8, 1, 1, 8, 8, 7, "w"],
      [1, 1, 1, 3, 1, 7, "w"], [6, 1, 1, 8, 1, 7, "w"], [4, 1, 5, 5, 1, 7, "w"],
      [4, 1, 1, 5, 1, 4, "d"],
      [2, 1, 3, 3, 1, 5, "g"], [6, 1, 3, 7, 1, 5, "g"],
      [1, 1, 1, 1, 1, 7, "b"], [8, 1, 1, 8, 1, 7, "b"], [1, 8, 1, 1, 8, 7, "b"], [8, 8, 1, 8, 8, 7, "b"],
      [0, 0, 8, 9, 9, 8, "r"], [1, 1, 9, 8, 8, 9, "r"], [2, 2, 10, 7, 7, 10, "b"],
      [3, 3, 11, 6, 6, 11, "r"], [4, 4, 12, 5, 5, 12, "b"],
      [2, 2, 8, 2, 2, 11, "s"],                                   // stone chimney
    ],
  },
  // grand marble bank — columned portico, gold cornice + coin sign
  bank: {
    scale: 0.9, foot: 4,
    palette: { w: "#e4ded0", b: "#cfc8b6", r: "#59636f", p: "#474f5a", d: "#4a3522", g: "#8fc6df", s: "#9a948a", t: "#e8c33a" },
    boxes: [
      [0, 0, 0, 12, 12, 0, "s"],                                                // foundation
      [1, 11, 1, 11, 11, 9, "w"], [1, 1, 1, 1, 11, 9, "w"], [11, 1, 1, 11, 11, 9, "w"], // back + sides
      [1, 1, 1, 4, 1, 9, "w"], [8, 1, 1, 11, 1, 9, "w"], [5, 1, 6, 7, 1, 9, "w"], // front split for door
      [5, 1, 1, 7, 1, 5, "d"],                                                  // tall door
      [2, 1, 4, 3, 1, 6, "g"], [9, 1, 4, 10, 1, 6, "g"],                        // windows
      [1, 0, 1, 1, 0, 8, "b"], [4, 0, 1, 4, 0, 8, "b"], [8, 0, 1, 8, 0, 8, "b"], [11, 0, 1, 11, 0, 8, "b"], // 4 columns
      [0, 0, 8, 12, 0, 8, "w"], [0, 0, 9, 12, 0, 9, "t"],                       // entablature + gold cornice
      [1, 1, 9, 11, 11, 9, "t"],                                               // gold wall-top band
      [0, 0, 10, 12, 12, 10, "r"], [2, 2, 11, 10, 10, 11, "p"],                 // flat roof
      [5, 1, 9, 7, 1, 11, "t"],                                                 // gold coin sign over door
    ],
  },
  // timber general store — striped awning, barrels, hanging sign
  store: {
    scale: 0.95, foot: 3,
    palette: { w: "#caa46a", b: "#7a5230", r: "#8a3b32", p: "#6e2e28", d: "#4a3018", g: "#8fc6df", s: "#8a8276", a: "#d23b32", a2: "#f0ece0", k: "#5a3a1c" },
    boxes: [
      [0, 0, 0, 10, 10, 0, "s"],
      [1, 9, 1, 9, 9, 8, "w"], [1, 1, 1, 1, 9, 8, "w"], [9, 1, 1, 9, 9, 8, "w"],
      [1, 1, 1, 3, 1, 8, "w"], [7, 1, 1, 9, 1, 8, "w"], [4, 1, 5, 6, 1, 8, "w"],
      [4, 1, 1, 6, 1, 4, "d"],                                                  // door
      [2, 1, 3, 3, 1, 5, "g"], [7, 1, 3, 8, 1, 5, "g"],                         // shop windows
      [1, 1, 1, 1, 1, 8, "b"], [9, 1, 1, 9, 1, 8, "b"], [1, 9, 1, 1, 9, 8, "b"], [9, 9, 1, 9, 9, 8, "b"],
      [0, 0, 5, 10, 0, 5, "a"], [0, 0, 5, 1, 0, 5, "a2"], [4, 0, 5, 5, 0, 5, "a2"], [8, 0, 5, 9, 0, 5, "a2"], // striped awning
      [2, 0, 1, 2, 0, 3, "k"], [3, 0, 1, 3, 0, 3, "k"],                         // barrels by the door
      [4, 0, 6, 6, 0, 7, "k"],                                                  // hanging sign board
      [0, 0, 8, 10, 10, 8, "r"], [1, 1, 9, 9, 9, 9, "r"], [2, 2, 10, 8, 8, 10, "p"], [3, 3, 11, 7, 7, 11, "r"], // hip roof
    ],
  },
  // dark stone armoury — steel shield emblem, anvil, glowing forge chimney
  armory: {
    scale: 0.95, foot: 3,
    palette: { w: "#6e6a64", b: "#44423e", r: "#3a3836", p: "#2c2a28", d: "#26221e", g: "#8f99a0", s: "#777067", m: "#c8ccd0", t: "#9aa0a6", e: "#ff7a2a", k: "#1f1c1a" },
    boxes: [
      [0, 0, 0, 10, 10, 0, "s"],
      [1, 9, 1, 9, 9, 8, "w"], [1, 1, 1, 1, 9, 8, "w"], [9, 1, 1, 9, 9, 8, "w"],
      [1, 1, 1, 3, 1, 8, "w"], [7, 1, 1, 9, 1, 8, "w"], [4, 1, 6, 6, 1, 8, "w"],
      [4, 1, 1, 6, 1, 5, "d"],                                                  // iron door
      [2, 1, 3, 3, 1, 5, "g"], [7, 1, 3, 8, 1, 5, "g"],                         // barred windows
      [1, 1, 1, 1, 1, 8, "b"], [9, 1, 1, 9, 1, 8, "b"], [1, 9, 1, 1, 9, 8, "b"], [9, 9, 1, 9, 9, 8, "b"],
      [4, 1, 5, 6, 1, 7, "m"], [5, 1, 6, 5, 1, 8, "t"],                         // steel shield + blade emblem
      [2, 0, 1, 3, 0, 1, "k"], [2, 0, 1, 2, 0, 2, "k"], [2, 0, 2, 4, 0, 2, "m"], // anvil
      [8, 8, 8, 9, 9, 11, "s"], [8, 8, 11, 9, 9, 11, "e"],                      // forge chimney + ember top
      [0, 0, 8, 10, 10, 8, "r"], [1, 1, 9, 9, 9, 9, "r"], [2, 2, 10, 8, 8, 10, "p"], // dark roof
    ],
  },
  // two-storey townhouse
  townhouse: {
    scale: 0.9, foot: 3,
    palette: { w: "#c9d2dc", b: "#44505e", r: "#3a4654", d: "#4a3a2a", g: "#8fc6df", s: "#777067", t: "#d4ac0d" },
    boxes: [
      [0, 0, 0, 9, 9, 0, "s"],
      [1, 8, 1, 8, 8, 13, "w"], [1, 1, 1, 1, 8, 13, "w"], [8, 1, 1, 8, 8, 13, "w"],
      [1, 1, 1, 3, 1, 13, "w"], [6, 1, 1, 8, 1, 13, "w"], [4, 1, 5, 5, 1, 13, "w"],
      [4, 1, 1, 5, 1, 4, "d"],
      [2, 1, 3, 3, 1, 5, "g"], [6, 1, 3, 7, 1, 5, "g"],          // ground windows
      [2, 1, 8, 3, 1, 10, "g"], [6, 1, 8, 7, 1, 10, "g"], [4, 1, 8, 5, 1, 10, "g"], // upper windows
      [1, 1, 6, 8, 1, 6, "t"], [1, 1, 6, 1, 8, 6, "t"], [8, 1, 6, 8, 8, 6, "t"], [1, 8, 6, 8, 8, 6, "t"], // storey trim band
      [1, 1, 1, 1, 1, 13, "b"], [8, 1, 1, 8, 1, 13, "b"], [1, 8, 1, 1, 8, 13, "b"], [8, 8, 1, 8, 8, 13, "b"],
      [0, 0, 14, 9, 9, 14, "r"], [1, 1, 15, 8, 8, 15, "r"], [3, 3, 16, 6, 6, 16, "b"], // low hip roof
      [2, 2, 14, 3, 3, 17, "s"],                                  // chimney
    ],
  },
};
