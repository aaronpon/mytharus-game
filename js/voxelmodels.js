// Voxel models for the mobs. Authored as filled boxes over a palette; coords are
// x = width, y = length (head toward HIGH y / front), z = up. Rendered + cached by
// voxel.js. `scale` sizes the sprite relative to the camera zoom.

export const MOB_MODELS = {
  wolf: {
    scale: 1.0,
    palette: { f: "#9aa0a2", d: "#54565c", m: "#34352f", w: "#e8eae4", e: "#1b1b1b", b: "#6f716b" },
    boxes: [
      [1, 1, 0, 2, 2, 3, "d"], [4, 1, 0, 5, 2, 3, "d"], [1, 8, 0, 2, 9, 3, "d"], [4, 8, 0, 5, 9, 3, "d"], // legs
      [1, 1, 4, 5, 9, 7, "f"],            // body
      [1, 2, 7, 5, 8, 7, "b"],            // saddle
      [2, 8, 4, 4, 9, 6, "w"],            // chest ruff
      [1, 9, 5, 5, 13, 10, "f"],          // head
      [2, 13, 6, 4, 14, 8, "m"],          // snout
      [1, 10, 10, 1, 11, 12, "f"], [5, 10, 10, 5, 11, 12, "f"], // ears
      [3, 0, 5, 3, 1, 8, "f"],            // tail
      [1, 12, 8, 1, 12, 8, "e"], [5, 12, 8, 5, 12, 8, "e"],     // eyes
    ],
  },
  boar: {
    scale: 0.95,
    palette: { f: "#7a5538", d: "#46301f", s: "#5c4030", t: "#e8e2cc", e: "#1a1a1a" },
    boxes: [
      [1, 1, 0, 2, 2, 2, "d"], [4, 1, 0, 5, 2, 2, "d"], [1, 8, 0, 2, 9, 2, "d"], [4, 8, 0, 5, 9, 2, "d"], // short legs
      [0, 1, 2, 5, 9, 7, "f"],            // stocky body
      [1, 2, 7, 4, 8, 7, "d"],            // bristly spine
      [0, 9, 2, 5, 13, 7, "f"],           // big low head
      [1, 13, 3, 4, 14, 5, "s"],          // flat snout
      [1, 13, 3, 1, 13, 3, "t"], [4, 13, 3, 4, 13, 3, "t"],     // tusks
      [0, 10, 7, 0, 11, 8, "d"], [5, 10, 7, 5, 11, 8, "d"],     // ears
      [2, 0, 4, 3, 0, 5, "d"],            // tail stub
      [1, 12, 5, 1, 12, 5, "e"], [4, 12, 5, 4, 12, 5, "e"],     // eyes
    ],
  },
  bear: {
    scale: 1.0,
    palette: { f: "#5f4029", d: "#3a261a", m: "#9a7c5a", n: "#241a14", e: "#f0c84a" },
    boxes: [
      [1, 1, 0, 3, 3, 3, "d"], [5, 1, 0, 7, 3, 3, "d"], [1, 8, 0, 3, 10, 3, "d"], [5, 8, 0, 7, 10, 3, "d"], // thick legs
      [0, 1, 3, 7, 10, 9, "f"],           // big body
      [1, 8, 9, 6, 10, 10, "d"],          // shoulder hump
      [1, 10, 5, 6, 14, 11, "f"],         // big head
      [2, 14, 6, 5, 15, 8, "m"],          // snout
      [3, 14, 8, 4, 14, 8, "n"],          // nose
      [1, 11, 11, 2, 12, 12, "f"], [5, 11, 11, 6, 12, 12, "f"], // round ears
      [2, 13, 8, 2, 13, 8, "e"], [5, 13, 8, 5, 13, 8, "e"],     // eyes
    ],
  },
  chicken: {
    scale: 0.82,
    palette: { w: "#f4f1e8", g: "#dcd6c6", b: "#e8a02a", c: "#d23b32", e: "#1a1a1a" },
    boxes: [
      [1, 2, 0, 1, 2, 2, "b"], [3, 2, 0, 3, 2, 2, "b"], // thin legs
      [0, 1, 2, 4, 5, 6, "w"],            // body
      [0, 2, 3, 0, 4, 5, "g"], [4, 2, 3, 4, 4, 5, "g"], // wings
      [1, 0, 5, 3, 0, 7, "g"],            // tail
      [1, 5, 6, 3, 7, 9, "w"],            // head
      [2, 6, 9, 2, 7, 10, "c"],           // comb
      [1, 7, 7, 3, 7, 7, "b"],            // beak
      [2, 7, 6, 2, 7, 6, "c"],            // wattle
      [1, 6, 8, 1, 6, 8, "e"], [3, 6, 8, 3, 6, 8, "e"], // eyes
    ],
  },
};
