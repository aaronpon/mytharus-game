// True voxel models -> cached isometric sprites.
// A model is authored as a list of filled boxes over a palette; we expand it to unit
// voxels, rotate for the facing, face-cull, depth-sort, and draw each exposed cube face
// to an offscreen canvas. The result is a real voxel sculpture (visible unit-cube grid),
// not a handful of big slabs. Each (model, facing, size) is rendered once and cached.

function makeOffscreen(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  if (typeof document !== "undefined") { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
  return null;
}

function shade(hex, face, f = 1) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (face === "top") { r += 14; g += 10; b *= 0.96; }          // warm-lit top
  else if (face === "right") { r *= 0.78; g *= 0.81; b = b * 0.86 + 6; } // cool mid
  else { r *= 0.58; g *= 0.6; b = b * 0.72 + 11; }              // cool sky-shadow (left)
  r *= f; g *= f; b *= f;                                       // baked AO / value-jitter factor
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}
// cheap deterministic per-voxel hash (for subtle value variation that breaks flat walls)
function vhash(x, y, z) { let n = ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0; n = (n ^ (n >>> 13)) >>> 0; return n / 4294967296; }

// expand boxes -> Map("x,y,z" -> colorHex), tracking grid size
function buildVoxels(model) {
  const vox = new Map();
  let sx = 0, sy = 0, sz = 0;
  for (const b of model.boxes) {
    const [x0, y0, z0, x1, y1, z1, key] = b;
    const hex = model.palette[key];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      vox.set(x + "," + y + "," + z, hex);
      sx = Math.max(sx, x + 1); sy = Math.max(sy, y + 1); sz = Math.max(sz, z + 1);
    }
  }
  return { vox, sx, sy, sz };
}

// rotate (x,y) by `face` quarter-turns about the vertical axis; z unchanged
function rotate(vox, sx, sy, face) {
  if (!face) return { vox, sx, sy };
  const out = new Map();
  let nsx = face % 2 ? sy : sx, nsy = face % 2 ? sx : sy;
  for (const [k, hex] of vox) {
    const [x, y, z] = k.split(",").map(Number);
    let nx, ny;
    if (face === 1) { nx = y; ny = sx - 1 - x; }
    else if (face === 2) { nx = sx - 1 - x; ny = sy - 1 - y; }
    else { nx = sy - 1 - y; ny = x; }
    out.set(nx + "," + ny + "," + z, hex);
  }
  return { vox: out, sx: nsx, sy: nsy };
}

const cache = new Map();

// render a model at a given facing and voxel-edge size E -> { canvas, ax, ay }
// ax/ay is where the model's ground-centre sits inside the sprite, so the caller blits
// the sprite at (screenX - ax, screenY - ay).
export function voxelSprite(name, model, face, E) {
  const key = `${name}|${face}|${E}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const built = buildVoxels(model);
  const { vox, sx, sy } = rotate(built.vox, built.sx, built.sy, face & 3);
  const E2 = E / 2;
  const P = (X, Y, Z) => ({ x: (X - Y) * E, y: (X + Y) * E2 - Z * E });

  // screen bounds over every voxel corner
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const k of vox.keys()) {
    const [x, y, z] = k.split(",").map(Number);
    for (const [dx, dy, dz] of [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1], [1, 1, 0], [0, 1, 0], [1, 0, 0]]) {
      const p = P(x + dx, y + dy, z + dz);
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
  }
  const pad = 2, w = Math.ceil(maxX - minX) + pad * 2, h = Math.ceil(maxY - minY) + pad * 2;
  const off = makeOffscreen(w, h);
  if (!off) { cache.set(key, null); return null; }
  const ctx = off.getContext("2d");
  const ox = -minX + pad, oy = -minY + pad;
  const sp = (X, Y, Z) => { const p = P(X, Y, Z); return { x: p.x + ox, y: p.y + oy }; };

  // back-to-front: by (x+y) then z
  const keys = [...vox.keys()].sort((a, b) => {
    const A = a.split(",").map(Number), B = b.split(",").map(Number);
    return (A[0] + A[1]) - (B[0] + B[1]) || A[2] - B[2];
  });
  const has = (x, y, z) => vox.has(x + "," + y + "," + z);
  const face4 = (a, bb, c, d, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bb.x, bb.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath(); ctx.fill(); };
  // reflective glass face: base tint + sky-reflection gradient + diagonal highlight streaks
  const glassFace = (a, bb, c, d, face, f) => {
    ctx.save();
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bb.x, bb.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath(); ctx.clip();
    const xs = [a.x, bb.x, c.x, d.x], ys = [a.y, bb.y, c.y, d.y];
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    const dk = face === "left" ? 0.7 : face === "right" ? 0.85 : 1;
    g.addColorStop(0, shade("#cfe9f4", face, f * dk)); g.addColorStop(0.5, shade("#8fc6df", face, f * dk)); g.addColorStop(1, shade("#5b8aa6", face, f * dk));
    ctx.fillStyle = g; ctx.fillRect(x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    ctx.strokeStyle = "rgba(255,255,255,0.5)"; ctx.lineWidth = Math.max(1, (x1 - x0) * 0.14);
    const W = x1 - x0, H = y1 - y0;
    ctx.beginPath(); ctx.moveTo(x0, y1); ctx.lineTo(x0 + W * 0.55, y0); ctx.stroke();         // main reflection streak
    ctx.beginPath(); ctx.moveTo(x0 + W * 0.5, y1); ctx.lineTo(x0 + W, y0 + H * 0.35); ctx.stroke(); // thin second streak
    ctx.restore();
  };
  const glassSet = new Set((model.glass || []).map((kk) => model.palette[kk]).filter(Boolean));
  const SZ = Math.max(1, built.sz - 1);

  for (const k of keys) {
    const [x, y, z] = k.split(",").map(Number);
    const hex = vox.get(k);
    // baked vertical AO (darker toward the ground) + subtle per-voxel value variation, so
    // big walls/roofs read with depth + texture instead of flat slabs.
    const f = (0.7 + 0.4 * (z / SZ)) * (0.95 + 0.1 * vhash(x, y, z));
    const gl = glassSet.has(hex);
    const draw = (a, bb, c, d, face) => gl ? glassFace(a, bb, c, d, face, f) : face4(a, bb, c, d, shade(hex, face, f));
    if (!has(x, y, z + 1)) draw(sp(x, y, z + 1), sp(x + 1, y, z + 1), sp(x + 1, y + 1, z + 1), sp(x, y + 1, z + 1), "top");
    if (!has(x + 1, y, z)) draw(sp(x + 1, y, z), sp(x + 1, y + 1, z), sp(x + 1, y + 1, z + 1), sp(x + 1, y, z + 1), "right");
    if (!has(x, y + 1, z)) draw(sp(x, y + 1, z), sp(x + 1, y + 1, z), sp(x + 1, y + 1, z + 1), sp(x, y + 1, z + 1), "left");
  }

  const base = sp(sx / 2, sy / 2, 0); // ground-centre of the model inside the sprite
  const sprite = { canvas: off, ax: base.x, ay: base.y };
  cache.set(key, sprite);
  return sprite;
}

// number of walk-cycle frames generated per (model, facing, size)
export const WALK_FRAMES = 8;
const WALK_TAU = Math.PI * 2;

// 8-direction sprite: rotates the voxels about the vertical axis in 45° steps so mobs
// can face the 4 screen-diagonals AND the 4 screen-cardinals. d = 0..7 (× 45°). Cubes
// keep the iso look; after a non-90° turn they don't share grid neighbours so all faces
// are drawn (no culling) — fine for small mob models, and cached per (model,d,E,frame).
//
// frame 0 = idle (legs planted). frame 1..WALK_FRAMES = a walk cycle: voxels below legH
// are the legs and get lifted + swung fore/aft in a gait (diagonal pairs for quadrupeds,
// which falls out as alternating left/right for bipeds). Done in MODEL space before the
// yaw rotation, so legs always swing along the walking direction.
// opts (optional) enables the BIPED gait for humanoids: legs are RIGID limbs that swing from a
// HIP pivot (offset grows with distance below the hip, so the whole leg stays intact and the foot
// arcs — vs the quadruped shear which tears a biped's full-depth leg front-to-back), the two legs
// swing in OPPOSITE phase, and the arms (the outermost columns within opts.armZ) counter-swing from
// the shoulder so the left arm leads with the right leg. Mobs pass no opts -> the quadruped path.
//   opts = { biped: true, hipZ: <legH>, armZ: [zLo, zHi] }
export function voxelSprite8(name, model, d, E, frame = 0, legH = 0, opts = null) {
  d = ((d % 8) + 8) % 8;
  const biped = !!(opts && opts.biped);
  const hipZ = biped ? (opts.hipZ != null ? opts.hipZ : legH) : legH;
  const armLo = biped && opts.armZ ? opts.armZ[0] : Infinity;
  const armHi = biped && opts.armZ ? opts.armZ[1] : -Infinity;
  const key = `${name}|8_${d}|${E}|f${frame}_${legH}${biped ? `b${hipZ}_${armLo}_${armHi}` : ""}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const built = buildVoxels(model);
  const cx = (built.sx - 1) / 2, cy = (built.sy - 1) / 2;
  const ang = d * (Math.PI / 4);
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const E2 = E / 2;
  const P = (X, Y, Z) => ({ x: (X - Y) * E, y: (X + Y) * E2 - Z * E });
  const phase = (frame > 0 && legH > 0) ? (frame - 1) / WALK_FRAMES : -1;
  const SWING = 1, LIFT = 2; // quadruped: fore/aft step and how high a foot lifts
  const LEG_STRIDE = 2.1, LEG_LIFT = 1.9, ARM_SWING = 1.7; // biped amplitudes (voxels, at the foot/hand)

  const list = [];
  for (const [k, hex] of built.vox) {
    let [x, y, z] = k.split(",").map(Number);
    if (phase >= 0) {
      if (biped) {
        if (z < hipZ) {                               // LEG: rigid limb, hip pivot, L/R opposed
          const side = x < cx ? 0 : 0.5;              // left vs right leg, half a cycle apart
          const s = Math.sin((phase + side) * WALK_TAU);
          const frac = hipZ > 0 ? (hipZ - z) / hipZ : 0; // 0 at hip -> 1 at foot: pivots at the hip
          y += Math.round(s * LEG_STRIDE * frac);     // stride fore/aft
          z += Math.max(0, Math.round(s * LEG_LIFT * frac)); // lift the forward (swinging) foot only
        } else if (z >= armLo && z <= armHi && (x === 0 || x === built.sx - 1)) { // ARM: shoulder pivot, counter-swing
          const side = x < cx ? 0.5 : 0;              // OPPOSITE the same-side leg (left arm leads w/ right leg)
          const s = Math.sin((phase + side) * WALK_TAU);
          const span = armHi - armLo + 1, frac = span > 0 ? (armHi - z + 1) / span : 0; // 0 at shoulder -> 1 at hand
          y += Math.round(s * ARM_SWING * frac);
        }
      } else if (z < legH) {                          // QUADRUPED (mobs): unchanged diagonal-pair shear
        const flip = (((x < cx ? 1 : 0) ^ (y < cy ? 1 : 0)) ? 0.5 : 0);
        const s = Math.sin((phase + flip) * WALK_TAU);
        y += Math.round(s * SWING);
        z += Math.max(0, Math.round(s * LIFT));
      }
    }
    list.push({ rx: cx + (x - cx) * ca - (y - cy) * sa, ry: cy + (x - cx) * sa + (y - cy) * ca, z, hex });
  }
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const v of list) for (const [dx, dy, dz] of [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1], [1, 1, 0], [0, 1, 0], [1, 0, 0], [0, 0, 0]]) {
    const p = P(v.rx + dx, v.ry + dy, v.z + dz);
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const pad = 2, w = Math.ceil(maxX - minX) + pad * 2, h = Math.ceil(maxY - minY) + pad * 2;
  const off = makeOffscreen(w, h);
  if (!off) { cache.set(key, null); return null; }
  const ctx = off.getContext("2d");
  const ox = -minX + pad, oy = -minY + pad;
  const sp = (X, Y, Z) => { const p = P(X, Y, Z); return { x: p.x + ox, y: p.y + oy }; };
  const face4 = (a, bb, c, dd, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bb.x, bb.y); ctx.lineTo(c.x, c.y); ctx.lineTo(dd.x, dd.y); ctx.closePath(); ctx.fill(); };

  list.sort((a, b) => (a.rx + a.ry) - (b.rx + b.ry) || a.z - b.z);
  for (const v of list) {
    const { rx, ry, z, hex } = v;
    face4(sp(rx, ry, z + 1), sp(rx + 1, ry, z + 1), sp(rx + 1, ry + 1, z + 1), sp(rx, ry + 1, z + 1), shade(hex, "top"));
    face4(sp(rx + 1, ry, z), sp(rx + 1, ry + 1, z), sp(rx + 1, ry + 1, z + 1), sp(rx + 1, ry, z + 1), shade(hex, "right"));
    face4(sp(rx, ry + 1, z), sp(rx + 1, ry + 1, z), sp(rx + 1, ry + 1, z + 1), sp(rx, ry + 1, z + 1), shade(hex, "left"));
  }

  const base = sp(cx + 0.5, cy + 0.5, 0); // ground-centre (rotation pivot)
  const sprite = { canvas: off, ax: base.x, ay: base.y };
  cache.set(key, sprite);
  return sprite;
}
