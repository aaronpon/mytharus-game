// Experimental VOXEL player model — same authoring format as the mob models (js/voxelmodels.js):
// a palette + a list of filled boxes [x0,y0,z0, x1,y1,z1, key]. Rendered through the shared
// voxelSprite8 (8-direction iso + leg-swing walk), so the character gets the same clean 3D look
// the animals already have — and, crucially, PROPER human proportions baked in (head ~1/5 of
// height, long legs, a narrow build), which the hand-stacked box character never had.
//
// Axes: x = left/right (0..W-1), y = front/back depth (front face = MAX y, matching the mob
// convention where the head/eyes sit on the high-y face), z = up (0 = ground). The bottom
// PLAYER_LEG_H z-layers swing as legs during the walk cycle.
//
// buildPlayerModel(colors) returns a fresh model so skin/hair/shirt/pants stay customizable.

export const PLAYER_LEG_H = 8; // boots(2) + legs(6): hip line at z8
// biped gait for voxelSprite8: legs pivot at the hip (z<8), arms (the outer columns, hands+sleeves
// z8-13) counter-swing from the shoulder. Pass as the 7th arg to voxelSprite8.
export const PLAYER_GAIT = { biped: true, hipZ: 8, armZ: [8, 13] };

export function buildPlayerModel(c = {}) {
  const skin = c.skin || "#d8a878";
  const skinSh = shade(skin, 0.86);
  const hair = c.hair || "#5a3a22";
  const hairSh = shade(hair, 0.82);
  const shirt = c.shirt || "#3f74b0";
  const shirtSh = shade(shirt, 0.82);
  const pants = c.pants || "#4a3a2a";
  const pantsSh = shade(pants, 0.82);
  const boots = shade(pants, 0.55);
  const belt = "#241c14";
  const eye = "#141414";
  const mouth = shade(skin, 0.62);
  return {
    scale: 1.0,
    // narrow build: torso 3 wide (x1-3), arms 1 wide at the edges (x0/x4), legs 1 wide with a
    // gap (x1/x3). Depth 3 (y0-2), face on the FRONT plane (max y = 2). Total height 19.
    palette: { s: skin, j: skinSh, h: hair, i: hairSh, t: shirt, u: shirtSh, p: pants, q: pantsSh, b: boots, k: belt, e: eye, m: mouth },
    boxes: [
      // ---- boots (z0-1) ----
      [1, 0, 0, 1, 2, 1, "b"], [3, 0, 0, 3, 2, 1, "b"],
      // ---- legs / trousers (z2-7), gap at x2 ----
      [1, 0, 2, 1, 2, 7, "p"], [3, 0, 2, 3, 2, 7, "p"],
      [1, 0, 2, 1, 0, 7, "q"], [3, 0, 2, 3, 0, 7, "q"],   // shaded back of legs
      // ---- belt (z8) ----
      [1, 0, 8, 3, 2, 8, "k"],
      // ---- torso / tunic (z9-13), 3 wide × 3 deep ----
      [1, 0, 9, 3, 2, 13, "t"],
      [1, 0, 9, 3, 0, 13, "u"],                            // shaded back plane (low y)
      [1, 0, 9, 1, 2, 13, "u"], [3, 0, 9, 3, 2, 13, "u"],  // shaded sides
      // ---- arms (z8-13): sleeves at the sides + skin hands at the bottom. Kept ABOVE the
      // leg-swing zone (z>=8) so they stay a solid limb while only the legs stride. ----
      [0, 0, 9, 0, 2, 13, "t"], [4, 0, 9, 4, 2, 13, "t"],
      [0, 0, 9, 0, 0, 13, "u"], [4, 0, 9, 4, 0, 13, "u"],  // sleeve back shade
      [0, 0, 8, 0, 2, 8, "s"], [4, 0, 8, 4, 2, 8, "s"],    // hands (single row, at hip height)
      // ---- neck (z14) ----
      [2, 0, 14, 2, 2, 14, "j"],
      // ---- head (z15-18): 3 wide × 3 deep × 4 tall (≈1/5 of the figure) ----
      [1, 0, 15, 3, 2, 18, "s"],
      [1, 0, 15, 3, 0, 18, "j"],                           // shaded back of head (low y)
      // face on the FRONT plane (max y = 2): eyes + mouth
      [1, 2, 17, 1, 2, 17, "e"], [3, 2, 17, 3, 2, 17, "e"],
      [2, 2, 16, 2, 2, 16, "m"],
      // ---- hair: cap over the top, down the back, a fringe at the front-top ----
      [1, 0, 18, 3, 2, 18, "h"],                           // top cap
      [1, 0, 15, 3, 0, 18, "i"],                           // back of hair (shaded)
      [1, 2, 18, 3, 2, 18, "h"],                           // front fringe (top row only, above the face)
      [1, 0, 15, 1, 2, 18, "i"], [3, 0, 15, 3, 2, 18, "i"], // hair down the sides
    ],
  };
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * f), g = Math.round(((n >> 8) & 255) * f), b = Math.round((n & 255) * f);
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("");
}
