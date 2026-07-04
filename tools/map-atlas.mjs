// Dev-only: render EVERY map top-down to PNGs in one go (an atlas), so the whole
// world can be eyeballed at once before editing. Builds each world exactly like the
// server does — baked map (server/mapdata.js) + live DB edits merged on top — so the
// output shows the map players actually see, not the raw generator.
//
// Usage (Node 22+, same binary as the game server):
//   sudo -u root DATABASE_URL=$(sudo systemctl cat mytharus-server | grep -oP 'DATABASE_URL=\K.*') \
//     /opt/nodejs/current/bin/node tools/map-atlas.mjs
//   ...or without DATABASE_URL it falls back to the SQLite file (MYTHARUS_DB).
// Output: /tmp/mytharus-atlas/<map>.png
import { World, makeCaveWorld, makeVolcanoWorld, makeDeepMap } from "../js/world.js";
import { MAP_BAKED } from "../server/mapdata.js";
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const OUT = "/tmp/mytharus-atlas";
mkdirSync(OUT, { recursive: true });

// ---- minimal PNG writer (truecolor, no deps) ----
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function writePng(path, rgb, w, h) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  writeFileSync(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}

// ---- palettes (readable at a glance, roughly the in-game hues) ----
const GROUND = ["#2e5d8f", "#d8c37a", "#4d8f3c", "#8a6a42", "#6b4a2c", "#9a9a9a", "#a5793f", "#b08a55", "#e8edf2", "#2f5c2a", "#e0562a", "#3a3230", "#4a4340"];
const PROPS = { tree: "#173d12", bush: "#2f6b26", rock: "#6f6f6f", cactus: "#5a8f3c", fence: "#7a5a34", deadtree: "#6b5a44", deadbush: "#8a7a55", mushroom: "#b05a8f", stump: "#5c4326", plant: "#3f7a33" };
const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];

function render(name, world, { scale = 6, bands = null } = {}) {
  const { w, h } = world, W = w * scale, H = h * scale;
  const rgb = Buffer.alloc(W * H * 3);
  const put = (px, py, [r, g, b]) => { const o = (py * W + px) * 3; rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const g = hex(GROUND[world.ground[world.idx(x, y)]] || "#000000");
    const p = world.props[world.idx(x, y)];
    const pc = p && hex(PROPS[p.type] || "#555555");
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      // prop drawn as an inset square so the ground tile still reads underneath
      const inset = pc && dx > 0 && dy > 0 && dx < scale - 1 && dy < scale - 1;
      put(x * scale + dx, y * scale + dy, inset ? pc : g);
    }
  }
  for (const b of world.houses || []) { // building footprints: brown fill + dark outline
    const foot = b.foot || 3;
    for (let dy = 0; dy < foot * scale; dy++) for (let dx = 0; dx < foot * scale; dx++) {
      const edge = dx === 0 || dy === 0 || dx === foot * scale - 1 || dy === foot * scale - 1;
      const px = b.x * scale + dx, py = b.y * scale + dy;
      if (px >= 0 && py >= 0 && px < W && py < H) put(px, py, edge ? [30, 20, 12] : [122, 74, 42]);
    }
  }
  if (bands) for (const v of bands) { // cross-cell seams on the overworld
    for (let i = 0; i < H; i++) { const o = (i * W + v * scale) * 3; rgb[o] = 20; rgb[o + 1] = 20; rgb[o + 2] = 20; }
    for (let i = 0; i < W; i++) { const o = (v * scale * W + i) * 3; rgb[o] = 20; rgb[o + 1] = 20; rgb[o + 2] = 20; }
  }
  const path = `${OUT}/${name}.png`;
  writePng(path, rgb, W, H);
  console.log(`${path}  (${w}x${h} tiles)`);
}

// ---- overworld: baked map + live DB edits merged EXACTLY like server/index.js boot ----
const WORLD = new World(108, 108, 1337);
let tiles = MAP_BAKED.tiles.map((o) => ({ ...o })), builds = MAP_BAKED.buildings.map((o) => ({ ...o })), removed = MAP_BAKED.removed.map((o) => ({ ...o }));
try {
  const store = await import("../server/store.js");
  const mut = (await store.loadWorld(1337))?.mutations;
  const dbTiles = Array.isArray(mut) ? mut : (mut?.tiles || []);
  for (const o of dbTiles) { const ex = tiles.find((t) => t.x === o.x && t.y === o.y); if (ex) Object.assign(ex, o); else tiles.push(o); }
  if (mut && !Array.isArray(mut)) {
    for (const b of (mut.buildings || [])) if (!builds.some((x) => x.x === b.x && x.y === b.y)) builds.push(b);
    for (const r of (mut.removed || [])) if (!removed.some((x) => x.t === r.t && x.x === r.x && x.y === r.y)) removed.push(r);
  }
  console.log(`live DB edits merged: ${dbTiles.length} tiles`);
} catch (e) { console.log(`DB unavailable (${e.message}) — baked map only`); }
for (const b of builds) WORLD.addBuilding(b);
for (const r of removed) if (r.t !== "npc") WORLD.removeBuilding(r.x, r.y);
for (const o of tiles) { if (!WORLD.inBounds(o.x, o.y)) continue; const i = WORLD.idx(o.x, o.y); if (o.g != null) WORLD.ground[i] = o.g | 0; if (o.p !== undefined) WORLD.props[i] = o.p && o.p.type ? { type: o.p.type, variant: o.p.variant | 0 } : null; }

render("overworld", WORLD, { bands: [36, 72] });
render("cave", makeCaveWorld(), { scale: 10 });
render("volcano", makeVolcanoWorld(), { scale: 10 });
for (const kind of ["desert", "snow", "grass"]) render(`deep-${kind}-L1`, makeDeepMap(kind, 1), { scale: 10 });
