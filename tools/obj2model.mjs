#!/usr/bin/env node
// Convert a Wavefront OBJ (+ MTL) mesh into a Mytharus voxel model { scale, palette, boxes }.
// Unlike .vox (already voxels), an OBJ is a polygon mesh, so we VOXELISE it: scale the mesh
// into a voxel grid, surface-rasterise every triangle into cubes, and colour each cube from
// its face material (Kd diffuse colour, or a sampled texture if `canvas` is importable).
// OBJ is Y-up; our renderer is Z-up, so Y and Z are swapped. Colours are quantised to keep
// the palette small, then same-colour runs are greedy-merged along x (as in vox2model).
//
// CLI:  node tools/obj2model.mjs <file.obj> [modelName] [--res=28] [--flipy] [--quant=24]

import fs from "fs";
import path from "path";
import { modelToJS } from "./vox2model.mjs";

const hex = (r, g, b) => "#" + [r, g, b].map((c) => Math.max(0, Math.min(255, c | 0)).toString(16).padStart(2, "0")).join("");

function parseMtl(file) {
  const mats = {};
  let cur = null;
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return mats; }
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t[0] === "newmtl") { cur = t[1]; mats[cur] = { Kd: [200, 200, 200] }; }
    else if (cur && t[0] === "Kd") mats[cur].Kd = [t[1] * 255, t[2] * 255, t[3] * 255];
    else if (cur && (t[0] === "map_Kd" || t[0] === "map_Ka")) mats[cur].map = line.trim().split(/\s+/).slice(1).join(" ");
  }
  return mats;
}

export async function objToModel(objPath, opts = {}) {
  const dir = path.dirname(objPath);
  const text = fs.readFileSync(objPath, "utf8");
  const verts = [], uvs = [], faces = [];
  let mats = {}, curMtl = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line[0] === "#") continue;
    const t = line.split(/\s+/);
    if (t[0] === "v") verts.push([+t[1], +t[2], +t[3]]);
    else if (t[0] === "vt") uvs.push([+t[1], +t[2]]);
    else if (t[0] === "mtllib") mats = Object.assign(mats, parseMtl(path.join(dir, t.slice(1).join(" "))));
    else if (t[0] === "usemtl") curMtl = t[1];
    else if (t[0] === "f") {
      const idx = t.slice(1).map((tok) => {
        const [vi, ti] = tok.split("/");
        const vN = +vi, tN = ti ? +ti : 0;
        return { v: vN < 0 ? verts.length + vN : vN - 1, vt: tN ? (tN < 0 ? uvs.length + tN : tN - 1) : -1 };
      });
      for (let k = 1; k + 1 < idx.length; k++) faces.push({ a: idx[0], b: idx[k], c: idx[k + 1], mtl: curMtl }); // fan-triangulate
    }
  }
  if (!verts.length || !faces.length) throw new Error("OBJ has no geometry");

  // optional texture sampler (only if node-canvas is available)
  let sampleTex = null;
  if (Object.values(mats).some((m) => m.map)) {
    try {
      const { loadImage, createCanvas } = await import("canvas");
      const cache = {};
      sampleTex = async (mat, u, v) => {
        if (!mat || !mat.map) return null;
        if (!cache[mat.map]) {
          const img = await loadImage(path.join(dir, mat.map));
          const cv = createCanvas(img.width, img.height); cv.getContext("2d").drawImage(img, 0, 0);
          cache[mat.map] = cv.getContext("2d").getImageData(0, 0, img.width, img.height);
        }
        const im = cache[mat.map];
        const px = Math.max(0, Math.min(im.width - 1, Math.floor((u - Math.floor(u)) * im.width)));
        const py = Math.max(0, Math.min(im.height - 1, Math.floor((1 - (v - Math.floor(v))) * im.height)));
        const o = (py * im.width + px) * 4;
        return [im.data[o], im.data[o + 1], im.data[o + 2]];
      };
    } catch { console.error("// note: textures present but `canvas` not importable — falling back to Kd colours"); }
  }

  // fit mesh into an R-voxel grid
  const R = opts.res || 28, Q = opts.quant || 24;
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const v of verts) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], v[i]); mx[i] = Math.max(mx[i], v[i]); }
  const span = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
  const s = R / span;
  const toV = (p) => [(p[0] - mn[0]) * s, (p[1] - mn[1]) * s, (p[2] - mn[2]) * s];
  const qz = (c) => Math.round(c / Q) * Q;

  const grid = new Map(); // "x,y,z" -> hex (our axes: x, y=depth, z=up)
  for (const f of faces) {
    const A = toV(verts[f.a.v]), B = toV(verts[f.b.v]), C = toV(verts[f.c.v]);
    const mat = f.mtl && mats[f.mtl];
    let baseCol = mat && mat.Kd ? mat.Kd : [200, 200, 200];
    const edge = Math.max(Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), Math.hypot(C[0] - A[0], C[1] - A[1], C[2] - A[2]), Math.hypot(C[0] - B[0], C[1] - B[1], C[2] - B[2]));
    const N = Math.max(1, Math.ceil(edge) + 1);
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N - i; j++) {
      const w0 = 1 - (i + j) / N, w1 = i / N, w2 = j / N;
      const x = A[0] * w0 + B[0] * w1 + C[0] * w2;
      const y = A[1] * w0 + B[1] * w1 + C[1] * w2;
      const z = A[2] * w0 + B[2] * w1 + C[2] * w2;
      let col = baseCol;
      if (sampleTex && mat && mat.map && f.a.vt >= 0) {
        const u = uvs[f.a.vt][0] * w0 + uvs[f.b.vt][0] * w1 + uvs[f.c.vt][0] * w2;
        const vv = uvs[f.a.vt][1] * w0 + uvs[f.b.vt][1] * w1 + uvs[f.c.vt][1] * w2;
        col = (await sampleTex(mat, u, vv)) || baseCol;
      }
      // OBJ Y-up -> our Z-up: our (x, z, y)
      const ox = Math.round(x), oy = Math.round(z), oz = Math.round(y);
      grid.set(ox + "," + oy + "," + oz, hex(qz(col[0]), qz(col[1]), qz(col[2])));
    }
  }

  // normalise to non-negative, optional depth flip, find bounds
  let bx = 1e9, by = 1e9, bz = 1e9, MX = 0, MY = 0, MZ = 0;
  const cells = [];
  for (const [k, c] of grid) { const [x, y, z] = k.split(",").map(Number); cells.push([x, y, z, c]); bx = Math.min(bx, x); by = Math.min(by, y); bz = Math.min(bz, z); }
  const g2 = new Map();
  for (let [x, y, z, c] of cells) { x -= bx; y -= by; z -= bz; if (opts.flipY) { /* set after we know MY */ } g2.set(x + "," + y + "," + z, c); MX = Math.max(MX, x); MY = Math.max(MY, y); MZ = Math.max(MZ, z); }
  let grid2 = g2;
  if (opts.flipY) { const f = new Map(); for (const [k, c] of g2) { const [x, y, z] = k.split(",").map(Number); f.set(x + "," + (MY - y) + "," + z, c); } grid2 = f; }

  // palette keys + greedy x-merge
  const palette = {}, keyOf = new Map(); let kc = 0;
  for (const c of new Set(grid2.values())) { const k = "c" + kc++; keyOf.set(c, k); palette[k] = c; }
  const boxes = [];
  for (let z = 0; z <= MZ; z++) for (let y = 0; y <= MY; y++) {
    let x = 0;
    while (x <= MX) {
      const c = grid2.get(x + "," + y + "," + z); if (c === undefined) { x++; continue; }
      let x1 = x; while (x1 + 1 <= MX && grid2.get((x1 + 1) + "," + y + "," + z) === c) x1++;
      boxes.push([x, y, z, x1, y, z, keyOf.get(c)]); x = x1 + 1;
    }
  }
  const scale = +(10 / Math.max(1, Math.max(MX, MY) + 1)).toFixed(3);
  return { scale, palette, boxes, dims: { x: MX + 1, y: MY + 1, z: MZ + 1 }, voxels: grid2.size, colours: Object.keys(palette).length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2], name = (process.argv[3] && !process.argv[3].startsWith("--")) ? process.argv[3] : "imported";
  if (!file) { console.error("usage: node tools/obj2model.mjs <file.obj> [name] [--res=28] [--flipy] [--quant=24]"); process.exit(1); }
  const arg = (k, d) => { const a = process.argv.find((s) => s.startsWith("--" + k + "=")); return a ? +a.split("=")[1] : d; };
  objToModel(file, { res: arg("res", 28), quant: arg("quant", 24), flipY: process.argv.includes("--flipy") }).then((m) => {
    console.error(`// ${file}: ${m.dims.x}x${m.dims.y}x${m.dims.z}, ${m.voxels} voxels, ${m.colours} colours -> ${m.boxes.length} boxes`);
    console.log(modelToJS(name, m));
  }).catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
}
