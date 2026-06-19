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
