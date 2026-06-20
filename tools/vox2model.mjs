#!/usr/bin/env node
// Convert a MagicaVoxel .vox file into a Mytharus voxel model: { scale, palette, boxes }
// ready to paste into js/voxelmodels.js (mobs) or js/buildingmodels.js (buildings).
//
// The .vox format is RIFF-ish: "VOX " + version, then a MAIN chunk whose children include
// SIZE (dims), XYZI (voxels: x,y,z,colorIndex) and RGBA (256-colour palette). MagicaVoxel
// is Z-up like our renderer, so axes map straight across (x=width, y=depth, z=up). Voxels
// are greedy-merged along x into boxes so the output isn't one box per cube.
//
// CLI:  node tools/vox2model.mjs <file.vox> [modelName] [--flipy]
//   prints the model object to stdout (a "// dims/voxels/boxes" note goes to stderr).

import fs from "fs";

export function voxToModel(buf, opts = {}) {
  if (buf.length < 8 || buf.toString("ascii", 0, 4) !== "VOX ") throw new Error("Not a .vox file (missing 'VOX ' magic)");
  let size = null, voxels = null, rgba = null;

  // recursively walk MAIN -> child chunks
  (function walk(start, end) {
    let o = start;
    while (o + 12 <= end) {
      const id = buf.toString("ascii", o, o + 4);
      const contentN = buf.readInt32LE(o + 4);
      const childrenN = buf.readInt32LE(o + 8);
      const contentStart = o + 12, childrenStart = contentStart + contentN;
      if (id === "SIZE") size = { x: buf.readInt32LE(contentStart), y: buf.readInt32LE(contentStart + 4), z: buf.readInt32LE(contentStart + 8) };
      else if (id === "XYZI") {
        const n = buf.readInt32LE(contentStart), arr = [];
        for (let i = 0; i < n; i++) { const p = contentStart + 4 + i * 4; arr.push({ x: buf[p], y: buf[p + 1], z: buf[p + 2], i: buf[p + 3] }); }
        if (!voxels) voxels = arr; // first model only (PACK ignored)
      } else if (id === "RGBA") {
        rgba = [];
        for (let i = 0; i < 256; i++) { const p = contentStart + i * 4; rgba.push([buf[p], buf[p + 1], buf[p + 2], buf[p + 3]]); }
      }
      if (id === "MAIN") walk(childrenStart, childrenStart + childrenN);
      o = childrenStart + childrenN;
    }
  })(8, buf.length);

  if (!size || !voxels || !voxels.length) throw new Error("No SIZE/XYZI voxel data found");
  const hex = (ci) => {
    let r, g, b;
    if (rgba && rgba[ci - 1]) [r, g, b] = rgba[ci - 1];   // MagicaVoxel palette is 1-indexed
    else { r = g = b = Math.round((ci / 255) * 255); }    // fallback grey ramp (file had no RGBA)
    return "#" + [r, g, b].map((c) => (c & 255).toString(16).padStart(2, "0")).join("");
  };

  // build a voxel grid (optionally mirror depth), track bounds
  const grid = new Map();
  let mx = 0, my = 0, mz = 0;
  for (const v of voxels) {
    const y = opts.flipY ? (size.y - 1 - v.y) : v.y;
    grid.set(v.x + "," + y + "," + v.z, v.i);
    mx = Math.max(mx, v.x); my = Math.max(my, y); mz = Math.max(mz, v.z);
  }
  // assign a short palette key per used colour
  const palette = {}, keyOf = new Map();
  let kc = 0;
  for (const ci of [...new Set(voxels.map((v) => v.i))]) { const k = "c" + kc++; keyOf.set(ci, k); palette[k] = hex(ci); }
  // greedy-merge consecutive same-colour voxels along x into a box
  const boxes = [];
  for (let z = 0; z <= mz; z++) for (let y = 0; y <= my; y++) {
    let x = 0;
    while (x <= mx) {
      const ci = grid.get(x + "," + y + "," + z);
      if (ci === undefined) { x++; continue; }
      let x1 = x;
      while (x1 + 1 <= mx && grid.get((x1 + 1) + "," + y + "," + z) === ci) x1++;
      boxes.push([x, y, z, x1, y, z, keyOf.get(ci)]);
      x = x1 + 1;
    }
  }
  const scale = +(10 / Math.max(1, Math.max(mx, my) + 1)).toFixed(3); // ~match the existing ~10-wide models
  return { scale, palette, boxes, dims: { x: mx + 1, y: my + 1, z: mz + 1 }, voxels: voxels.length };
}

// pretty-print as pasteable JS for the MOB_MODELS / BUILDING_MODELS objects
export function modelToJS(name, m) {
  const pal = Object.entries(m.palette).map(([k, v]) => `${k}: "${v}"`).join(", ");
  const boxes = m.boxes.map((b) => `[${b.slice(0, 6).join(",")},"${b[6]}"]`).join(", ");
  return `  ${name}: {\n    scale: ${m.scale},\n    palette: { ${pal} },\n    boxes: [\n      ${boxes}\n    ],\n  },`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2], name = (process.argv[3] && !process.argv[3].startsWith("--")) ? process.argv[3] : "imported";
  if (!file) { console.error("usage: node tools/vox2model.mjs <file.vox> [modelName] [--flipy]"); process.exit(1); }
  const m = voxToModel(fs.readFileSync(file), { flipY: process.argv.includes("--flipy") });
  console.error(`// ${file}: ${m.dims.x}x${m.dims.y}x${m.dims.z}, ${m.voxels} voxels, ${Object.keys(m.palette).length} colours -> ${m.boxes.length} boxes`);
  console.log(modelToJS(name, m));
}
