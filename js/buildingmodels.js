// Voxel building models — authored in the same box format as the mobs (voxelmodels.js)
// and rendered through voxel.js's voxelSprite, so the village matches the crisp
// voxel-cube look. Coords: x = width, y = depth (front toward LOW y so the door faces
// the camera / +screen), z = up. Walls are hollow (perimeter only) to keep voxel counts
// down; the door is a dark closed slab (these are decorative, non-enterable). `foot`
// is the collision/placement footprint in TILES; `scale` sizes the sprite vs zoom.

export const BUILDING_MODELS = {
  // cosy plaster cottage with a red hip roof
  cottage: {
    scale: 0.85, foot: 3,
    glass: ["g"],
    palette: { w: "#ece2c8", b: "#6e4a28", r: "#b6493a", p: "#9a3c30", d: "#5a3a22", g: "#9fcfe4", c: "#7a6a5a", k: "#8a6038" },
    boxes: [
      [1, 9, 0, 9, 9, 9, "w"], [1, 1, 0, 1, 9, 9, "w"], [9, 1, 0, 9, 9, 9, "w"], // plaster walls (no base slab)
      [1, 1, 0, 3, 1, 9, "w"], [7, 1, 0, 9, 1, 9, "w"], [4, 1, 6, 6, 1, 9, "w"], // front split for door
      [4, 1, 0, 6, 1, 5, "d"],                                    // door
      [2, 1, 4, 3, 1, 6, "g"], [7, 1, 4, 8, 1, 6, "g"],          // front windows
      [1, 4, 4, 1, 5, 6, "g"], [9, 4, 4, 9, 5, 6, "g"],          // side windows
      // half-timber framing — thin proud sticks over the plaster (the "sticks" look)
      [1, 0, 0, 1, 0, 9, "b"], [9, 0, 0, 9, 0, 9, "b"], [3, 0, 0, 3, 0, 9, "b"], [7, 0, 0, 7, 0, 9, "b"], // front posts + studs
      [1, 0, 3, 9, 0, 3, "b"], [1, 0, 8, 9, 0, 8, "b"], [1, 0, 0, 9, 0, 0, "b"], // mid-rail, top plate, sill
      [1, 1, 0, 1, 1, 9, "b"], [9, 1, 0, 9, 1, 9, "b"], [1, 9, 0, 1, 9, 9, "b"], [9, 9, 0, 9, 9, 9, "b"], // corner posts
      [3, 1, 0, 3, 1, 6, "k"], [7, 1, 0, 7, 1, 6, "k"], [3, 1, 6, 7, 1, 6, "k"], // door frame sticks
      // gable roof + ridge beam
      [0, 0, 9, 10, 10, 9, "r"], [0, 1, 10, 10, 9, 10, "p"], [0, 2, 11, 10, 8, 11, "r"], [0, 3, 12, 10, 7, 12, "p"], [0, 4, 13, 10, 6, 13, "r"], [0, 5, 14, 10, 5, 14, "p"],
      [0, 5, 15, 10, 5, 15, "k"],                                 // ridge beam (thin stick on top)
      [2, 2, 9, 3, 3, 14, "c"],                                   // chimney
    ],
  },
  // rustic log cabin
  cabin: {
    scale: 0.82, foot: 3,
    glass: ["g"],
    palette: { w: "#8a5e34", b: "#5a3a1c", r: "#4a3526", p: "#3a2a1e", d: "#3a2614", g: "#a9c6b0", s: "#777067", k: "#6a4523" },
    boxes: [
      [1, 9, 0, 9, 9, 9, "w"], [1, 1, 0, 1, 9, 9, "w"], [9, 1, 0, 9, 9, 9, "w"], // log walls (no base slab)
      [1, 1, 0, 3, 1, 9, "w"], [7, 1, 0, 9, 1, 9, "w"], [4, 1, 6, 6, 1, 9, "w"],
      [4, 1, 0, 6, 1, 5, "d"],                                    // door
      [2, 1, 4, 3, 1, 6, "g"], [7, 1, 4, 8, 1, 6, "g"],
      [1, 0, 1, 9, 0, 1, "b"], [1, 0, 3, 9, 0, 3, "b"], [1, 0, 5, 9, 0, 5, "b"], [1, 0, 7, 9, 0, 7, "b"], // stacked log courses (sticks)
      [1, 1, 0, 1, 1, 9, "b"], [9, 1, 0, 9, 1, 9, "b"], [1, 9, 0, 1, 9, 9, "b"], [9, 9, 0, 9, 9, 9, "b"], // corner logs
      [3, 1, 0, 3, 1, 6, "k"], [7, 1, 0, 7, 1, 6, "k"], [3, 1, 6, 7, 1, 6, "k"], // door frame
      [0, 0, 9, 10, 10, 9, "r"], [0, 1, 10, 10, 9, 10, "p"], [0, 2, 11, 10, 8, 11, "r"], [0, 3, 12, 10, 7, 12, "p"], [0, 4, 13, 10, 6, 13, "r"], [0, 5, 14, 10, 5, 14, "p"], [0, 5, 15, 10, 5, 15, "k"], // gable roof + ridge
      [2, 2, 9, 3, 3, 13, "s"],                                   // stone chimney
    ],
  },
  // grand marble bank — columned portico, gold cornice + coin sign
  bank: {
    scale: 0.9, foot: 4,
    glass: ["g"],
    palette: { w: "#e4ded0", b: "#cfc8b6", r: "#59636f", p: "#474f5a", d: "#4a3522", g: "#8fc6df", s: "#9a948a", t: "#e8c33a", f: "#3a2a18" },
    boxes: [
      [1, 11, 0, 11, 11, 9, "w"], [1, 1, 0, 1, 11, 9, "w"], [11, 1, 0, 11, 11, 9, "w"], // back + sides (no base slab)
      [1, 1, 0, 4, 1, 9, "w"], [8, 1, 0, 11, 1, 9, "w"], [5, 1, 6, 7, 1, 9, "w"], // front split for door
      [5, 1, 0, 7, 1, 5, "d"], [4, 1, 5, 8, 1, 5, "f"],                         // door + lintel
      [2, 1, 4, 3, 1, 7, "g"], [9, 1, 4, 10, 1, 7, "g"],                        // tall windows
      [1, 1, 4, 1, 1, 7, "f"], [11, 1, 4, 11, 1, 7, "f"],                       // pilaster trim
      [1, 0, 0, 1, 0, 8, "b"], [4, 0, 0, 4, 0, 8, "b"], [8, 0, 0, 8, 0, 8, "b"], [11, 0, 0, 11, 0, 8, "b"], // free-standing columns (sticks)
      [1, 0, 8, 1, 0, 9, "w"], [4, 0, 8, 4, 0, 9, "w"], [8, 0, 8, 8, 0, 9, "w"], [11, 0, 8, 11, 0, 9, "w"], // capitals
      [0, 0, 9, 12, 12, 9, "b"], [0, 0, 10, 12, 12, 10, "t"],                   // entablature + gold cornice
      [0, 0, 11, 12, 12, 11, "r"], [0, 1, 12, 12, 11, 12, "p"], [0, 2, 13, 12, 10, 13, "r"], [0, 3, 14, 12, 9, 14, "p"], [0, 4, 15, 12, 8, 15, "r"], [0, 5, 16, 12, 7, 16, "p"], [0, 6, 17, 12, 6, 17, "r"], // gable roof (portico)
      [5, 1, 11, 7, 1, 13, "t"],                                                // gold coin sign on the gable front
    ],
  },
  // timber general store — striped awning, barrels, hanging sign
  store: {
    scale: 0.85, foot: 3,
    glass: ["g"],
    palette: { w: "#caa46a", b: "#7a5230", r: "#8a3b32", p: "#6e2e28", d: "#46301a", g: "#9fcfe4", s: "#8a8276", a: "#d23b32", a2: "#f0ece0", k: "#5a3a1c" },
    boxes: [
      [1, 9, 0, 9, 9, 9, "w"], [1, 1, 0, 1, 9, 9, "w"], [9, 1, 0, 9, 9, 9, "w"], // walls (no base slab)
      [1, 1, 0, 3, 1, 9, "w"], [7, 1, 0, 9, 1, 9, "w"], [4, 1, 6, 6, 1, 9, "w"],
      [4, 1, 0, 6, 1, 5, "d"],                                    // door
      [2, 1, 4, 3, 1, 6, "g"], [7, 1, 4, 8, 1, 6, "g"],          // shop windows
      [1, 0, 0, 1, 0, 9, "b"], [9, 0, 0, 9, 0, 9, "b"], [3, 0, 0, 3, 0, 9, "b"], [7, 0, 0, 7, 0, 9, "b"], // timber studs
      [1, 0, 3, 9, 0, 3, "b"], [1, 0, 8, 9, 0, 8, "b"], [1, 0, 0, 9, 0, 0, "b"], // mid-rail, plate, sill
      [1, 1, 0, 1, 1, 9, "b"], [9, 1, 0, 9, 1, 9, "b"], [1, 9, 0, 1, 9, 9, "b"], [9, 9, 0, 9, 9, 9, "b"], // corner posts
      [3, 1, 0, 3, 1, 6, "k"], [7, 1, 0, 7, 1, 6, "k"], [3, 1, 6, 7, 1, 6, "k"], // door frame
      [0, 0, 6, 10, 0, 6, "a"], [0, 0, 6, 1, 0, 6, "a2"], [4, 0, 6, 5, 0, 6, "a2"], [8, 0, 6, 9, 0, 6, "a2"], // striped awning
      [2, 0, 0, 2, 0, 2, "k"], [3, 0, 0, 3, 0, 2, "k"],          // barrels
      [4, 0, 7, 6, 0, 8, "k"],                                    // hanging sign
      [0, 0, 9, 10, 10, 9, "r"], [0, 1, 10, 10, 9, 10, "p"], [0, 2, 11, 10, 8, 11, "r"], [0, 3, 12, 10, 7, 12, "p"], [0, 4, 13, 10, 6, 13, "r"], [0, 5, 14, 10, 5, 14, "p"], [0, 5, 15, 10, 5, 15, "k"], // gable roof + ridge
    ],
  },
  // dark stone armoury — steel shield emblem, anvil, glowing forge chimney
  armory: {
    scale: 0.85, foot: 3,
    glass: ["g"],
    palette: { w: "#6e6a64", b: "#44423e", r: "#3a3836", p: "#2c2a28", d: "#22201d", g: "#8f99a0", s: "#777067", m: "#c8ccd0", t: "#9aa0a6", e: "#ff7a2a", k: "#1f1c1a" },
    boxes: [
      [1, 9, 0, 9, 9, 9, "w"], [1, 1, 0, 1, 9, 9, "w"], [9, 1, 0, 9, 9, 9, "w"], // walls (no base slab)
      [1, 1, 0, 3, 1, 9, "w"], [7, 1, 0, 9, 1, 9, "w"], [4, 1, 6, 6, 1, 9, "w"],
      [4, 1, 0, 6, 1, 5, "d"],                                    // iron door
      [2, 1, 4, 3, 1, 6, "g"], [7, 1, 4, 8, 1, 6, "g"],          // barred windows
      [1, 0, 0, 1, 0, 9, "b"], [9, 0, 0, 9, 0, 9, "b"], [3, 0, 0, 3, 0, 9, "b"], [7, 0, 0, 7, 0, 9, "b"], // iron straps (sticks)
      [1, 0, 3, 9, 0, 3, "b"], [1, 0, 8, 9, 0, 8, "b"],          // mid + top straps
      [1, 1, 0, 1, 1, 9, "b"], [9, 1, 0, 9, 1, 9, "b"], [1, 9, 0, 1, 9, 9, "b"], [9, 9, 0, 9, 9, 9, "b"], // corner posts
      [3, 1, 0, 3, 1, 6, "k"], [7, 1, 0, 7, 1, 6, "k"], [3, 1, 6, 7, 1, 6, "k"], // door frame
      [4, 1, 6, 6, 1, 8, "m"], [5, 1, 7, 5, 1, 9, "t"],          // steel shield + blade emblem
      [2, 0, 0, 3, 0, 0, "k"], [2, 0, 0, 2, 0, 1, "k"], [2, 0, 1, 4, 0, 1, "m"], // anvil
      [0, 0, 9, 10, 10, 9, "r"], [0, 1, 10, 10, 9, 10, "p"], [0, 2, 11, 10, 8, 11, "r"], [0, 3, 12, 10, 7, 12, "p"], [0, 4, 13, 10, 6, 13, "r"], [0, 5, 14, 10, 5, 14, "p"], [0, 5, 15, 10, 5, 15, "k"], // gable roof + ridge
      [7, 7, 9, 8, 8, 14, "s"], [7, 7, 14, 8, 8, 14, "e"],       // forge chimney
    ],
  },
  // two-storey townhouse
  townhouse: {
    scale: 0.9, foot: 3,
    glass: ["g"],
    palette: { w: "#c9d2dc", b: "#44505e", r: "#3a4654", p: "#2c3642", d: "#4a3a2a", g: "#9fcfe4", s: "#777067", t: "#d4ac0d" },
    boxes: [
      [1, 9, 0, 9, 9, 13, "w"], [1, 1, 0, 1, 9, 13, "w"], [9, 1, 0, 9, 9, 13, "w"], // walls (no base slab)
      [1, 1, 0, 3, 1, 13, "w"], [7, 1, 0, 9, 1, 13, "w"], [4, 1, 6, 6, 1, 13, "w"],
      [4, 1, 0, 6, 1, 5, "d"], [3, 1, 5, 7, 1, 5, "d"],
      [2, 1, 4, 3, 1, 6, "g"], [7, 1, 4, 8, 1, 6, "g"],          // ground windows
      [2, 1, 9, 3, 1, 11, "g"], [7, 1, 9, 8, 1, 11, "g"], [4, 1, 9, 6, 1, 11, "g"], // upper windows
      [1, 0, 0, 1, 0, 13, "b"], [9, 0, 0, 9, 0, 13, "b"], [3, 0, 0, 3, 0, 13, "b"], [7, 0, 0, 7, 0, 13, "b"], // timber studs (sticks)
      [1, 0, 7, 9, 0, 7, "t"], [1, 0, 12, 9, 0, 12, "b"], [1, 0, 0, 9, 0, 0, "b"], // gold storey band, top plate, sill
      [1, 1, 0, 1, 1, 13, "b"], [9, 1, 0, 9, 1, 13, "b"], [1, 9, 0, 1, 9, 13, "b"], [9, 9, 0, 9, 9, 13, "b"], // corner posts
      [3, 1, 0, 3, 1, 6, "d"], [7, 1, 0, 7, 1, 6, "d"], [3, 1, 6, 7, 1, 6, "d"], // door frame
      [0, 0, 13, 10, 10, 13, "r"], [0, 1, 14, 10, 9, 14, "p"], [0, 2, 15, 10, 8, 15, "r"], [0, 3, 16, 10, 7, 16, "p"], [0, 4, 17, 10, 6, 17, "r"], [0, 5, 18, 10, 5, 18, "p"], [0, 5, 19, 10, 5, 19, "b"], // gable roof + ridge
      [2, 2, 13, 3, 3, 17, "s"],                                  // chimney
    ],
  },
};
