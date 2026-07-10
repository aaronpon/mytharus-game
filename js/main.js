import { World, CROPS, FISH, T, makeInterior, makeCaveWorld, makeVolcanoWorld, makeDeepMap, inPvpZone, pvpZoneAt, PVP_ZONES, isCrossCell, mapIdAt, mapBounds } from "./world.js?v=134";
import { Camera, gridToWorld } from "./iso.js?v=78";
import { Renderer, whenFaceReady } from "./render.js?v=183";
import { Net } from "./net.js?v=130";
import { LOOKS, LOOK_LABELS, DEFAULT_LOOK } from "./looks.js?v=79";
import { MOB_TYPES } from "./mobtypes.js?v=78";
import { PRAYERS } from "./prayers.js?v=1";
import { initAudio, playSfx, playMobSfx, toggleMuted } from "./audio.js?v=78";
initAudio();

// ---------------- setup ----------------
const canvas = document.getElementById("game");
const cam = new Camera();
cam.zoom = 1; // zoomed out: 64x32 tiles, ~20 tiles across a 1280px view
const world = new World(108, 108, 1337);
const interiors = {};      // themed interior rooms, built + cached per kind
let interiorEdits = []; // admin furniture template edits: [{kind,x,y,p}] (latest per kind+tile, from worldedit/interioredit)
function applyInteriorEdit(o) { // upsert the record, then patch every BUILT interior of that kind (both facings)
  if (!o || !o.kind) return;
  const i = interiorEdits.findIndex((e) => e.kind === o.kind && e.x === o.x && e.y === o.y);
  if (i >= 0) interiorEdits[i] = { kind: o.kind, x: o.x, y: o.y, p: o.p }; else interiorEdits.push({ kind: o.kind, x: o.x, y: o.y, p: o.p });
  for (const face of ["sw", "se"]) {
    const it = interiors[o.kind + ":" + face];
    if (it && o.x > 0 && o.y > 0 && o.x < it.w - 1 && o.y < it.h - 1) it.props[it.idx ? it.idx(o.x, o.y) : o.y * it.w + o.x] = o.p ? { type: o.p.type, variant: o.p.variant | 0 } : null; // render + collision both read props
  }
}
function getInterior(kind, face) {
  const k = ["bank", "store", "armory", "apothecary", "church"].includes(kind) ? kind : "house";
  const key = k + ":" + (face === "se" ? "se" : "sw"); // exit wall depends on the building's facing
  if (!interiors[key]) {
    interiors[key] = makeInterior(k, face);
    interiors[key].kindKey = k;
    for (const e of interiorEdits) if (e.kind === k) { const it = interiors[key]; if (e.x > 0 && e.y > 0 && e.x < it.w - 1 && e.y < it.h - 1) it.props[e.y * it.w + e.x] = e.p ? { type: e.p.type, variant: e.p.variant | 0 } : null; } // replay saved furniture onto the fresh template
  }
  interiors[key].kindKey = k;
  return interiors[key];
}
let activeInterior = null; // the interior room we're currently inside
let caveWorld = makeCaveWorld(); // the standalone mine (regenerated fresh each time you enter)
let volcanoWorld = makeVolcanoWorld(); // the standalone volcano north of the Wilderness
let activeWorld = world;   // swaps to an interior while indoors
let inside = false;
let caveReturn = null;     // where to drop the player when they leave the mine
let returnPos = null; // where to drop the player when they leave an interior
const COIN = '<img class="coin-ico" src="img/ui/coin.svg?v=1" alt="coin">'; // low-poly gold coin for panel/DOM text (the 🪙 emoji renders as a flat silver coin on some platforms)
function coinImg(amount) { return `<img class="coin-ico" src="${coinGraphic(amount)}" alt="coins">`; } // amount-scaled low-poly coin pile for wealth totals
const MYTH_ICO = '<img class="myth-ico" src="img/ui/myth.png?v=1" alt="MYTH">'; // low-poly purple MYTH token, sized to surrounding text
const BLD_LABEL = { bank: "Bank", store: "Store", armory: "Armoury", apothecary: "Apothecary", church: "Temple", cottage: "Cottage", cabin: "Cabin", townhouse: "Townhouse" }; // "church" stays the INTERNAL model key (placed buildings persist it in the DB) — only the display name is Temple
// ---- map: cross of pieces. You're confined to your piece and TELEPORT across connecting
// edges (handled in stepTile). The current piece = the cell you're standing in. ----
const MAP_EDGE = 0;    // 0 = clip the render exactly to the current piece (no bleed into the neighbouring map)
let clientMap = null;  // the piece we're currently joined to / standing in
let mapReadyMap = null, mapLoadDeadline = 0, worldEditMap = null; // map-switch loading veil: synced map + safety cap; worldEditMap = surface map whose persisted edits applied (so buildings don't flash in after the veil lifts)
let _forceVeil = false; // test hook (e2e): force the loading veil on to verify it's opaque + blocks movement
let pvpZoneName = null; // last PvP zone the player was in (for enter/exit warnings)
// each map's display name, shown at the top of the screen
const MAP_NAMES = { "1_1": "Mainland", "1_0": "Wilderness I", "1_2": "The Dunes", "0_1": "Frostpeak", "2_1": "Greenwood", "cave": "The Mines", "volcano": "The Volcano", "wild1": "Wilderness II", "wild2": "Wilderness III", "wild3": "Wilderness IV", "desert1": "Deep Dunes I", "desert2": "Deep Dunes II", "desert3": "Deep Dunes III", "snow1": "Frost Hollow", "snow2": "Glacier Deep", "snow3": "Frozen Throne", "grass1": "Deep Woods", "grass2": "Ancient Grove", "grass3": "Heartwood" };
let lastMapName = "";
function updateMapName() {
  const el = document.getElementById("map-name"); if (!el) return;
  const n = (inside && activeInterior && activeInterior.isDeep) ? (MAP_NAMES[activeInterior.deepKind + activeInterior.deepLevel] || "The Deep Wild")
    : (inside && activeInterior && activeInterior.isVolcano) ? "The Volcano"
    : (inside && activeInterior && activeInterior.isCave) ? "The Mines"
    : inside ? lastMapName : (MAP_NAMES[clientMap] || "Mainland");
  if (n && n !== lastMapName) { lastMapName = n; el.textContent = n; el.style.opacity = "1"; }
}
// preload the RPG font so the canvas (not just the DOM) renders with it
try { if (document.fonts && document.fonts.load) { document.fonts.load("700 24px Cinzel"); document.fonts.load("400 14px Cinzel"); } } catch { /* ignore */ }
const renderer = new Renderer(canvas);

const player = {
  gx: world.spawn.x,
  gy: world.spawn.y,
  facing: 0,
  moving: false,
  animT: 0,
  // grid-locked movement state
  tx: world.spawn.x, ty: world.spawn.y,
  fromx: world.spawn.x, fromy: world.spawn.y,
  moveT: 0, stepDist: 1,
  nav: null, // {x,y} tap-to-walk goal
  mount: null, // current mount type (e.g. "horse") — faster movement; rare mob drop
  stats: { chop: 0, mine: 0, fish: 0, harvest: 0, cook: 0, kill: 0, mount: 0 }, // lifetime totals for badges
  badges: {}, // earned badge ids
  shackAt: null, // {x,y} of your placed shack (1 per player)
  tools: { hand: true }, // owned tools — the rest are given by skill-teacher NPCs
  swingT: 0, swingMax: 0.3, swingTool: null, // tool-swing animation
  equip: { kind: "tool", tool: "hand" }, // what's shown in the hand (start empty-handed; tools are earned)
  health: 20, maxHealth: 20, // scaling Hitpoints (2026-07-10): 18 + 2×combat level, server-synced (20 at L1)
  energy: 100, maxEnergy: 100,
  weaponTier: 0, armorTier: 0, pickTier: 0, helmetTier: 0, bodyTier: 0, legsTier: 0,
  appearance: { ...DEFAULT_LOOK }, // customizable look (skin/hair/hairStyle/shirt/pants)
};
renderer.looks = LOOKS; // lets the renderer derive name-seeded looks for remote players
// gear sold by the trader
const WEAPONS = [
  { name: "Bronze Sword", price: 80,  dmg: 16, color: "#b87333" },
  { name: "Iron Sword",   price: 250, dmg: 28, color: "#c8ccd0" },
  { name: "Steel Sword",  price: 600, dmg: 44, color: "#9aa6b4" },
];
const ARMORS = [ // legacy single-armor (kept for back-compat; armor is now 3 slots below)
  { name: "Bronze Armor", price: 100, reduce: 0.2, color: "#b87333" },
  { name: "Iron Armor",   price: 350, reduce: 0.4, color: "#c8ccd0" },
  { name: "Steel Armor",  price: 700, reduce: 0.6, color: "#9aa6b4" },
];
// armor split into 3 slots; per-piece reduce sums to 0.60 for a full tier-3 set (body is the bulk)
const HELMETS = [
  { name: "Bronze Helmet", price: 60,  reduce: 0.04, color: "#b87333" },
  { name: "Iron Helmet",   price: 200, reduce: 0.08, color: "#c8ccd0" },
  { name: "Steel Helmet",  price: 420, reduce: 0.12, color: "#9aa6b4" },
];
const BODIES = [
  { name: "Bronze Chestplate", price: 100, reduce: 0.12, color: "#b87333" },
  { name: "Iron Chestplate",   price: 350, reduce: 0.24, color: "#c8ccd0" },
  { name: "Steel Chestplate",  price: 700, reduce: 0.36, color: "#9aa6b4" },
];
const LEGS = [
  { name: "Bronze Leggings", price: 80,  reduce: 0.04, color: "#b87333" },
  { name: "Iron Leggings",   price: 280, reduce: 0.08, color: "#c8ccd0" },
  { name: "Steel Leggings",  price: 560, reduce: 0.12, color: "#9aa6b4" },
];
const PICKS = [
  { name: "Bronze Pickaxe", price: 60,  color: "#b87333", note: "+25% mining speed" },
  { name: "Iron Pickaxe",   price: 200, color: "#c8ccd0", note: "+50% mining speed" },
  { name: "Steel Pickaxe",  price: 500, color: "#9aa6b4", note: "+75% mining speed" },
];
const weaponDmg = () => (player.weaponTier > 0 ? WEAPONS[player.weaponTier - 1].dmg : 0);

// ---- skills & XP ----
const SKILLS = [
  { id: "combat", name: "Combat", ico: "⚔️" },
  { id: "defence", name: "Defence", ico: "🛡️" }, // trains by BLOCKING hits while fighting (2026-07-10 rework)
  { id: "mining", name: "Mining", ico: "⛏️" },
  { id: "woodcutting", name: "Woodcutting", ico: "🪓" },
  { id: "fishing", name: "Fishing", ico: "🎣" },
  { id: "cooking", name: "Cooking", ico: "🍳" },
  { id: "farming", name: "Farming", ico: "🌾" },
  { id: "prayer", name: "Prayer", ico: "🙏" },
];
const SKILL_CAP = 99; // RuneScape-style level cap
player.skills = {};
for (const s of SKILLS) player.skills[s.id] = { xp: 0 };
// cumulative XP to REACH a level — early levels quick, later ones slow
// OSRS XP curve — MUST match server economy.js (trivial early, exponential late; L2=83, L99=13,034,431).
const XP_TABLE = (() => { const t = [0, 0]; let s = 0; for (let i = 1; i < 99; i++) { s += Math.floor(i + 300 * Math.pow(2, i / 7)); t[i + 1] = Math.floor(s / 4); } return t; })();
function xpForLevel(l) { return XP_TABLE[Math.max(1, Math.min(99, l | 0))] || 0; }
function skillLevel(xp) { let l = 1; while (l < SKILL_CAP && xp >= xpForLevel(l + 1)) l++; return l; }
function lvl(id) { return skillLevel(player.skills[id] ? player.skills[id].xp : 0); }
// Combat level: a RuneScape-style combo. The Combat skill dominates (0.75 weight); the five
// gathering skills act as "support" and contribute a quarter of their AVERAGE (0.25). A perfectly
// balanced player (every skill at level N) has exactly Combat level N. Gates the deep Wilderness.
const GATHER_SKILLS = ["mining", "woodcutting", "fishing", "cooking", "farming"];
function combatLevel() {
  const support = GATHER_SKILLS.reduce((a, id) => a + lvl(id), 0) / GATHER_SKILLS.length;
  return Math.max(1, Math.round(0.75 * lvl("combat") + 0.25 * support));
}
const WILD_GATE = [0, 10, 15, 20]; // Combat level required to enter Wilderness [_, II, III, IV]
const DEEP_GATE_W = 4; // the deep Wilderness/Dunes crossing is a 4-tile gate in the CENTRE of the edge (not the whole edge)
function deepGateRange(b) { const cx = (b.x0 + b.x1) >> 1; return { lo: cx - (DEEP_GATE_W >> 1), hi: cx + (DEEP_GATE_W >> 1) }; } // [lo, hi) = the centre 4 tiles
function inDeepGate(b, gx) { const r = deepGateRange(b); return gx >= r.lo && gx < r.hi; }
// y-axis variant for the HORIZONTAL arms (Snow W / Grass E): the gate is the centre 4 tiles of the arm's HEIGHT on its outer x-edge
function deepGateRangeY(b) { const cy = (b.y0 + b.y1) >> 1; return { lo: cy - (DEEP_GATE_W >> 1), hi: cy + (DEEP_GATE_W >> 1) }; }
function inDeepGateY(b, gy) { const r = deepGateRangeY(b); return gy >= r.lo && gy < r.hi; }
function gainXp(_id, _amount) {
  // SERVER-AUTHORITATIVE: the server grants XP on the actions it verifies (gather/harvest/
  // fish/cook/kills) and pushes it via the econ snapshot (see applyServerSkills). Ignoring
  // client-side grants here is what makes levels — and the Wilderness gate — impossible to
  // forge from the browser. Level-up fanfare fires in applyServerSkills on a snapshot raise.
}
let questHook = null; // set by the quest system (B) to observe progress
let fishing = null; // { state:'wait'|'bite', tile:{x,y}, t, biteAt }
let gathering = null;   // active timed auto-mine: { x, y, kind, dur, t, swingAt }
let pendingGather = null; // a clicked resource to start mining once we walk up to it
let pendingFish = null;   // a clicked water tile to cast at once we reach the shore
let pendingCook = null;   // a clicked campfire to open the cook menu at once we walk up to it
let pendingPray = null;   // a clicked altar to recharge prayer at once we walk up to it
let pendingCross = null;  // [dx,dy] to step off the map edge once we walk onto the edge tile (tap-to-cross)
let combatTarget = null;  // id of a mob we're chasing + auto-attacking
let combatFoe = null;     // sessionId of a player we're chasing + auto-attacking (PvP lock-on)
let pendingLoot = null;   // id of a clicked tombstone to loot once we walk up to it (tap-to-loot)
let attackCd = 0;         // client attack-swing cooldown (s)
let lastHealth = 100;     // for the "damage taken" hit splat (detect health drops)
let toolsMigrated = false; // one-time localStorage->server tool migration; after that tools are server-authoritative
const MOVE_TIME = 0.286; // seconds to glide one tile (lower = faster); base 0.2 slowed 30% (users moved too fast)
const TREE_REGROW = 300; // chopped trees leave a stump and regrow after 5 minutes
let regrowAccum = 0;

// transient visual effects
const particles = [];      // {wx,wy,z,vx,vy,vz,life,max,color,size}
const shakingProps = [];   // props currently shaking from a hit
const floaters = [];       // rising "+1 item" texts (FarmVille-style): {wx,wy,z,text,color,life,max}
function floatText(tx, ty, text, color = "#fff7e6") {
  const w = gridToWorld(tx, ty);
  floaters.push({ wx: w.x, wy: w.y, z: 18, text, color, life: 1.2, max: 1.2 });
}
// RuneScape-style hit splat: a red blob with the damage number (blue 0 on a miss), barely rising
function floatHit(tx, ty, dmg) {
  const w = gridToWorld(tx, ty);
  floaters.push({ wx: w.x, wy: w.y, z: 12, text: String(dmg), color: dmg > 0 ? "#d8392a" : "#3a6ea8", life: 0.9, max: 0.9, splat: true, rise: 7 });
}
const propFx = [];         // transient prop animations: {kind:"fall"|"break", x,y,variant,t,max,dir}
function spawnPropFx(kind, x, y, variant, dir = 1) {
  propFx.push({ kind, x, y, variant: variant || 0, t: 0, max: kind === "fall" ? 0.7 : 0.4, dir });
}
// watering-can pour: droplets falling onto the tile from above
function spawnPour(tx, ty) {
  const w = gridToWorld(tx, ty);
  for (let i = 0; i < 12; i++) {
    particles.push({
      wx: w.x + (Math.random() - 0.5) * 10, wy: w.y - 7 + (Math.random() - 0.5) * 4,
      z: 22 + Math.random() * 10, vx: 0, vy: 6, vz: -6 - Math.random() * 10,
      life: 0.45 + Math.random() * 0.2, max: 0.65,
      color: i % 3 ? "#7fc2f0" : "#bfe4fb", size: 1.6 + Math.random() * 1.6,
    });
  }
}

function swing(tool) {
  player.swingMax = tool === "pick" ? 0.5 : 0.3; // mining is a slower down-hold-up strike
  player.swingT = player.swingMax; player.swingTool = tool;
  const s = { axe: "chop", pick: "mine", sword: "swing", hand: "swing" }[tool];
  if (s) playSfx(s);
}

function spawnParticles(tx, ty, color, n, spread = 26) {
  const w = gridToWorld(tx, ty);
  for (let i = 0; i < n; i++) {
    const a = Math.PI * 2 * (i / n) + (i * 1.7);
    particles.push({
      wx: w.x, wy: w.y, z: 8 + Math.random() * 6,
      vx: Math.cos(a) * spread * (0.4 + Math.random()),
      vy: Math.sin(a) * spread * 0.5 * (0.4 + Math.random()),
      vz: 40 + Math.random() * 50,
      life: 0.5 + Math.random() * 0.25, max: 0.75,
      color, size: 2 + Math.random() * 2,
    });
  }
}

function shakeProp(tx, ty) {
  const p = activeWorld.props[activeWorld.idx(tx, ty)];
  if (p) { p.shakeT = 0.22; if (!shakingProps.includes(p)) shakingProps.push(p); }
}

// ---------------- mobs ----------------
// The SERVER owns all mobs (shared + authoritative). The client renders the synced
// server mobs (env.mobs, eased in update()) and only ever sends attack intents.
// mobs/combat are live on the surface AND inside cave-type interiors (volcano, deep wild) — but NOT houses
function combatHere() { return !inside || (activeInterior && activeInterior.isCave); }
// returns true if the tool hit a mob (so it doesn't also till/etc.)
function attackMobs(t) {
  if (!combatHere()) return false;
  const list = env.mobs; // the synced server mobs
  let best = null, bd = 1.4;
  for (const m of (list || [])) { const d = Math.hypot(m.x - t.x, m.y - t.y); if (d < bd) { bd = d; best = m; } }
  if (!best || !inRange(best.x, best.y)) return false;
  const tool = TOOLS[selectedTool].id;
  const def = MOB_TYPES[best.type] || MOB_TYPES.wolf;
  swing(tool === "axe" || tool === "pick" ? tool : "hand");
  // server is authoritative: send the intent, play local feedback only
  net.sendAttackMob(best.id);
  const s = mobSmooth.get(best.id); if (s) s.hurtT = 0.25;
  spawnParticles(best.x, best.y, def.blood, 6, 22);
  playSfx("hit");
  // hit splat comes from the server's rolled damage (net.onHitSplat), not a local guess
  return true;
}

// strike another player — only inside a PvP zone, both players, in range
function attackRemotePlayers(t) {
  const deepWildPvp = inside && activeInterior && activeInterior.isDeep && activeInterior.deepKind === "wild"; // the Deep Wilderness chain is PvP
  if (!deepWildPvp && (inside || !inPvpZone(Math.round(player.gx), Math.round(player.gy)))) return false;
  let best = null, bd = 1.4;
  for (const o of env.remotePlayers) {
    if (!deepWildPvp && !inPvpZone(Math.round(o.x), Math.round(o.y))) continue;
    const d = Math.hypot(o.x - t.x, o.y - t.y);
    if (d < bd) { bd = d; best = o; }
  }
  if (!best || !inRange(best.x, best.y)) return false;
  swing(weaponDmg() > 0 ? "axe" : "hand");
  net.sendAttack(best.id);                       // server validates + applies the hit
  spawnParticles(best.x, best.y, "#c93b34", 6, 20);
  flash(`Struck ${best.name}!`);
  return true;
}

// ---------------- fishing (no minigame: cast at the water, a short reel, then one fish) ----------------
function startFishing(t) {
  if (fishing) return; // already casting
  if (!world.inBounds(t.x, t.y) || world.ground[world.idx(t.x, t.y)] !== T.WATER) { flash("Cast toward the water"); return; }
  const px = Math.round(player.gx), py = Math.round(player.gy);
  player.facing = t.x > px ? 2 : t.x < px ? 1 : t.y > py ? 0 : 3; // turn to face the water
  fishing = { tile: { x: t.x, y: t.y }, t: 0, dur: 3 + Math.random() * 2 }; // 3–5s to land one
  swing("rod"); flash("Casting…");
}
function pickFish() { return "sardine"; } // only sardines early on (better rods/spots will unlock more later)
function catchFish() {
  const f = pickFish();
  econAct("econ_fish", { fish: f });
  const tile = fishing.tile;
  spawnParticles(tile.x, tile.y, FISH[f].color, 10, 24);
  playSfx("catch");
  flash(`Caught a ${FISH[f].name}! ($${FISH[f].value})`); floatText(tile.x, tile.y, `+1 ${FISH[f].name}`, FISH[f].color);
  if (questHook) questHook("fish", { fish: f }); // fishing XP is granted server-side on the verified catch
  fishing = null;
}
function updateFishing(dt) { // count down the cast, then land exactly one fish
  if (!fishing) return;
  fishing.t += dt;
  if (fishing.t >= fishing.dur) catchFish();
}

// ---------------- timed auto-gather (RuneScape-style: click a resource, auto-walk + mine) ----------------
// Base seconds to harvest each resource; ores scale up by type. Clicking faster can't speed it
// (it's purely timer-driven) — that's the auto-clicker cap. Skill level (and, later, pickaxe tier)
// shortens it.
const GATHER_BASE = { wood: 2.0, stone: 2.0, coal: 3.0, iron: 4.0, gold: 5.0, berry: 1.2 }; // snappy actions — the RS-pace brake is the (halved) XP per action, not swing time
const GATHER_FLOOR = { wood: 1.0, stone: 1.0, coal: 3.0, iron: 2.5, gold: 4.0, berry: 1.0 }; // = the server's per-resource cooldownMs (server/balance.js); keep in sync or chops land but yield nothing
function gatherKindAt(t) {
  if (!activeWorld.inBounds(t.x, t.y)) return null;
  const p = activeWorld.props[activeWorld.idx(t.x, t.y)];
  if (!p) return null;
  if (p.type === "tree") return "wood";
  if (p.type === "rock") return "stone";
  if (p.type === "bush" && p.berries) return "berry";
  return null;
}
function gatherToolFor(kind) { return kind === "wood" ? "axe" : kind === "stone" ? "pick" : "hand"; }
function gatherDur(kind, prop) {
  const res = (kind === "stone" && prop && prop.ore) ? prop.ore : kind; // coal/iron/gold mine slower than plain stone
  const base = GATHER_BASE[res] || GATHER_BASE[kind] || 6.0;
  const skill = kind === "wood" ? "woodcutting" : kind === "stone" ? "mining" : "farming";
  const heldPick = (player.equip && player.equip.tool === "pick") ? (player.equip.tier || player.pickTier || 0) : 0;
  const ptier = kind === "stone" ? heldPick : (player.pickTier || 0); // mining speed follows the pickaxe you're HOLDING
  const speed = 1 + lvl(skill) * 0.018 + ptier * 0.25;
  // Floor matches the server's PER-RESOURCE action time (BALANCE.gather.cooldownMs): a chop
  // never finishes faster than the server will credit it, so a fast high-level gatherer can't
  // "chop but get nothing". The server stays the hard authority; this just keeps the client honest.
  let dur = Math.max(GATHER_FLOOR[res] || 1.0, base / speed);
  if (kind === "stone" && ptier <= 1) dur *= 2; // bronze (or no pick) mines at HALF speed — hold iron/steel for faster mining
  return dur;
}
function startGather(x, y, kind) {
  const prop = activeWorld.props[activeWorld.idx(x, y)];
  if (!prop) return;
  gathering = { x, y, kind, ore: prop.ore || null, dur: gatherDur(kind, prop), t: 0, swingAt: 0 };
}
function tickGather(dt) {
  if (!gathering) { player._ft = null; return; }
  const g = gathering;
  if (!inRange(g.x, g.y)) { if (!player.nav) { gathering = null; player._ft = null; } return; } // walked away / never arrived
  if (!gatherKindAt(g)) { gathering = null; player._ft = null; return; }                    // resource already gone
  player.facing = g.x < Math.round(player.gx) ? 1 : g.x > Math.round(player.gx) ? 2 : g.y < Math.round(player.gy) ? 3 : 0;
  player._ft = { x: g.x, y: g.y }; // exact resource tile -> the model faces it in full 8-dir (incl. diagonals) while chopping/mining
  g.t += dt; g.swingAt -= dt;
  if (g.swingAt <= 0) { swing(gatherToolFor(g.kind)); if (net.sendGatherSwing) net.sendGatherSwing(gatherToolFor(g.kind)); shakeProp(g.x, g.y); g.swingAt = 0.55; } // periodic swing animation (broadcast so others see the chop/mine)
  if (g.t >= g.dur) {
    let res = null, _hits = 0; do { res = activeWorld.hitProp(g.x, g.y); } while (res === "hit" && ++_hits < 50); // break it fully this cycle — BOUNDED so a stuck/NaN hp can't infinite-loop (client freeze)
    finishGather(g, res);
    gathering = null;
  }
}
function finishGather(g, res) { // the server verifies the node + grants the yield/XP (net.onGathered floats the real amounts)
  if (res === "wood") { econAct("econ_gather", { kind: "wood", x: g.x, y: g.y }); spawnParticles(g.x, g.y, "#8a5e34", 12, 30); spawnPropFx("break", g.x, g.y); if (questHook) questHook("chop", {}); }
  else if (res === "stone") { econAct("econ_gather", { kind: "stone", x: g.x, y: g.y }); spawnParticles(g.x, g.y, "#9aa0a2", 12, 30); spawnPropFx("break", g.x, g.y); if (questHook) questHook("mine", {}); }
  else if (res === "berry") { econAct("econ_gather", { kind: "berry", x: g.x, y: g.y }); spawnParticles(g.x, g.y, "#d23b32", 8, 20); }
}

// ---------------- save / load (localStorage) ----------------
const SAVE_KEY = "mytharus_save_v1";
const GEN_VERSION = 21; // bump when the map generation changes so saves don't restore stale terrain
function lsGet(k) { try { return typeof localStorage !== "undefined" ? localStorage.getItem(k) : null; } catch { return null; } }
function hasSave() { return !!lsGet(SAVE_KEY); }
function saveGame() {
  if (!started || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      v: 1, gen: GEN_VERSION, seed: world.seed, name: username,
      px: player.gx, py: player.gy, health: player.health, energy: player.energy,
      mount: player.mount, stats: player.stats, badges: player.badges, shackAt: player.shackAt, tools: player.tools,
      weaponTier: player.weaponTier, pickTier: player.pickTier, helmetTier: player.helmetTier, bodyTier: player.bodyTier, legsTier: player.legsTier,
      weaponsOwned: inv.weaponsOwned, picksOwned: inv.picksOwned, helmetsOwned: inv.helmetsOwned, bodiesOwned: inv.bodiesOwned, legsOwned: inv.legsOwned,
      skills: player.skills, quests,
      day: env.day, time: env.timeMin,
      money: inv.money, seeds: inv.seeds, produce: inv.produce, fish: inv.fish,
      wood: inv.wood, stone: inv.stone, coal: inv.coal, iron: inv.iron, gold: inv.gold, berry: inv.berry, meat: inv.meat,
      flint: inv.flint, cookedFish: inv.cookedFish, cookedMeat: inv.cookedMeat,
      silk: inv.silk, pelt: inv.pelt, venom: inv.venom, ember: inv.ember, ankh: inv.ankh, obsidian: inv.obsidian,
      bank: inv.bank,
      selectedSeed: inv.selectedSeed,
      appearance: player.appearance,
    })); // MAP (ground/props/crops) is NOT cached — always loaded fresh from the server on connect
  } catch { /* private mode / quota — ignore */ }
}
function loadGame() {
  const raw = lsGet(SAVE_KEY);
  if (!raw) return false;
  try {
    const d = JSON.parse(raw);
    if (!d || d.seed !== world.seed) return false;
    // MAP IS NEVER CACHED: terrain/props/crops are NOT restored from localStorage. The world is
    // always the seed-deterministic base + the server's authoritative overrides sent on connect,
    // so every client (and both URLs) shows the same live map — no stale per-origin snapshot.
    // restore saved position, but if the map changed under them (now water/lava/void), respawn home
    if (typeof d.px === "number" && !world.isSolid(Math.round(d.px), Math.round(d.py))) placePlayer(d.px, d.py);
    else placePlayer(world.spawn.x, world.spawn.y);
    if (typeof d.health === "number") player.health = d.health;
    if (typeof d.energy === "number") player.energy = d.energy;
    player.mount = d.mount || null;
    if (d.stats) Object.assign(player.stats, d.stats);
    if (d.badges) player.badges = d.badges;
    player.shackAt = d.shackAt || null;
    if (d.tools) player.tools = d.tools;
    player.weaponTier = d.weaponTier || 0; player.pickTier = d.pickTier || 0;
    player.helmetTier = d.helmetTier || 0; player.bodyTier = d.bodyTier || 0; player.legsTier = d.legsTier || 0;
    inv.weaponsOwned = Array.isArray(d.weaponsOwned) ? d.weaponsOwned : [];
    inv.picksOwned = Array.isArray(d.picksOwned) ? d.picksOwned : [];
    inv.helmetsOwned = Array.isArray(d.helmetsOwned) ? d.helmetsOwned : [];
    inv.bodiesOwned = Array.isArray(d.bodiesOwned) ? d.bodiesOwned : [];
    inv.legsOwned = Array.isArray(d.legsOwned) ? d.legsOwned : [];
    if (d.skills) for (const s of SKILLS) if (d.skills[s.id]) player.skills[s.id].xp = d.skills[s.id].xp || 0;
    if (d.quests) { quests.tutorialStep = d.quests.tutorialStep || 0; quests.daily = Array.isArray(d.quests.daily) ? d.quests.daily : []; quests.dailyDay = d.quests.dailyDay ?? -1; }
    if (d.bank && typeof d.bank === "object") inv.bank = d.bank;
    env.day = d.day || env.day; env.timeMin = d.time ?? env.timeMin;
    inv.money = d.money ?? inv.money;
    for (const c in inv.seeds) if (d.seeds && c in d.seeds) inv.seeds[c] = d.seeds[c];
    for (const c in inv.produce) if (d.produce && c in d.produce) inv.produce[c] = d.produce[c];
    for (const f in inv.fish) if (d.fish && f in d.fish) inv.fish[f] = d.fish[f];
    inv.wood = d.wood || 0; inv.stone = d.stone || 0; inv.coal = d.coal || 0; inv.berry = d.berry || 0; inv.meat = d.meat || 0;
    inv.flint = d.flint || 0; inv.cookedFish = d.cookedFish || 0; inv.cookedMeat = d.cookedMeat || 0;
    inv.silk = d.silk || 0; inv.pelt = d.pelt || 0; inv.venom = d.venom || 0; inv.ember = d.ember || 0; inv.ankh = d.ankh || 0; inv.obsidian = d.obsidian || 0;
    if (d.selectedSeed && CROPS[d.selectedSeed]) inv.selectedSeed = d.selectedSeed;
    if (!lookEdited && d.appearance && typeof d.appearance === "object") {
      for (const k of Object.keys(DEFAULT_LOOK)) if (typeof d.appearance[k] === "string") player.appearance[k] = d.appearance[k];
      if (typeof refreshCustomSel === "function") refreshCustomSel();
    }
    updateHud(); updateHotbar(); updateHealth(); updateEnergy();
    return true;
  } catch { return false; }
}

// inventory & economy — seeds/produce maps cover every crop type
const SEED_ORDER = Object.keys(CROPS);
const STARTER_SEEDS = {}; // server-authoritative now: Maren gifts the first turnip seed, the shop sells more
const inv = {
  money: 500,
  bankCoins: 0,
  seeds: Object.fromEntries(SEED_ORDER.map((c) => [c, STARTER_SEEDS[c] || 0])),
  produce: Object.fromEntries(SEED_ORDER.map((c) => [c, 0])),
  fish: Object.fromEntries(Object.keys(FISH).map((f) => [f, 0])),
  wood: 0, stone: 0, coal: 0, iron: 0, gold: 0, berry: 0, meat: 0, flint: 0, bones: 0, bond: 0,
  silk: 0, pelt: 0, venom: 0, ember: 0, ankh: 0, obsidian: 0, // mob drops (spider/yeti/cobra/imp + boss trophies)
  strengthPotion: 0, regenPotion: 0, healthPotion: 0, speedPotion: 0, antifirePotion: 0,
  cookedFish: 0, cookedMeat: 0,
  kills: {}, bestiaryClaims: {}, // bestiary mirrors (server-authoritative; synced via the econ snapshot)
  weaponsOwned: [], armorsOwned: [], picksOwned: [], helmetsOwned: [], bodiesOwned: [], legsOwned: [], // tiers owned (1..3); equipped tier is on player
  bank: {}, // banked item stacks (id -> qty), separate from the backpack
  selectedSeed: "turnip",
};
const SELL = { wood: 2, stone: 5, coal: 12, iron: 28, gold: 90, berry: 15, meat: 20, flint: 6, cookedFish: 6, cookedMeat: 60, silk: 18, venom: 45, pelt: 120, ember: 25, ankh: 500, obsidian: 220 }; // mob-drop prices mirror server FLAT_SELL

// ---- quests (B): a tutorial chain + daily quests, driven by questHook() events ----
// Onboarding chain: each skill is gated behind MEETING its teacher (who hands you the tool), so a new
// player is always sent somewhere concrete. `target` drives the on-screen guidance arrow.
const TUTORIAL = [
  { event: "meet", who: "Bjorn the Woodcutter", desc: "Visit Bjorn the Woodcutter for an 🪓 axe", gold: 10, target: { npc: "Bjorn the Woodcutter" } },
  { event: "chop", desc: "Chop down a tree (tap a tree)", gold: 30, target: { prop: "tree" } },
  { event: "meet", who: "Doran the Miner", desc: "Visit Doran the Miner for a ⛏️ pick", gold: 10, target: { npc: "Doran the Miner" } },
  { event: "mine", desc: "Mine a rock", gold: 30, target: { prop: "rock" } },
  { event: "meet", who: "Maren the Farmer", desc: "Visit Maren the Farmer for a hoe, seeds + watering can", gold: 10, target: { npc: "Maren the Farmer" } },
  { event: "plant", desc: "Till soil + plant a seed", gold: 20 },
  { event: "water", desc: "Water your crop", gold: 20 },
  { event: "harvest", desc: "Harvest a ripe crop", gold: 45 },
  { event: "meet", who: "Wren the Fisher", desc: "Visit Wren the Fisher for a 🎣 rod", gold: 10, target: { npc: "Wren the Fisher" } },
  { event: "fish", desc: "Catch a fish at the dock", gold: 40, target: { tile: "dock" } },
  { event: "cook", desc: "Cook food at a campfire (press C near flint + wood)", gold: 45 },
  { event: "kill", desc: "Defeat a monster", gold: 70 },
];
const DAILY_POOL = [
  { event: "chop", verb: "Chop", noun: "trees", min: 5, max: 12, per: 6, skill: "woodcutting" },
  { event: "mine", verb: "Mine", noun: "rocks", min: 5, max: 12, per: 6, skill: "mining" },
  { event: "fish", verb: "Catch", noun: "fish", min: 4, max: 9, per: 9, skill: "fishing" },
  { event: "harvest", verb: "Harvest", noun: "crops", min: 4, max: 9, per: 8, skill: "farming" },
  { event: "cook", verb: "Cook", noun: "food", min: 3, max: 7, per: 9, skill: "cooking" },
  { event: "kill", verb: "Defeat", noun: "monsters", min: 3, max: 7, per: 14, skill: "combat" },
  { event: "mine", verb: "Mine", noun: "rocks for coal", min: 6, max: 14, per: 7, skill: "mining" },
];
const quests = { tutorialStep: 0, daily: [], dailyDay: -1 };

// ---- badges: lifetime achievement milestones (one-time, persistent) ----
const BADGES = [
  { id: "lumberjack", name: "🪓 Lumberjack", desc: "Chop 100 trees", stat: "chop", n: 100, gold: 300 },
  { id: "miner", name: "⛏️ Prospector", desc: "Mine 100 rocks", stat: "mine", n: 100, gold: 300 },
  { id: "angler", name: "🎣 Angler", desc: "Catch 60 fish", stat: "fish", n: 60, gold: 300 },
  { id: "farmer", name: "🌾 Farmhand", desc: "Harvest 120 crops", stat: "harvest", n: 120, gold: 300 },
  { id: "chef", name: "🍳 Chef", desc: "Cook 60 dishes", stat: "cook", n: 60, gold: 300 },
  { id: "slayer", name: "⚔️ Slayer", desc: "Defeat 100 monsters", stat: "kill", n: 100, gold: 500 },
  { id: "rider", name: "🐴 Rider", desc: "Tame your first mount", stat: "mount", n: 1, gold: 200 },
  { id: "tycoon", name: "💰 Tycoon", desc: "Hold $5,000 at once", stat: "gold", n: 5000, gold: 0 },
];
function checkBadges() {
  for (const b of BADGES) {
    if (player.badges[b.id]) continue;
    const have = b.stat === "gold" ? inv.money : (player.stats[b.stat] || 0);
    if (have >= b.n) {
      player.badges[b.id] = true;
      if (b.gold) inv.money += b.gold;
      playSfx("levelup"); toast(`🏆 Badge earned: ${b.name}${b.gold ? ` (+$${b.gold})` : ""}`);
    }
  }
}
function syncQuests() { // push quest progress to the server (persisted in the account; survives death/relog/new device)
  try { net.sendQuests({ tutorialStep: quests.tutorialStep | 0, dailyDay: quests.dailyDay | 0, daily: (quests.daily || []).map((q) => ({ id: q.event, n: q.count | 0, need: q.target | 0, done: !!q.done, label: q.label || "", reward: q.gold | 0 })) }); } catch { /* offline; localStorage still holds it */ }
}
function rollDailies(day) {
  const pool = DAILY_POOL.slice(), picks = [];
  for (let i = 0; i < 3 && pool.length; i++) picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  quests.daily = picks.map((p) => {
    const target = p.min + Math.floor(Math.random() * (p.max - p.min + 1));
    return { event: p.event, target, count: 0, done: false, gold: target * p.per, xp: target * 5, skill: p.skill, label: `${p.verb} ${target} ${p.noun}` };
  });
  quests.dailyDay = day;
  syncQuests();
}
questHook = (event, detail) => {
  if (event in player.stats) { player.stats[event]++; checkBadges(); } // lifetime totals -> badges
  const step = TUTORIAL[quests.tutorialStep];
  if (step && step.event === event && (!step.who || step.who === detail)) { // "meet" steps require the right NPC

    inv.money += step.gold; quests.tutorialStep++;
    toast(`✅ ${step.desc.split(" (")[0]} (+$${step.gold})`);
    floatText(player.gx, player.gy, `+$${step.gold}`, "#ffe14a"); updateHud();
    if (quests.tutorialStep >= TUTORIAL.length) toast("🏆 Tutorial complete! Daily quests await — press J.");
    syncQuests();
  }
  let dailyChanged = false;
  for (const q of quests.daily) {
    if (q.done || q.event !== event) continue;
    if (++q.count >= q.target) { q.done = true; inv.money += q.gold; gainXp(q.skill, q.xp); toast(`🏅 Daily done: ${q.label} (+$${q.gold})`); updateHud(); }
    dailyChanged = true;
  }
  if (dailyChanged) syncQuests();
  if (typeof renderQuests === "function" && questsEl && !questsEl.classList.contains("hidden")) renderQuests();
  if (typeof updateTracker === "function") updateTracker();
};

// tools
const TOOLS = [
  { id: "hoe",  ico: "⛏", lbl: "Hoe",   key: "1" },
  { id: "can",  ico: "🪣", lbl: "Water", key: "2" },
  { id: "seed", ico: "🌱", lbl: "Seeds", key: "3" },
  { id: "axe",  ico: "🪓", lbl: "Axe",   key: "4" },
  { id: "pick", ico: "⚒", lbl: "Bronze Pick",  key: "5" },
  { id: "hand", ico: "✋", lbl: "Hand",  key: "6" },
  { id: "rod",  ico: "🎣", lbl: "Rod",   key: "7" },
];
const TOOL_ICONS = {}; // drawn pixel-art hotbar icons (emoji rendered wrong/inconsistently per device)
let selectedTool = 5; // start on Hand (the only tool you own until a teacher gives the rest)
let selectedSlot = -1; // the ACTIVE hotbar slot (-1 = fists/none); the source of truth for which slot glows + which seed is active
// the hotbar is 8 slots you fill by dragging tools in from the backpack. hotbarSlots[slot] = a tool id
// (or null). Persisted. A slot is usable only while you own that tool (so death-strip empties it).
const HOTBAR_SLOTS = 8;
let hotbarSlots = loadHotbarSlots();
function loadHotbarSlots() {
  try { const a = JSON.parse(lsGet("mytharus_hotslots") || "null"); if (Array.isArray(a) && a.length === HOTBAR_SLOTS) return a.map((x) => (typeof x === "string" && x !== "hand" ? x : null)); } catch { /* fall through */ } // drop legacy Hand
  return new Array(HOTBAR_SLOTS).fill(null); // hotbar starts EMPTY — no Hand tile; bare fists are automatic when you attack without a weapon
}
function saveHotbarSlots() { try { localStorage.setItem("mytharus_hotslots", JSON.stringify(hotbarSlots)); } catch { /* private mode */ } }
// ---- food on the hotbar: drag a food item in, then TAP the slot or press its number key to eat one ----
function foodDef(key) { // hotbar food key -> { count, heal, label, consume id, dec, display ico }. Heal amounts mirror eat() in the backpack.
  const fimg = (id, alt) => `<img src="img/items/${id}.png?v=78" width="22" height="22" style="border-radius:4px" alt="${alt}">`; // same PNG as inventory/GE, sized for the hotbar
  if (key === "food:cookedFish") return { count: () => inv.cookedFish || 0, heal: 42, label: "cooked fish", consume: "cookedFish", dec: () => { inv.cookedFish--; }, ico: fimg("cookedFish", "cooked fish") };
  if (key === "food:cookedMeat") return { count: () => inv.cookedMeat || 0, heal: 48, label: "cooked meat", consume: "cookedMeat", dec: () => { inv.cookedMeat--; }, ico: fimg("cookedMeat", "cooked meat") };
  if (key === "food:berry") return { count: () => inv.berry || 0, heal: 12, label: "berry", consume: "berry", dec: () => { inv.berry--; }, ico: fimg("berry", "berry") };
  if (key && key.startsWith("food:p_")) { const crop = key.slice(7); if (!CROPS[crop]) return null; return { count: () => (inv.produce[crop] || 0), heal: 22, label: CROPS[crop].name, consume: "p_" + crop, dec: () => { inv.produce[crop]--; }, ico: `<img src="img/crops/${crop}.png" width="22" height="22" style="border-radius:4px" alt="${CROPS[crop].name}">` }; }
  return null;
}
function foodKeyFromDrag(data) { // map a backpack drag key to a hotbar food key (null if not food)
  if (typeof data !== "string") return null;
  if (data.startsWith("food:")) return foodDef(data) ? data : null;
  if (data === "cooked:fish") return "food:cookedFish";
  if (data === "cooked:meat") return "food:cookedMeat";
  if (data === "material:berry") return "food:berry";
  if (data.startsWith("produce:")) { const k = "food:p_" + data.slice(8); return foodDef(k) ? k : null; }
  return null;
}
// ---- potions on the hotbar: drag one in from the backpack, then TAP the slot or press its number key to drink one ----
const POTION_ITEMS = { strength: "strengthPotion", regen: "regenPotion", health: "healthPotion", speed: "speedPotion", antifire: "antifirePotion" }; // econ `which` -> inv item
function potionDef(key) { // hotbar potion key ("potion:strength") -> { count, which, item, label, display ico }. Mirrors foodDef.
  if (typeof key !== "string" || !key.startsWith("potion:")) return null;
  const which = key.slice(7), item = POTION_ITEMS[which];
  if (!item) return null;
  const label = { strength: "Strength Potion", regen: "Regen Potion", health: "Health Potion", speed: "Speed Potion", antifire: "Antifire Potion" }[which];
  const ico = `<img src="img/items/${item}.png?v=78" width="22" height="22" style="border-radius:4px" alt="${label}">`; // same PNG as inventory/GE, sized for the hotbar (antifire has a PNG now too)
  return { which, item, count: () => inv[item] || 0, label, ico };
}
// the usable (owned) tools currently in the bar — for number keys / scroll / first-owned selection
function ownedHotbar() { return hotbarSlots.map((id, i) => ({ id, i })).filter((s) => s.id && (s.id === "hand" || player.tools[s.id])).map((s) => TOOLS.findIndex((t) => t.id === s.id)).filter((idx) => idx >= 0); }
// a tool dropped onto a slot (from the backpack: "tool:axe") or another slot ("slot:3")
function hotbarDrop(data, slot) {
  if (typeof data !== "string") return;
  if (data.startsWith("tool:")) { const id = data.slice(5); hotbarSlots.forEach((s, i) => { if (s === id) hotbarSlots[i] = null; }); hotbarSlots[slot] = id; } // a tool lives in ONE slot
  else if (data.startsWith("seed:") || data.startsWith("s_")) { const crop = data.startsWith("seed:") ? data.slice(5) : data.slice(2); if (!CROPS[crop]) return; const key = "seed:" + crop; hotbarSlots.forEach((s, i) => { if (s === key) hotbarSlots[i] = null; }); hotbarSlots[slot] = key; } // a seed type lives in ONE slot
  else if (data.startsWith("pick:")) { const t = +data.slice(5); if (!PICKS[t - 1]) return; player.tools.pick = true; const key = "pick:" + t; hotbarSlots.forEach((s, i) => { if (s === key) hotbarSlots[i] = null; }); hotbarSlots[slot] = key; } // each pickaxe TIER is its own slot (bronze/iron/steel coexist); the one you HOLD gives the mining boost
  else if (data.startsWith("weapon:")) { const t = +data.slice(7); if (!WEAPONS[t - 1]) return; const key = "weapon:" + t; hotbarSlots.forEach((s, i) => { if (s === key) hotbarSlots[i] = null; }); hotbarSlots[slot] = key; } // each weapon TIER is its own slot; SELECT it to wield (sets weaponTier)
  else if (data.startsWith("slot:")) { const from = +data.slice(5); if (from === slot) return; const t = hotbarSlots[from]; hotbarSlots[from] = hotbarSlots[slot]; hotbarSlots[slot] = t; }
  else if (data.startsWith("potion:")) { if (!potionDef(data)) return; hotbarSlots.forEach((s, i) => { if (s === data) hotbarSlots[i] = null; }); hotbarSlots[slot] = data; } // a potion TYPE lives in one slot; tap/number-key drinks one
  else if (foodKeyFromDrag(data)) { const key = foodKeyFromDrag(data); hotbarSlots.forEach((s, i) => { if (s === key) hotbarSlots[i] = null; }); hotbarSlots[slot] = key; } // a food TYPE lives in one slot; tap/number-key eats one
  else return;
  saveHotbarSlots(); buildHotbar();
}
const ENERGY_COST = { hoe: 2, can: 1, seed: 1, axe: 4, pick: 5, hand: 1, rod: 0 };

// time
const env = {
  timeMin: 6 * 60,      // start 06:00
  day: 1,
  season: "Spring",
  timeScale: 2.2,        // game-minutes per real second  (~11 min real / day)
  target: null,
  targetValid: false,
  showTarget: true,
  ambient: { r: 0, g: 0, b: 0, a: 0 },
  particles, // transient FX list (chips, splashes, harvest)
  propFx,    // falling trees / breaking rocks
  floaters,  // rising "+1 item" texts
  remotePlayers: [], // other connected players (multiplayer)
};

// ---------------- multiplayer ----------------
const net = new Net();
net.worldId = (() => { try { return localStorage.getItem("mytharus_world") || "1"; } catch { return "1"; } })(); // RS-style world choice (endpoint resolves via the config.js allowlist)
function setWorld(id) { net.worldId = String(id); try { localStorage.setItem("mytharus_world", net.worldId); } catch { /* private mode */ } }
const remoteSmooth = new Map(); // id -> {x,y} eased render position for other players
const mobSmooth = new Map();    // server-mob id -> {x,y,hurtT,animT} eased render state
let username = "";
let netSendAccum = 0;
// dead-reckoning send state: only emit a move when our velocity/heading changes (not every frame)
const lastMoveVel = { x: 0, y: 0 };   // velocity of the current/most-recent tile step (bridges the inter-step gap)
let moveStoppedT = 0;                  // seconds since moving went false (debounces real stops vs. step gaps)
const lastSentVel = { x: 0, y: 0 };    // last velocity we actually transmitted
let lastSentMoving = false, lastSentFacing = 0, lastSentX = 0, lastSentY = 0;

// ---------------- input ----------------
const keys = new Set();
let mouse = { x: 0, y: 0 };
let started = false;
let connLost = false; // server connection dropped -> game is paused (online-only, no offline play)
let dialogOpen = false; // an NPC dialog box is open -> world input is captured by it
let pointerTouch = false; // last input was touch -> hide the floor cursor
// connection overlay: shown while the server is unreachable — during the INITIAL connect
// ("connect"/"retry" modes) AND on a mid-game drop ("lost", the default). The game is
// paused (connLost) the whole time; play resumes only when we're back online.
let connEl = null, connRetryNow = null; // connRetryNow: the "Retry" button short-circuits the auto-retry backoff
function showConnLost(mode) {
  connLost = true;
  if (!connEl) {
    connEl = document.createElement("div");
    connEl.style.cssText = "position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(8,10,12,.74);color:#e8ecdd;font:600 19px Cinzel, serif;text-align:center;backdrop-filter:blur(2px)";
    document.body.appendChild(connEl);
  }
  connEl.innerHTML = mode === "connect"
    ? `<div><div style="font-size:36px;margin-bottom:10px">📡</div>Connecting…<br><span style="font:400 14px Cinzel, serif;opacity:.82">Reaching the Mytharus server</span></div>`
    : mode === "retry"
    ? `<div><div style="font-size:36px;margin-bottom:10px">📡</div>Server unavailable<br><span style="font:400 14px Cinzel, serif;opacity:.82">Retrying automatically…</span><br><button id="conn-retry" style="margin-top:14px;padding:9px 22px;font:700 15px Cinzel, serif;background:linear-gradient(#f3ab4c,#e07d2c);color:#3a2410;border:none;border-radius:8px;cursor:pointer">Retry now</button></div>`
    : `<div><div style="font-size:36px;margin-bottom:10px">📡</div>Connection lost<br><span style="font:400 14px Cinzel, serif;opacity:.82">Reconnecting to the server…</span></div>`;
  const rb = connEl.querySelector("#conn-retry");
  if (rb) rb.onclick = () => { if (connRetryNow) connRetryNow(); };
  connEl.style.display = "flex";
}
function hideConnLost() { connLost = false; if (connEl) connEl.style.display = "none"; }
// The server rejected our stored token at join (expired, or the server's signing secret rotated) —
// we're connected but as a GUEST: no account, no economy, "Log in to trade" everywhere. The client
// can't detect this itself (it can only read the token's expiry, not verify the signature), so this
// is driven by the server's "authfail" message. Clear the dead session and force a re-login.
function showSessionExpired() {
  clearAuth();
  connLost = true; // pause the world — playing on as an anonymous guest would just lose progress
  if (!connEl) {
    connEl = document.createElement("div");
    connEl.style.cssText = "position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(8,10,12,.74);color:#e8ecdd;font:600 19px Cinzel, serif;text-align:center;backdrop-filter:blur(2px)";
    document.body.appendChild(connEl);
  }
  connEl.innerHTML = `<div><div style="font-size:36px;margin-bottom:10px">🔑</div>Session expired<br><span style="font:400 14px Cinzel, serif;opacity:.82">Your login is no longer valid — sign in again to trade and keep progress</span><br><button id="conn-relogin" style="margin-top:14px;padding:9px 22px;font:700 15px Cinzel, serif;background:linear-gradient(#f3ab4c,#e07d2c);color:#3a2410;border:none;border-radius:8px;cursor:pointer">Log in</button></div>`;
  const rb = connEl.querySelector("#conn-relogin");
  if (rb) rb.onclick = () => location.reload(); // auth is cleared -> the reload lands on the login screen
  connEl.style.display = "flex";
}

addEventListener("keydown", (e) => {
  if (dialogOpen) { // NPC dialog captures input: space/enter advances, 1-9 picks an answer, Esc closes
    if (e.key === "Escape") closeDialog();
    else if (e.key === " " || e.key === "Enter") advanceDialog();
    else if (/^[1-9]$/.test(e.key) && convo && convo.options && convo.page >= convo.pages.length - 1) {
      const o = convo.options[Number(e.key) - 1]; if (o) { playSfx("door"); selectOption(o); }
    }
    e.preventDefault(); return;
  }
  if (!started || connLost) return;
  if (wardrobeOpen()) { if (e.key === "Escape" || e.key.toLowerCase() === "o") closeWardrobe(); return; } // wardrobe captures input
  if (e.target && e.target.tagName === "INPUT") return; // typing in chat/username
  if (e.key === "Enter") { chatInputEl.focus(); e.preventDefault(); return; } // Enter opens the chat box (Enter again sends)
  const k = e.key.toLowerCase();
  keys.add(k);
  if (k >= "1" && k <= "8") selectSlot(+k - 1); // number key 1-8 selects that hotbar slot (tool / specific seed / fists)
  if (k === "e") interact();
  if (k === "b") buySeed();
  if (k === "c") makeFire();
  if (k === "h") makeShack();
  if (k === " " || k === "z") trySleep();
  if (k === "-" || k === "_") cam.zoom = Math.max(0.8, +(cam.zoom - 0.1).toFixed(2));
  if (k === "=" || k === "+") cam.zoom = Math.min(2.5, +(cam.zoom + 0.1).toFixed(2));
  if (k === "i") toggleInventory();
  if (k === "k") { if (skillsEl.classList.contains("hidden")) openSkills(); else closeSkills(); }
  if (k === "f") { if (friendsEl.classList.contains("hidden")) openFriends(); else closeFriends(); }
  if (k === "j") { if (questsEl.classList.contains("hidden")) openQuests(); else closeQuests(); }
  if (k === "m") { if (marketEl.classList.contains("hidden")) openMarket(); else closeMarket(); }
  if (k === "n") { toast(toggleMuted() ? "🔇 Sound off" : "🔊 Sound on"); }
  if (k === "l") openLeaderboard();
  if (k === "g") { if (bestiaryEl.classList.contains("hidden")) openBestiary(); else closeBestiary(); }
  if (k === "p") { if (prayersEl.classList.contains("hidden")) openPrayers(); else closePrayers(); }
  if (k === "o") { wardrobeOpen() ? closeWardrobe() : openWardrobe(); }
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

// drag the map with the RIGHT mouse button to look around (RuneScape-style).
// camPanWorld is a world-space camera offset.
let camPanWorld = { x: 0, y: 0 };
let panning = false, panLast = null, panMoved = 0;
canvas.addEventListener("mousemove", (e) => {
  mouse.x = e.clientX; mouse.y = e.clientY; pointerTouch = false;
  if (panning && panLast) {
    const dx = e.clientX - panLast.x, dy = e.clientY - panLast.y;
    camPanWorld.x -= dx / cam.zoom; camPanWorld.y -= dy / cam.zoom; // drag the map under the cursor
    panMoved += Math.abs(dx) + Math.abs(dy); panLast = { x: e.clientX, y: e.clientY };
  }
});
// desktop left-click: use the tool on an adjacent target, otherwise click-to-walk there
canvas.addEventListener("mousedown", (e) => {
  if (e.button === 2) { panning = true; panLast = { x: e.clientX, y: e.clientY }; panMoved = 0; return; }
  if (started && !connLost && !dialogOpen && e.button === 0) handleTap(e.clientX, e.clientY);
});
addEventListener("mouseup", (e) => { if (e.button === 2 && panning) panning = false; });
canvas.addEventListener("contextmenu", (e) => { e.preventDefault(); }); // right-drag pans the camera
canvas.addEventListener("wheel", (e) => {
  if (!started || connLost) return;
  e.preventDefault();
  if (e.shiftKey) {
    // shift+wheel cycles the hotbar tool (also: number keys 1–9, or click the hotbar)
    const owned = ownedSlots(); // scroll cycles the usable SLOTS currently in the bar (so multiple seed slots are distinct)
    if (owned.length) { const cur = owned.indexOf(selectedSlot); selectSlot(owned[((cur < 0 ? 0 : cur) + (e.deltaY > 0 ? 1 : -1) + owned.length) % owned.length]); }
  } else {
    // plain wheel zooms the camera
    const factor = e.deltaY > 0 ? 0.95 : 1.05; // gentler zoom step
    cam.zoom = Math.max(0.8, Math.min(2.5, +(cam.zoom * factor).toFixed(3)));
  }
}, { passive: false });

// select a hotbar tool and equip it in hand (any slot is selectable; using a tool you don't
// own simply does nothing — the action, not the hotbar, is gated)
function selectTool(i) {
  selectedTool = i;
  const id = TOOLS[i].id;
  player.equip = { kind: "tool", tool: id };
  selectedSlot = hotbarSlots.findIndex((s) => s === id); // glow the slot holding this tool (-1 if auto-fists / not on the bar)
  updateHotbar();
}
// select a hotbar SLOT (handles per-crop seed slots + empty=fists). This is the primary selector
// (number keys / clicks / scroll go through here) so multiple seed slots stay distinguishable.
function selectSlot(slot) {
  const t = slotTool(slot);
  if (t && t.id === "food") { eatFromHotbar(slot); return; } // a food slot: eat one, never equip it as a tool
  if (t && t.id === "potion") { drinkFromHotbar(slot); return; } // a potion slot: drink one, never equip it as a tool
  if (t && t.id === "weapon") { // a weapon slot: WIELD it (server sets weaponTier -> combat uses it) and render the sword
    selectedSlot = slot;
    if (equippedTier("weapon") !== t.tier) { econAct("econ_equipgear", { kind: "weapon", idx: t.tier - 1 }); player.weaponTier = t.tier; } // optimistic; snapshot confirms
    selectedTool = TOOLS.findIndex((x) => x.id === "hand");
    player.equip = { kind: "tool", tool: "hand" }; // hand + weaponTier>0 -> the held-sword renders
    updateHotbar(); return;
  }
  if (!t) { selectedSlot = -1; selectedTool = TOOLS.findIndex((x) => x.id === "hand"); player.equip = { kind: "tool", tool: "hand" }; updateHotbar(); return; } // empty -> bare fists
  selectedSlot = slot;
  if (t.id === "seed" && t.crop) inv.selectedSeed = t.crop; // a seed slot makes ITS crop the active one to plant
  selectedTool = TOOLS.findIndex((x) => x.id === t.id);
  player.equip = { kind: "tool", tool: t.id, tier: t.tier || 0 }; // tier carries the HELD pickaxe's mining boost (client-side; no gear-toggle round-trip)
  updateHotbar();
}
function ownedSlots() { return hotbarSlots.map((id, i) => i).filter((i) => { const t = slotTool(i); return t && !((t.id === "food" || t.id === "potion") && t.count <= 0); }); } // usable slots for scroll-cycling (skip depleted food/potions)
function ensureSeedInHotbar(crop) { // drop a seed into the first free hotbar slot if it isn't already on the bar
  const key = "seed:" + crop;
  if (hotbarSlots.includes(key)) return;
  const e = hotbarSlots.indexOf(null); if (e < 0) return; // bar full -> leave it; selecting still sets the active seed
  hotbarSlots[e] = key; saveHotbarSlots(); buildHotbar();
}
function pruneSeedSlots() { // a seed slot whose stack is now empty leaves the hotbar entirely (no "0" stub)
  let changed = false;
  for (let i = 0; i < hotbarSlots.length; i++) {
    const id = hotbarSlots[i];
    if (typeof id === "string" && id.startsWith("seed:") && !(inv.seeds[id.slice(5)] > 0)) {
      if (selectedSlot === i) { selectedSlot = -1; selectedTool = TOOLS.findIndex((x) => x.id === "hand"); player.equip = { kind: "tool", tool: "hand" }; } // active seed ran out -> bare fists
      hotbarSlots[i] = null; changed = true;
    }
  }
  if (changed) { saveHotbarSlots(); buildHotbar(); }
  return changed;
}
// grant a tool from an NPC
function giveTool(id) {
  if (player.tools[id]) return false;
  player.tools[id] = true;
  econAct("econ_tool", { id }); // persist server-side so it survives disconnects
  ensureInHotbar(id); // a freshly-received tool auto-fills a free hotbar slot
  buildHotbar(); updateHotbar(); saveGame();
  return true;
}
function ensureInHotbar(id) { // put an owned tool in the first free hotbar slot if it isn't already on the bar
  if (id === "hand" || !player.tools[id] || hotbarSlots.includes(id)) return;
  const e = hotbarSlots.indexOf(null); if (e < 0) return; // bar full -> leave it in the backpack
  hotbarSlots[e] = id; saveHotbarSlots();
}

// ---- touch / mobile ----
let touchPt = null, pinchD0 = 0, pinchZ0 = 1;
function touchDist(t) {
  const dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
  return Math.hypot(dx, dy);
}
canvas.addEventListener("touchstart", (e) => {
  document.body.classList.add("touch");
  pointerTouch = true;
  if (!started || connLost) return;
  if (e.touches.length >= 2) {
    pinchD0 = touchDist(e.touches); pinchZ0 = cam.zoom; touchPt = null;
  } else {
    const t = e.touches[0];
    touchPt = { x: t.clientX, y: t.clientY };
    mouse.x = t.clientX; mouse.y = t.clientY; // move the tile highlight under the finger
  }
  e.preventDefault();
}, { passive: false });
canvas.addEventListener("touchmove", (e) => {
  if (!started || connLost) return;
  if (e.touches.length >= 2 && pinchD0) {
    cam.zoom = Math.max(0.8, Math.min(2.5, pinchZ0 * (1 + (touchDist(e.touches) / pinchD0 - 1) * 0.5))); // halve pinch sensitivity
  } else if (e.touches.length === 1) {
    mouse.x = e.touches[0].clientX; mouse.y = e.touches[0].clientY;
  }
  e.preventDefault();
}, { passive: false });
canvas.addEventListener("touchend", (e) => {
  if (!started || connLost) { e.preventDefault(); return; }
  if (touchPt && e.changedTouches.length) {
    const t = e.changedTouches[0];
    const moved = Math.hypot(t.clientX - touchPt.x, t.clientY - touchPt.y);
    if (moved < 16) handleTap(t.clientX, t.clientY); // a tap, not a drag
  }
  touchPt = null; pinchD0 = 0;
  e.preventDefault();
}, { passive: false });

// Tap a tile: use the current tool if it's adjacent & valid, otherwise walk there.
function handleTap(sx, sy) {
  if (fishing) return; // already casting — ignore taps until the fish lands
  const t = tileAt(sx, sy);
  // tap the map edge (the outermost tile, or just off-map) toward a connecting cell -> walk onto the edge + cross there
  if (activeWorld === world && clientMap && !inside && !editMode) {
    const eb = mapBounds(clientMap), cc = +clientMap.split("_")[0], cr = +clientMap.split("_")[1];
    let nx = null, ny = null, cdir = null;
    if (t.x >= eb.x1 - 1 && isCrossCell(cc + 1, cr)) { nx = eb.x1 - 1; ny = Math.max(eb.y0, Math.min(eb.y1 - 1, t.y)); cdir = [1, 0]; }
    else if (t.x <= eb.x0 && isCrossCell(cc - 1, cr)) { nx = eb.x0; ny = Math.max(eb.y0, Math.min(eb.y1 - 1, t.y)); cdir = [-1, 0]; }
    else if (t.y >= eb.y1 - 1 && isCrossCell(cc, cr + 1)) { ny = eb.y1 - 1; nx = Math.max(eb.x0, Math.min(eb.x1 - 1, t.x)); cdir = [0, 1]; }
    else if (t.y <= eb.y0 && isCrossCell(cc, cr - 1)) { ny = eb.y0; nx = Math.max(eb.x0, Math.min(eb.x1 - 1, t.x)); cdir = [0, -1]; }
    if (cdir) {
      if (Math.round(player.gx) === nx && Math.round(player.gy) === ny) { stepTile(cdir[0], cdir[1]); return; } // already on the edge -> cross now
      player.nav = { x: nx, y: ny }; pendingCross = cdir; pendingGather = null; pendingFish = null; player.pendingTalk = null; combatTarget = null; combatFoe = null; pendingLoot = null; return;
    }
  }
  if (!activeWorld.inBounds(t.x, t.y)) return;
  if (editMode && mapAdmin) { if (inside) paintFurniture(t.x, t.y); else paintTile(t.x, t.y); return; } // admin map editor: a tap paints the brush (outdoors) or furniture (indoors)
  mouse.x = sx; mouse.y = sy;
  combatTarget = null; combatFoe = null; pendingLoot = null; pendingCook = null; pendingPray = null; // any tap breaks the current auto-attack/auto-loot/cook-walk (re-set below only if you tapped a mob/foe/tomb/fire)
  // clicking ON an NPC's sprite -> walk over and talk. Tight screen hit-test (the drawn body box)
  // so taps just *near* an NPC don't trigger it.
  const z = cam.zoom;
  const npcList = inside ? (activeInterior && activeInterior.npcs) : world.npcs; // shop interiors have a clickable shopkeeper
  const npc = npcList && npcList.find((n) => {
    const wp = gridToWorld(n.x, n.y), s = cam.worldToScreen(wp.x, wp.y);
    return sx >= s.x - 15 * z && sx <= s.x + 15 * z && sy >= s.y - 45 * z && sy <= s.y + 8 * z;
  });
  if (npc) {
    if (Math.hypot(npc.x - player.gx, npc.y - player.gy) <= 1.8) { player.nav = null; player.pendingTalk = null; talkToNpc(); }
    else { // walk to a free tile NEXT TO the npc (not onto them), nearest the player; pendingTalk talks on arrival
      let dst = null, bd = Infinity;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ax = npc.x + dx, ay = npc.y + dy;
        if (activeWorld.isSolid(ax, ay)) continue;
        const d = Math.hypot(ax - player.gx, ay - player.gy);
        if (d < bd) { bd = d; dst = { x: ax, y: ay }; }
      }
      player.nav = dst || { x: npc.x, y: npc.y }; player.pendingTalk = npc;
    }
    return;
  }
  // tap another player OUTSIDE a PvP zone -> add them as a friend (in a PvP zone, a tap is an attack)
  if (!inside && net.connected && !inPvpZone(Math.round(player.gx), Math.round(player.gy))) {
    const zf = cam.zoom; // precise body hit-test (was a loose 1.4-tile radius that fired when tapping NEAR a player, not on them)
    const op = (env.remotePlayers || []).find((o) => { if (!o.name) return false; const wp = gridToWorld(o.x, o.y), s = cam.worldToScreen(wp.x, wp.y); return sx >= s.x - 12 * zf && sx <= s.x + 12 * zf && sy >= s.y - 40 * zf && sy <= s.y + 5 * zf; });
    if (op) { net.sendFriend("add", op.name); flash(`Added ${op.name} as a friend ✓`); playSfx && playSfx("coin"); return; }
  }
  const tool = TOOLS[selectedTool].id;
  const hasMob = combatHere() && (env.mobs || []).some((m) => Math.hypot(m.x - t.x, m.y - t.y) < 1.4); // the synced server mobs
  const deepWildPvp = inside && activeInterior && activeInterior.isDeep && activeInterior.deepKind === "wild"; // the whole Deep Wilderness chain is PvP
  const surfacePvp = !inside && inPvpZone(Math.round(player.gx), Math.round(player.gy));
  const hasFoe = (surfacePvp || deepWildPvp) &&
    env.remotePlayers.some((o) => (deepWildPvp || inPvpZone(Math.round(o.x), Math.round(o.y))) && Math.hypot(o.x - t.x, o.y - t.y) < 1.4);
  // click a mob -> chase it and auto-attack until it's dead (RuneScape-style)
  if (hasMob) {
    const mb = (env.mobs || []).find((m) => Math.hypot(m.x - t.x, m.y - t.y) < 1.4);
    if (mb && mb.id != null) {
      combatTarget = mb.id; pendingGather = null; pendingFish = null;
      if (inRange(mb.x, mb.y) && losClearC(mb.x, mb.y)) { player.nav = null; attackMobs(mb); attackCd = 0.6; }
      else if (inRange(mb.x, mb.y)) { player.nav = { x: Math.round(mb.x), y: Math.round(mb.y) }; flash("Something's in the way"); } // blocked by cover -> move for a clear line
      else player.nav = { x: Math.round(mb.x), y: Math.round(mb.y) };
      return;
    }
  }
  // click another player in a PvP area -> lock on: chase + auto-attack until they're dead or flee (RuneScape-style)
  if (hasFoe) {
    const op = (env.remotePlayers || []).find((o) => o.name && o.id != null && (deepWildPvp || inPvpZone(Math.round(o.x), Math.round(o.y))) && Math.hypot(o.x - t.x, o.y - t.y) < 1.4);
    if (op) {
      combatFoe = op.id; combatTarget = null; pendingGather = null; pendingFish = null;
      if (inRange(op.x, op.y) && losClearC(op.x, op.y)) { player.nav = null; attackRemotePlayers(op); attackCd = 0.6; }
      else player.nav = { x: Math.round(op.x), y: Math.round(op.y) }; // chase them down
      return;
    }
  }
  // tap a tombstone -> walk over and loot it (anyone can loot now)
  if (!inside && env.tombstones && env.tombstones.length) {
    const tb = env.tombstones.find((tb) => Math.hypot(tb.x - t.x, tb.y - t.y) < 1.2);
    if (tb) {
      if (Math.hypot(tb.x - player.gx, tb.y - player.gy) <= 1.8) { player.nav = null; net.sendLootTomb(tb.id); playSfx("coin"); flash("Looted the tombstone 💰"); }
      else { player.nav = { x: Math.round(tb.x), y: Math.round(tb.y) }; pendingLoot = tb.id; pendingGather = null; pendingFish = null; }
      return;
    }
  }
  // tap a campfire (outdoor) or a stove (indoor) -> walk over and open the backpack in cook mode
  const tappedCook = (!inside && !hasMob && !hasFoe && world.props[world.idx(t.x, t.y)]?.type === "campfire") || (inside && activeWorld.props[activeWorld.idx(t.x, t.y)]?.type === "stove");
  if (tappedCook) {
    if (Math.hypot(t.x - player.gx, t.y - player.gy) <= 2.2) { player.nav = null; openFireCook(); }
    else { player.nav = { x: t.x, y: t.y }; pendingCook = { x: t.x, y: t.y }; pendingGather = null; pendingFish = null; }
    return;
  }
  // tap the church altar (outdoor or in the nave) -> walk over and recharge prayer (server re-verifies proximity)
  if (!hasMob && !hasFoe && activeWorld.props && activeWorld.props[activeWorld.idx(t.x, t.y)]?.type === "altar") {
    if (Math.hypot(t.x - player.gx, t.y - player.gy) <= 1.8) { player.nav = null; prayAtAltar(); }
    else { // the altar tile itself is solid — walk to the nearest free tile beside it, then pray on arrival
      let dst = null, bd = Infinity;
      for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
        const ax = t.x + dx, ay = t.y + dy;
        if (!activeWorld.inBounds(ax, ay) || activeWorld.isSolid(ax, ay)) continue;
        const d = Math.hypot(ax - player.gx, ay - player.gy);
        if (d < bd) { bd = d; dst = { x: ax, y: ay }; }
      }
      player.nav = dst || { x: t.x, y: t.y + 1 }; pendingPray = true; pendingGather = null; pendingFish = null;
    }
    return;
  }
  const toolLbl = (id) => (TOOLS.find((x) => x.id === id) || {}).lbl || id;
  // tap water -> cast, but ONLY with the fishing rod SELECTED in the hotbar
  if (!hasMob && !hasFoe && activeWorld.ground[activeWorld.idx(t.x, t.y)] === T.WATER) {
    if (tool !== "rod") { flash("Select your fishing rod to fish"); player.nav = { x: t.x, y: t.y }; return; }
    if (!player.tools.rod) { flash("You don't have a fishing rod yet — see Wren"); return; }
    if (inRange(t.x, t.y)) { player.nav = null; startFishing(t); }
    else { player.nav = { x: t.x, y: t.y }; pendingFish = { x: t.x, y: t.y }; }
    return;
  }
  // click a resource (tree/rock/ore/bush) -> mine/chop, but ONLY with the matching tool SELECTED
  const gk = (!hasMob && !hasFoe) ? gatherKindAt(t) : null;
  if (gk) {
    const need = gatherToolFor(gk);
    if (tool !== need) { flash(`Select your ${toolLbl(need)} first`); player.nav = { x: t.x, y: t.y }; return; }
    if (!player.tools[need]) { flash(`You don't have the ${toolLbl(need)} yet — a teacher can give it`); player.nav = { x: t.x, y: t.y }; return; }
    gathering = null;
    if (inRange(t.x, t.y)) { player.nav = null; pendingGather = null; startGather(t.x, t.y, gk); }
    else { player.nav = { x: t.x, y: t.y }; pendingGather = { x: t.x, y: t.y, kind: gk }; }
    return;
  }
  if (inRange(t.x, t.y) && (validForTool(tool, t) || hasMob || hasFoe || ripeCropAt(t))) {
    player.nav = null;
    useToolAt(t);
  } else {
    if (inRange(t.x, t.y) && !player.tools[tool] && toolWorksOnTile(tool, t)) flash(`You don't have the ${TOOLS[selectedTool].lbl} yet — a teacher can give it`);
    player.nav = { x: t.x, y: t.y }; // tap-to-walk
  }
}


// ---------------- actions ----------------
function tileAt(sx, sy) {
  const w = cam.screenToWorld(sx, sy);
  const a = w.x / 32, b = w.y / 16;
  return { x: Math.round((a + b) / 2), y: Math.round((b - a) / 2) };
}
function targetTile() { return tileAt(mouse.x, mouse.y); }

function inRange(tx, ty) {
  const dx = tx - player.gx, dy = ty - player.gy;
  return Math.hypot(dx, dy) <= 1.9;
}
function losClearC(tx, ty) { // client mirror of the server LOS: no solid tile between you and the target (so you don't swing through a rock)
  const ax = player.gx, ay = player.gy, dx = tx - ax, dy = ty - ay, steps = Math.ceil(Math.hypot(dx, dy) * 2);
  const sx = Math.round(ax), sy = Math.round(ay), ex = Math.round(tx), ey = Math.round(ty);
  for (let i = 1; i < steps; i++) {
    const t = i / steps, cx = Math.round(ax + dx * t), cy = Math.round(ay + dy * t);
    if ((cx !== sx || cy !== sy) && (cx !== ex || cy !== ey) && activeWorld.isSolid(cx, cy)) return false;
  }
  return true;
}
function ripeCropAt(t) {
  if (!activeWorld.inBounds(t.x, t.y)) return false;
  const c = activeWorld.crops.get(activeWorld.idx(t.x, t.y));
  return !!c && c.stage >= CROPS[c.crop].stages - 1;
}
function ripeCropNear() {
  const px = Math.round(player.gx), py = Math.round(player.gy);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (ripeCropAt({ x: px + dx, y: py + dy })) return true;
  return false;
}

function useTool() { useToolAt(env.target); }

function useToolAt(t) {
  if (fishing) return;                                  // casting in progress — ignore

  if (!t || !inRange(t.x, t.y) || !activeWorld.inBounds(t.x, t.y)) return;
  const tool = TOOLS[selectedTool].id;
  const i = activeWorld.idx(t.x, t.y);
  const prop = activeWorld.props[i];

  // face the tile being worked
  const dx = Math.round(t.x) - Math.round(player.gx), dy = Math.round(t.y) - Math.round(player.gy);
  if (Math.abs(dx) >= Math.abs(dy)) player.facing = dx > 0 ? 2 : (dx < 0 ? 1 : player.facing);
  else player.facing = dy > 0 ? 0 : 3;

  if (tool === "rod") { startFishing(t); return; }
  if (attackRemotePlayers(t)) return;                   // PvP strike (arena only)
  if (attackMobs(t)) return;                            // a mob on/near the tile takes the hit
  // a ripe crop harvests with ANY tool (just tap it)
  if (ripeCropAt(t)) {
    const crop = activeWorld.harvest(t.x, t.y);
    if (crop) { econAct("econ_harvest", { crop, x: t.x, y: t.y }); playSfx("harvest"); floatText(t.x, t.y, "+1 " + CROPS[crop].name, CROPS[crop].color); spawnParticles(t.x, t.y, CROPS[crop].color, 8, 22); if (questHook) questHook("harvest", { crop }); }
    return;
  }

  let acted = false;

  if (tool === "hoe") {
    swing("hoe");
    if (activeWorld.till(t.x, t.y)) { econAct("econ_till", { x: t.x, y: t.y }); flash("Tilled soil"); playSfx("plant"); spawnParticles(t.x, t.y, "#6b4a2c", 5, 16); acted = true; }
  } else if (tool === "can") {
    swing("hoe");
    if (activeWorld.water(t.x, t.y)) { econAct("econ_water", { x: t.x, y: t.y }); flash("Watered"); playSfx("water"); spawnPour(t.x, t.y); acted = true; if (questHook) questHook("water"); }
  } else if (tool === "seed") {
    const s = inv.selectedSeed;
    if (inv.seeds[s] <= 0) { flash(`No ${CROPS[s].name} seeds`); return; }
    const needLvl = CROPS[s].lvl || 1;
    if (lvl("farming") < needLvl) { flash(`${CROPS[s].name} needs Farming level ${needLvl} 🌱`); return; } // RS-style seed gate (server re-checks)
    if (activeWorld.plant(t.x, t.y, s)) { econAct("econ_plant", { crop: s, x: t.x, y: t.y }); flash(`Planted ${CROPS[s].name}`); playSfx("plant"); pruneSeedSlots(); updateHotbar(); acted = true; if (questHook) questHook("plant"); } // prune the slot instantly if that was the last seed (the econ snapshot confirms)
  } else if (tool === "axe") {
    if (prop && prop.type === "tree") {
      swing("axe"); if (net.sendGatherSwing) net.sendGatherSwing("axe"); shakeProp(t.x, t.y); acted = true;
      const r = activeWorld.hitProp(t.x, t.y);
      spawnParticles(t.x, t.y, "#7a5230", 6, 24);
      if (r === "wood") {
        // server verifies the tree + decides the yield/XP (floats arrive via net.onGathered)
        econAct("econ_gather", { kind: "wood", x: t.x, y: t.y }); spawnParticles(t.x, t.y, "#8a5e34", 10, 30);
        const st = activeWorld.props[activeWorld.idx(t.x, t.y)]; // a stump now — regrows later
        if (st && st.type === "stump") st.regrowAt = performance.now() / 1000 + TREE_REGROW;
        spawnPropFx("fall", t.x, t.y, st ? st.variant : 0, player.gx <= t.x ? 1 : -1); // topple away from you
        if (questHook) questHook("chop", {});
      }
    }
  } else if (tool === "pick") {
    if (prop && prop.type === "rock") {
      swing("pick"); if (net.sendGatherSwing) net.sendGatherSwing("pick"); shakeProp(t.x, t.y); acted = true;
      const r = activeWorld.hitProp(t.x, t.y);
      spawnParticles(t.x, t.y, "#b6bcbe", 6, 24);
      if (r === "stone") {
        // one server-verified gather; the server rolls coal/flint + sends the yield/XP back
        econAct("econ_gather", { kind: "stone", x: t.x, y: t.y });
        spawnParticles(t.x, t.y, "#9aa0a2", 10, 30); spawnPropFx("break", t.x, t.y, prop.variant); // rock shatters
        if (questHook) questHook("mine", {});
      }
    }
  } else if (tool === "hand") {
    const crop = activeWorld.harvest(t.x, t.y);
    if (crop) { econAct("econ_harvest", { crop, x: t.x, y: t.y }); playSfx("harvest"); floatText(t.x, t.y, "+1 " + CROPS[crop].name, CROPS[crop].color); spawnParticles(t.x, t.y, CROPS[crop].color, 8, 22); acted = true; }
    else if (prop && prop.type === "bush" && prop.berries) {
      swing("hand"); if (net.sendGatherSwing) net.sendGatherSwing("hand");
      if (activeWorld.hitProp(t.x, t.y) === "berry") { econAct("econ_gather", { kind: "berry", x: t.x, y: t.y }); spawnParticles(t.x, t.y, "#d23b32", 6, 20); acted = true; }
    }
  }
}

function nearBin() {
  return !inside && !!world.bin && Math.hypot(world.bin.x - player.gx, world.bin.y - player.gy) <= 1.8;
}
function nearTrader() {
  return !inside && !!world.trader && Math.hypot(world.trader.x - player.gx, world.trader.y - player.gy) <= 1.8;
}
function nearBed() {
  const bed = activeWorld.bed;
  return !!bed && Math.hypot(bed.x - player.gx, bed.y - player.gy) <= 1.8;
}
function nearBank() {
  return !inside && !!world.bank && Math.hypot(world.bank.x - player.gx, world.bank.y - player.gy) <= 1.8;
}
// the church ALTAR — an "altar" prop (interior of the church, or anywhere the server places one).
// Standing on/next to it + Use/E sends pray_altar; the SERVER re-verifies proximity and recharges.
function nearAltar() {
  const w = activeWorld;
  if (!w || !w.props) return false;
  const px = Math.round(player.gx), py = Math.round(player.gy);
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      const x = px + dx, y = py + dy;
      if (w.inBounds(x, y) && w.props[w.idx(x, y)]?.type === "altar" && Math.hypot(dx, dy) <= 1.8) return true;
    }
  return false;
}
function prayAtAltar() {
  net.sendPrayAltar(); // server-verified: recharges prayerPoints to prayerMax at the altar
  playSfx("levelup");
  flash("Your prayer points are restored.");
}

// ---- campfire & cooking ----
const FIRE_COST = { flint: 1, wood: 3 };
function makeFire() {
  if (inside) { if (nearFire()) { openFireCook(); } else { flash("Stand next to a stove to cook indoors"); } return; }
  const f = frontTile();
  if (!world.inBounds(f.x, f.y)) return;
  const i = world.idx(f.x, f.y);
  // toggle: if your campfire is in front, PICK IT UP (server refunds 1 wood)
  if (world.props[i] && world.props[i].type === "campfire") {
    world.props[i] = null;
    econAct("econ_unbuild", { type: "fire" });
    playSfx("plant"); flash("Picked up the campfire (+1 wood)"); saveGame(); return;
  }
  // otherwise place a new one
  if (inv.flint < FIRE_COST.flint || inv.wood < FIRE_COST.wood) { flash(`Need ${FIRE_COST.flint} flint + ${FIRE_COST.wood} wood (mine rocks for flint)`); return; }
  if (world.props[i] || world.isSolid(f.x, f.y) || world.onBuilding(f.x, f.y) || world.ground[i] === T.WATER || world.ground[i] === T.DOCK) { flash("Can't place a fire there"); return; }
  world.props[i] = { type: "campfire", placed: true };
  econAct("econ_build", { type: "fire" });
  playSfx("fire"); flash("Made a campfire — cook here, or face it + press again to pick it up"); spawnParticles(f.x, f.y, "#e8902a", 12, 22);
  saveGame();
}
const SHACK_COST = { wood: 50, stone: 20 };
function makeShack() {
  if (inside) { flash("Can't build indoors"); return; }
  const f = frontTile();
  if (!world.inBounds(f.x, f.y)) return;
  const i = world.idx(f.x, f.y);
  // toggle: face your shack + press H to pack it up (server refunds half)
  if (world.props[i] && world.props[i].type === "shack") {
    world.props[i] = null; player.shackAt = null;
    econAct("econ_unbuild", { type: "shack" });
    playSfx("plant"); flash("Packed up your shack (refunded half)"); saveGame(); return;
  }
  if (player.shackAt) { flash("You can only have one shack — go pack up the old one"); return; }
  if (inv.wood < SHACK_COST.wood || inv.stone < SHACK_COST.stone) { flash(`Need ${SHACK_COST.wood} wood + ${SHACK_COST.stone} stone`); return; }
  if (world.props[i] || world.isSolid(f.x, f.y) || world.ground[i] === T.WATER || world.ground[i] === T.DOCK) { flash("No room for a shack there"); return; }
  world.props[i] = { type: "shack" }; player.shackAt = { x: f.x, y: f.y };
  econAct("econ_build", { type: "shack" });
  playSfx("fire"); flash("Built a shack! Face it + press H to pack it up."); spawnParticles(f.x, f.y, "#8a5e34", 14, 26); saveGame();
}
function nearFire() { // a cooking spot: a STOVE indoors, or a CAMPFIRE outdoors
  const w = activeWorld, kind = inside ? "stove" : "campfire";
  const px = Math.round(player.gx), py = Math.round(player.gy);
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      const x = px + dx, y = py + dy;
      if (w.inBounds(x, y) && w.props[w.idx(x, y)]?.type === kind && Math.hypot(dx, dy) <= 2.2) return true;
    }
  return false;
}
// tap-a-campfire cook menu: the backpack opens in cook mode — raw fish/meat get a COOK badge
// and tapping them cooks (the normal equipInventory path, which already requires nearFire()).
function openFireCook() {
  const cookables = Object.keys(FISH).reduce((n, f) => n + (inv.fish[f] || 0), 0) + (inv.meat || 0);
  if (!cookables) { flash("Nothing raw to cook — catch fish or hunt for meat"); return; }
  invCookMode = true;
  toggleInventory(true);
  flash("Tap raw fish or meat to cook it 🍳");
}

// ---- house enter / exit ----
function placePlayer(x, y) {
  player.gx = player.tx = player.fromx = x;
  player.gy = player.ty = player.fromy = y;
  player.moving = false; player.nav = null; player.moveT = 0;
  gathering = null; pendingGather = null; pendingFish = null; pendingCook = null; pendingPray = null; pendingCross = null; fishing = null; combatTarget = null; combatFoe = null; pendingLoot = null; // a teleport cancels auto actions
  if (typeof camPanWorld !== "undefined" && camPanWorld) { camPanWorld.x = 0; camPanWorld.y = 0; } // recentre on teleport
  cam.follow(x, y);
}
function enterHouse(kind, label, face) {
  activeInterior = getInterior(kind, face);
  inside = true; activeWorld = activeInterior;
  const s = activeInterior.spawnInside; placePlayer(s.x, s.y); player.facing = face === "se" ? 1 : 3; // face inward from the doorway
  playSfx("door"); flash(label || "Entered");
}
function exitHouse() {
  inside = false; activeWorld = world;
  const r = returnPos || world.spawn; placePlayer(r.x, r.y); player.facing = 0;
  playSfx("door"); flash("Left the building");
}
function doorFront(d) { // the walkable tile in front of a door: face-correct first (se->east, else south), then any adjacent — so you never exit into a wall/NPC
  const face = d.face === "se" ? { x: d.x + 1, y: d.y } : { x: d.x, y: d.y + 1 };
  if (!world.isSolid(face.x, face.y)) return face;
  for (const c of [{ x: d.x + 1, y: d.y }, { x: d.x, y: d.y + 1 }, { x: d.x - 1, y: d.y }, { x: d.x, y: d.y - 1 }]) if (!world.isSolid(c.x, c.y)) return c;
  return face;
}
function checkDoor() {
  const px = Math.round(player.gx), py = Math.round(player.gy);
  if (!inside) {
    if (world.houseDoor && px === world.houseDoor.x && py === world.houseDoor.y) { returnPos = world.spawn; enterHouse("house", "Entered your house", "sw"); return; }
    if (world.doors) for (const d of world.doors) if (px === d.x && py === d.y) { returnPos = doorFront(d); enterHouse(d.model, "Entered the " + (BLD_LABEL[d.model] || "building"), d.face); return; }
    if (world.caveMouth && px === world.caveMouth.x && py === world.caveMouth.y) { enterCave(); return; } // step into the cave mouth
    if (world.volcanoRift && px === world.volcanoRift.x && py === world.volcanoRift.y) { enterVolcano(); return; } // step into the rift
    // walk ONTO the Wilderness top-edge strip / Dunes bottom-edge strip (the transition zone) -> enter the deep chain (no need to step off the map)
    const eb = mapBounds(clientMap);
    if (clientMap === "1_0" && py <= eb.y0 + 1 && inDeepGate(eb, px)) { caveReturn = { map: "1_0", x: px, y: eb.y0 + 2 }; enterDeep("wild", 1); return; }
    if (clientMap === "1_2" && py >= eb.y1 - 2 && inDeepGate(eb, px)) { caveReturn = { map: "1_2", x: px, y: eb.y1 - 3 }; enterDeep("desert", 1); return; }
    // HORIZONTAL arms: walk ONTO the Snow left-edge strip / Grass right-edge strip (central-height gate) -> enter their deep chains
    if (clientMap === "0_1" && px <= eb.x0 + 1 && inDeepGateY(eb, py)) { caveReturn = { map: "0_1", x: eb.x0 + 2, y: py }; enterDeep("snow", 1); return; }
    if (clientMap === "2_1" && px >= eb.x1 - 2 && inDeepGateY(eb, py)) { caveReturn = { map: "2_1", x: eb.x1 - 3, y: py }; enterDeep("grass", 1); return; }
  } else if (activeInterior) {
    if (activeInterior.isDeep) {
      const onDeep = activeInterior.deeper && (activeInterior.axis === "h" ? px === activeInterior.deeper.x : py === activeInterior.deeper.y);
      const onBack = activeInterior.axis === "h" ? px === activeInterior.exit.x : py === activeInterior.exit.y;
      if (onDeep) { enterDeep(activeInterior.deepKind, activeInterior.deepLevel + 1); return; } // walk to the deep edge (anywhere along it) -> descend
      if (onBack) { deepBack(); return; } // walk to the shallow edge -> back up
      return;
    }
    if (px === activeInterior.exit.x && py === activeInterior.exit.y) { if (activeInterior.isCave) exitCave(); else exitHouse(); }
  }
}
// the mine is a SEPARATE world that loads on entry (its own server room, so ore is verified).
function enterCave() {
  caveReturn = { map: clientMap || mapIdAt(player.gx, player.gy), x: world.caveMouthOut.x, y: world.caveMouthOut.y };
  caveWorld = makeCaveWorld(); // fresh ore every visit (server still rate-limits via depletion)
  activeInterior = caveWorld; inside = true; activeWorld = caveWorld;
  const s = caveWorld.spawnInside; placePlayer(s.x, s.y); player.facing = 3;
  if (net.connected) net.switchMap("cave", s.x, s.y);
  playSfx("door"); env.secFlash = 0.6; flash("You descend into the mine");
}
function exitCave() {
  inside = false; activeInterior = null; activeWorld = world;
  const r = caveReturn || { map: "1_1", x: world.caveMouth.x, y: world.caveMouth.y + 1 };
  clientMap = r.map; placePlayer(r.x, r.y); player.facing = 0;
  if (net.connected) net.switchMap(r.map, r.x, r.y);
  playSfx("door"); env.secFlash = 0.6; flash("You climb back to the surface");
}
// the Volcano is a SEPARATE world north of the Wilderness (reuses the cave's exit plumbing)
function enterVolcano() {
  caveReturn = { map: clientMap || mapIdAt(player.gx, player.gy), x: world.volcanoRiftOut.x, y: world.volcanoRiftOut.y };
  volcanoWorld = makeVolcanoWorld();
  activeInterior = volcanoWorld; inside = true; activeWorld = volcanoWorld;
  const s = volcanoWorld.spawnInside; placePlayer(s.x, s.y); player.facing = 3;
  if (net.connected) net.switchMap("volcano", s.x, s.y);
  playSfx("door"); env.secFlash = 0.6; flash("You step through the rift into the Volcano");
}
// the Deep Wilderness: a CHAIN of separate worlds north of the Wilderness (reuses the cave interior plumbing)
function deepReachable(ai) { // can the player walk from the spawn to the deeper edge row? (lava-pathing sanity)
  if (!ai || !ai.deeper) return true;
  const seen = new Set(), q = [[ai.spawnInside.x, ai.spawnInside.y]];
  while (q.length) {
    const [x, y] = q.pop(), k = x + "," + y;
    if (seen.has(k) || x < 0 || y < 0 || x >= ai.w || y >= ai.h || ai.isSolid(x, y)) continue;
    seen.add(k);
    if (ai.axis === "h" ? x === ai.deeper.x : y === ai.deeper.y) return true;
    q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return false;
}
function enterDeep(kind, level, arriveDeeper) {
  // Combat-level gate: the deep Wilderness chain demands escalating Combat level (II=10/III=15/IV=20).
  // Retreating UP (arriveDeeper) is never gated. The server re-checks on join (defense-in-depth).
  if (kind === "wild" && !arriveDeeper) {
    const need = WILD_GATE[level] || 0;
    if (combatLevel() < need) { playSfx("error"); flash(`You need Combat level ${need} to enter ${MAP_NAMES["wild" + level] || "the deep Wilderness"}`); return; }
  }
  const dw = makeDeepMap(kind, level);
  activeInterior = dw; inside = true; activeWorld = dw;
  const s = (arriveDeeper && dw.arriveDeep) ? dw.arriveDeep : dw.spawnInside; // climbing back UP -> arrive 1 tile inside the deep edge (no instant re-descend)
  placePlayer(s.x, s.y);
  player.facing = dw.axis === "h" ? ((dw.deeper ? dw.deeper.x > s.x : (dw.exit && dw.exit.x < s.x)) ? 2 : 1) : ((dw.deeper ? dw.deeper.y > s.y : (dw.exit && dw.exit.y < s.y)) ? 0 : 3); // face toward the deeper edge (or away from the back edge at the bottom level) — geometric, holds for every chain + axis
  if (net.connected) net.switchMap(kind + level, s.x, s.y, { combat: combatLevel() }); // client pre-gate only; the server re-checks AUTHORITATIVELY from the account's own skills (this claim is ignored)
  playSfx("door"); env.secFlash = 0.6; flash((MAP_NAMES[kind + level] || "Deeper") + " — watch yourself");
}
function deepSurfaceReturn(kind) { // fallback surface drop for each chain: just inside the gate edge of its arm
  if (kind === "desert") return { map: "1_2", x: (world.deepDuneEdge ? world.deepDuneEdge.x : 40), y: 78 };
  if (kind === "snow") { const b = mapBounds("0_1"); return { map: "0_1", x: b.x0 + 1, y: (b.y0 + b.y1) >> 1 }; }
  if (kind === "grass") { const b = mapBounds("2_1"); return { map: "2_1", x: b.x1 - 2, y: (b.y0 + b.y1) >> 1 }; }
  return { map: "1_0", x: (world.deepWildEdge ? world.deepWildEdge.x : 30), y: 1 };
}
function deepBack() {
  const kind = activeInterior.deepKind, lvl = activeInterior.deepLevel;
  if (lvl > 1) { enterDeep(kind, lvl - 1, true); }    // up one level, arriving at its descent point
  else {                                               // back out to the surface
    inside = false; activeInterior = null; activeWorld = world;
    const r = caveReturn || deepSurfaceReturn(kind); // caveReturn is set on every entry; the fallback covers debug drops straight into a chain
    clientMap = r.map; placePlayer(r.x, r.y); player.facing = 0;
    if (net.connected) net.switchMap(r.map, r.x, r.y);
    playSfx("door"); env.secFlash = 0.6; flash("You climb back to the surface");
  }
}
function nearCaveExit() { return inside && activeInterior && activeInterior.isCave && Math.hypot(activeInterior.exit.x - player.gx, activeInterior.exit.y - player.gy) <= 1.6; }

// Tile directly in front of the player, based on facing.
function frontTile() {
  const px = Math.round(player.gx), py = Math.round(player.gy);
  if (player.facing === 0) return { x: px, y: py + 1 };
  if (player.facing === 1) return { x: px - 1, y: py };
  if (player.facing === 2) return { x: px + 1, y: py };
  return { x: px, y: py - 1 };
}

function interact() {
  // loot a nearby tombstone (your death-drop)
  if (!inside && env.tombstones) {
    const tomb = env.tombstones.find((tb) => Math.hypot(tb.x - player.gx, tb.y - player.gy) <= 1.8);
    if (tomb) { net.sendLootTomb(tomb.id); playSfx("coin"); flash("Looted the tombstone 💰"); return; }
  }
  if (nearCaveExit()) { exitCave(); return; }
  if (nearNpc()) { talkToNpc(); return; }
  if (nearSpinner()) { doSpin(); return; }
  if (nearBin()) { openShop(); return; }
  if (nearTrader()) { openTrader(); return; }
  if (nearBank()) { openBank(); return; }
  if (nearAltar()) { prayAtAltar(); return; }
  if (nearBed()) { trySleep(); return; }
  if (inside && nearFire()) { openFireCook(); return; } // stand by the stove + Use/E to cook (outdoor campfires cook via the fire tile / C key)
  // act with the current tool on the tile in front of the player
  const f = frontTile();
  const heldTool = TOOLS[selectedTool].id;
  const gf = gatherKindAt(f); // a resource in front -> mine it, but only with the matching tool SELECTED
  if (gf && heldTool === gatherToolFor(gf) && player.tools[heldTool]) { startGather(f.x, f.y, gf); return; }
  if (activeWorld.inBounds(f.x, f.y) && validForTool(heldTool, f)) {
    useToolAt(f);
    return;
  }
  if (activeWorld.inBounds(f.x, f.y) && !player.tools[heldTool] && toolWorksOnTile(heldTool, f)) {
    flash(`You don't have the ${TOOLS[selectedTool].lbl} yet — a teacher can give it`); return;
  }
  // fallback: harvest under the cursor / last tap
  const t = env.target;
  if (t && inRange(t.x, t.y)) {
    const crop = activeWorld.harvest(t.x, t.y);
    if (crop) { econAct("econ_harvest", { crop, x: t.x, y: t.y }); floatText(t.x, t.y, "+1 " + CROPS[crop].name, CROPS[crop].color); }
  }
}

function sellAll() {
  playSfx("coin");
  net.sendEcon("econ_sellall"); flash("Sold produce"); // server tallies + pays (the econ snapshot updates the mirror)
}

function buySeed() {
  if (!nearBin()) return;
  const s = inv.selectedSeed;
  const cost = CROPS[s].seed;
  if (inv.money < cost) { flash("Not enough coins"); return; } // precheck vs mirrored balance
  econAct("econ_buyseed", { crop: s });
  playSfx("buy");
  flash(`Bought ${CROPS[s].name} seed (🪙${cost})`);
  updateHud(); updateHotbar();
}

function trySleep() {
  if (!nearBed()) { flash("Find your bed to sleep"); return; }
  // advance to 06:00 next day
  env.day++;
  env.timeMin = 6 * 60;
  world.newDay();
  if (env.day !== quests.dailyDay) { rollDailies(env.day); updateTracker(); toast("📜 New daily quests — press J to view."); }
  player.health = player.maxHealth; // a good night's rest
  player.energy = player.maxEnergy;
  fishing = null;
  flash("You slept — a new morning.");
  updateHud(); updateHealth(); updateEnergy();
  saveGame();
}

// ---------------- minimap (top-right overview) ----------------
let mmCanvas = document.getElementById("minimap");
if (!mmCanvas) { mmCanvas = document.createElement("canvas"); mmCanvas.id = "minimap"; mmCanvas.width = 144; mmCanvas.height = 144; (document.getElementById("game-wrap") || document.body).appendChild(mmCanvas); }
const mmx = mmCanvas.getContext("2d");
let mmCache = null, mmCacheKey = "";
const MM_COL = { 0: "#2f6b9e", 1: "#d8c98a", 2: "#5a8a3c", 3: "#8a6a44", 4: "#7a5630", 5: "#9a9a92", 6: "#7a5a3a", 7: "#6a4a2a", 8: "#dde6ee", 9: "#34502a", 10: "#d2603a", 11: "#3a322e", 12: "#39353f" };
function buildMmCache() { // the terrain is static per map -> render it once to an offscreen canvas
  const w = activeWorld.w, h = activeWorld.h, off = document.createElement("canvas"); off.width = w; off.height = h;
  const c = off.getContext("2d");
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = activeWorld.idx(x, y);
    c.fillStyle = MM_COL[activeWorld.ground[i]] || "#333"; c.fillRect(x, y, 1, 1);
    const p = activeWorld.props[i];
    if (p) { c.fillStyle = p.type === "tree" ? "#2d5a24" : p.type === "rock" ? (p.ore === "gold" ? "#d4af37" : p.ore === "iron" ? "#b07a45" : p.ore === "coal" ? "#202024" : "#8c8c8c") : p.type === "bush" ? "#4a7a3a" : "#6a6a6a"; c.fillRect(x, y, 1, 1); }
  }
  mmCache = off;
}
const MM_TILES = 28; // how many world tiles span the minimap — a LOCAL view of the player's surroundings, not the whole map
function drawMinimap() {
  if (!mmx || !started || mmCanvas.classList.contains("hidden")) return;
  const key = clientMap + "|" + (inside ? "in" + (activeInterior && activeInterior.isDeep ? ":" + activeInterior.deepKind + activeInterior.deepLevel : "") : "out") + "|" + activeWorld.w + "x" + activeWorld.h; // deep levels share clientMap + size, so the cache keys on kind+level too
  if (key !== mmCacheKey || !mmCache) { buildMmCache(); mmCacheKey = key; }
  const W = mmCanvas.width, H = mmCanvas.height, scale = W / MM_TILES;
  // window of MM_TILES tiles centred on the player; scrolls with them (RuneScape-style local minimap)
  const viewX0 = player.gx - MM_TILES / 2, viewY0 = player.gy - MM_TILES / 2;
  const toMx = (wx) => (wx - viewX0) * scale, toMy = (wy) => (wy - viewY0) * scale;
  mmx.clearRect(0, 0, W, H); mmx.imageSmoothingEnabled = false;
  mmx.fillStyle = "#0d0f0a"; mmx.fillRect(0, 0, W, H); // out-of-map area behind the terrain window
  mmx.drawImage(mmCache, viewX0, viewY0, MM_TILES, MM_TILES, 0, 0, W, H); // crop the cached terrain to the local window (off-map source stays the dark backing)
  const inView = (x, y) => x >= viewX0 - 1 && x <= viewX0 + MM_TILES + 1 && y >= viewY0 - 1 && y <= viewY0 + MM_TILES + 1;
  try { if (net && net.others) for (const o of net.others()) if (inView(o.x, o.y)) { mmx.fillStyle = "#fff"; mmx.fillRect(toMx(o.x) - 1.5, toMy(o.y) - 1.5, 3, 3); } } catch (e) { /* state not synced yet */ }
  for (const n of (activeWorld.npcs || [])) if (inView(n.x, n.y)) { mmx.fillStyle = "#ffd24a"; mmx.fillRect(toMx(n.x) - 1.5, toMy(n.y) - 1.5, 3, 3); }
  mmx.fillStyle = "#3ad0ff"; mmx.strokeStyle = "#06121a"; mmx.lineWidth = 1.5;
  mmx.beginPath(); mmx.arc(W / 2, H / 2, 3.2, 0, 7); mmx.fill(); mmx.stroke(); // player is always centred
}

// onboarding: resolve the current tutorial step's target cell (teacher NPC, or nearest resource) for the arrow
let _qaT = null, _qaAt = 0;
function questTargetPos() {
  if (inside || !started) return null;
  const step = TUTORIAL[quests.tutorialStep];
  if (!step || !step.target) return null;
  const now = performance.now();
  if (_qaT && now - _qaAt < 400) return _qaT; // cache ~0.4s (the prop scan is the only cost)
  _qaAt = now; const tg = step.target;
  if (tg.npc) { const n = (world.npcs || []).find((x) => x.name === tg.npc); _qaT = n ? { x: n.x, y: n.y } : null; return _qaT; }
  let best = null, bd = 1e9; const cx = Math.round(player.gx), cy = Math.round(player.gy), R = 30;
  for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
    if (!activeWorld.inBounds(x, y)) continue;
    let m = false;
    if (tg.prop) { const p = activeWorld.props[activeWorld.idx(x, y)]; m = !!(p && p.type === tg.prop); }
    else if (tg.tile === "dock") m = activeWorld.ground[activeWorld.idx(x, y)] === T.DOCK;
    if (m) { const d = (x - cx) * (x - cx) + (y - cy) * (y - cy); if (d < bd) { bd = d; best = { x, y }; } }
  }
  _qaT = best; return best;
}

// ---------------- update ----------------
let last = performance.now();
let buffStrengthUntil = 0, buffRegenUntil = 0, buffSpeedUntil = 0, buffAntifireUntil = 0, healthDrinkCd = 0; // potion buffs — the SERVER enforces the real effect; these drive the on-screen indicator + (speed) the local move multiplier; healthDrinkCd mirrors the server's ~1s health-potion drink gate
// combined local move-speed multiplier: mounts +70%, Speed Potion +40% while active (server tracks speedUntil too)
function moveSpeedMult() { return (player.mount ? 1.7 : 1) * (buffSpeedUntil > Date.now() ? 1.4 : 1); }
let _buffEl = null;
function updateBuffBadge() {
  if (!_buffEl) { _buffEl = document.createElement("div"); _buffEl.id = "buffs"; _buffEl.style.cssText = "position:fixed;top:62px;left:10px;z-index:9;display:flex;gap:6px;font-size:13px;font-weight:700;text-shadow:0 1px 2px #000;pointer-events:none"; document.body.appendChild(_buffEl); }
  const t = Date.now(), s = Math.ceil((buffStrengthUntil - t) / 1000), r = Math.ceil((buffRegenUntil - t) / 1000), sp = Math.ceil((buffSpeedUntil - t) / 1000), af = Math.ceil((buffAntifireUntil - t) / 1000);
  let h = "";
  if (s > 0) h += `<span style="background:rgba(40,30,20,.75);border:1px solid #d8a060;border-radius:5px;padding:2px 6px">💪 ${s}s</span>`;
  if (r > 0) h += `<span style="background:rgba(40,30,20,.75);border:1px solid #d86060;border-radius:5px;padding:2px 6px">❤️ ${r}s</span>`;
  if (sp > 0) h += `<span style="background:rgba(40,30,20,.75);border:1px solid #60a0d8;border-radius:5px;padding:2px 6px">💨 ${sp}s</span>`;
  if (af > 0) h += `<span style="background:rgba(40,30,20,.75);border:1px solid #e07030;border-radius:5px;padding:2px 6px">🔥 ${af}s</span>`;
  if (_buffEl.innerHTML !== h) _buffEl.innerHTML = h;
}
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (started && !connLost) { update(dt); } // freeze the world while reconnecting (online-only)
  else if (!started) { // title-screen attract mode: the live valley drifts slowly behind the vignette
    const t = now / 1000;
    cam.follow(player.gx + Math.sin(t * 0.055) * 7, player.gy + Math.cos(t * 0.042) * 5.5);
  }
  if (proxAnchor && started && Math.hypot(player.gx - proxAnchor.x, player.gy - proxAnchor.y) > 3.5) closeProxPanels(); // walked away from the shopkeeper/bin -> close the panel
  env.chatBubbles = chatBubbles; env.tNow = now; env.selfName = username; env.questArrow = questTargetPos();
  // map-switch loading veil: hold a "Loading…" overlay until the NEW map's state (your own entity + mobs/players)
  // has synced, so you never watch an empty map populate. Online only; capped so a stalled sync can't trap you.
  const netSwitching = net.switching && net.switching();
  const curMap = net.mapId && net.mapId(); // net room id — changes for deep maps too (clientMap doesn't)
  if ((net.connected || netSwitching) && started && curMap) {
    // mark a map "ready" only once the switch fully completed AND its state synced (selfHealth reads the OLD room
    // mid-switch, so gating on !netSwitching keeps the veil up until the new map actually loads)
    if (!netSwitching && net.connected && net.selfHealth() !== null && (!/^(\d_\d|surface)$/.test(curMap) || worldEditMap === curMap)) { mapReadyMap = curMap; mapLoadDeadline = 0; } // surface maps (incl. the unified "surface" room) also wait for persisted edits — without this the bare generated map flashed at login before the 800 edits popped in
    else if (curMap !== mapReadyMap && !mapLoadDeadline) mapLoadDeadline = now + 3000;
    env.mapLoading = _forceVeil || (curMap !== mapReadyMap && (!mapLoadDeadline || now < mapLoadDeadline));
  } else env.mapLoading = _forceVeil;
  // mood backdrop: the Wilderness gets a darker, stormier sky; the deep-wild chain goes darker
  // AND redder each level down (II dusk-purple -> III ember -> IV hellish near-black red)
  env.bgOverride = null;
  if (inside && activeInterior && activeInterior.isDeep && activeInterior.deepKind === "wild") env.bgOverride = ["#463038", "#38181c", "#260a0c"][(activeInterior.deepLevel | 0) - 1] || "#260a0c";
  else if (!inside && clientMap === "1_0") env.bgOverride = "#66788e";
  // admin editor: a target-tile indicator under the cursor/finger (footprint-sized for buildings), green=place/paint, red=remove
  if (editMode && mapAdmin) { const tt = targetTile(); env.editCursor = { x: tt.x, y: tt.y, foot: (!inside && editBrush.kind === "building") ? (BLD_FOOT[editBrush.model] || 3) : 1, mode: editBrush.kind }; } else env.editCursor = null; // indoors too (furniture editing)
  updateBuffBadge();
  renderer.draw(activeWorld, cam, player, env);
  drawMinimap();
  requestAnimationFrame(loop);
}

// find a non-solid tile near (tx,ty) to land on after a teleport
function freeNear(tx, ty) {
  if (!world.isSolid(tx, ty)) return [tx, ty];
  for (let r = 1; r <= 8; r++) for (const [ox, oy] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, -r]]) {
    const x = tx + ox, y = ty + oy;
    if (world.inBounds(x, y) && !world.isSolid(x, y)) return [x, y];
  }
  return [tx, ty];
}
function teleportTo(tx, ty) {
  [tx, ty] = freeNear(Math.max(1, Math.min(78, tx)), Math.max(1, Math.min(78, ty)));
  player.gx = player.tx = player.fromx = tx;
  player.gy = player.ty = player.fromy = ty;
  player.moveT = 0; player.moving = false; player.nav = null;
  clientMap = mapIdAt(tx, ty);
  if (net.connected) net.switchMap(clientMap, tx, ty);
  env.secFlash = 0.6; // load transition
}
// crossing a connecting edge teleports into the next piece; a world edge is a wall.
// returns "tp" (teleported), "block" (wall), or null (not at an edge).
function graphCross(mapId, side, along) {
  if (!Array.isArray(mapConnections) || !mapConnections.length) return undefined; // not loaded -> use built-in edges
  for (const cn of mapConnections) {
    let other = null;
    if (cn.a === mapId && cn.aSide === side) other = cn.b;
    else if (cn.b === mapId && cn.bSide === side) other = cn.a;
    if (other) { const st = cn.start | 0, ln = (cn.length | 0) || 36; return (along >= st && along < st + ln) ? other : null; } // width: only through the opening
  }
  return null; // graph loaded but this side has no connection -> wall
}
function edgeSegment(mapId, side) { // {start,length} of the opening on this side; undefined = graph absent, null = no connection
  if (!Array.isArray(mapConnections) || !mapConnections.length) return undefined;
  for (const cn of mapConnections) {
    if (cn.a === mapId && cn.aSide === side) return { start: cn.start | 0, length: (cn.length | 0) || 36 };
    if (cn.b === mapId && cn.bSide === side) return { start: cn.start | 0, length: (cn.length | 0) || 36 };
  }
  return null;
}
function edgeAllowed(side, along, c, r, dc, dr) { // graph decides; falls back to isCrossCell when the graph is absent
  const g = graphCross(clientMap, side, along);
  return g === undefined ? isCrossCell(c + dc, r + dr) : (g !== null);
}
function edgeCross(ntx, nty) {
  const [c, r] = clientMap.split("_").map(Number);
  const b = mapBounds(clientMap); // teleport ONLY if the neighbour cell is part of the cross
  // deep-map crossings: off the Wilderness TOP edge (via the lava path) -> Deep Wild; off the Dunes BOTTOM -> Deep Dunes
  const gx = Math.round(player.gx), gy = Math.round(player.gy);
  if (clientMap === "1_0" && nty < b.y0 && inDeepGate(b, gx)) { caveReturn = { map: "1_0", x: gx, y: b.y0 + 1 }; enterDeep("wild", 1); return "tp"; }   // step off the wilderness top-edge GATE (centre 4) -> Deep Wild
  if (clientMap === "1_2" && nty >= b.y1 && inDeepGate(b, gx)) { caveReturn = { map: "1_2", x: gx, y: b.y1 - 2 }; enterDeep("desert", 1); return "tp"; } // step off the dunes bottom-edge GATE (centre 4) -> Deep Dunes
  if (clientMap === "0_1" && ntx < b.x0 && inDeepGateY(b, gy)) { caveReturn = { map: "0_1", x: b.x0 + 1, y: gy }; enterDeep("snow", 1); return "tp"; }   // step off the snow LEFT-edge GATE (centre 4 of the height) -> Frost Hollow
  if (clientMap === "2_1" && ntx >= b.x1 && inDeepGateY(b, gy)) { caveReturn = { map: "2_1", x: b.x1 - 2, y: gy }; enterDeep("grass", 1); return "tp"; } // step off the grass RIGHT-edge GATE (centre 4 of the height) -> Deep Woods
  if (ntx >= b.x1) { if (!edgeAllowed("E", gy - b.y0, c, r, 1, 0)) return "block"; teleportTo(b.x1, Math.round(player.gy)); return "tp"; }
  if (ntx < b.x0)  { if (!edgeAllowed("W", gy - b.y0, c, r, -1, 0)) return "block"; teleportTo(b.x0 - 1, Math.round(player.gy)); return "tp"; }
  if (nty >= b.y1) { if (!edgeAllowed("S", gx - b.x0, c, r, 0, 1)) return "block"; teleportTo(Math.round(player.gx), b.y1); return "tp"; }
  if (nty < b.y0)  { if (!edgeAllowed("N", gx - b.x0, c, r, 0, -1)) return "block"; teleportTo(Math.round(player.gx), b.y0 - 1); return "tp"; }
  return null;
}

function stepTile(dx, dy) {
  // face the chosen direction even if blocked
  if (dx > 0) player.facing = 2; else if (dx < 0) player.facing = 1;
  else if (dy > 0) player.facing = 0; else if (dy < 0) player.facing = 3;
  const ntx = Math.round(player.gx) + dx;
  const nty = Math.round(player.gy) + dy;
  if (activeWorld === world && clientMap) { // map-piece edge: teleport across or wall off
    const edge = edgeCross(ntx, nty);
    if (edge === "tp") return true;
    if (edge === "block") return false;
  }
  if (activeWorld.isSolid(ntx, nty)) return false;
  player.fromx = player.gx; player.fromy = player.gy;
  player.tx = ntx; player.ty = nty;
  player.moveT = 0; player.moving = true;
  player.stepDist = Math.hypot(dx, dy) || 1; // diagonal takes longer (constant speed)
  return true;
}

// BFS pathfinder for tap-to-walk: route around solids (lava / buildings / rocks), bounded to the current
// map cell so a path can't shortcut across an edge. Returns step waypoints (excluding the start), or null
// if unreachable. 8-directional to match stepTile (which only checks the destination tile).
function findPath(sx, sy, tx, ty) {
  if (sx === tx && sy === ty) return [];
  if (activeWorld.isSolid(tx, ty)) return null;
  let bx0 = 0, by0 = 0, bx1 = activeWorld.w, by1 = activeWorld.h;
  if (activeWorld === world && clientMap) { const b = mapBounds(clientMap); bx0 = b.x0; by0 = b.y0; bx1 = b.x1; by1 = b.y1; }
  const W = activeWorld.w, key = (x, y) => y * W + x;
  const prev = new Map(); prev.set(key(sx, sy), -1);
  const q = [[sx, sy]]; let head = 0, found = false;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  while (head < q.length && head < 6000) {
    const [cx, cy] = q[head++];
    if (cx === tx && cy === ty) { found = true; break; }
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < bx0 || ny < by0 || nx >= bx1 || ny >= by1) continue;
      const k = key(nx, ny);
      if (prev.has(k) || activeWorld.isSolid(nx, ny)) continue;
      prev.set(k, key(cx, cy)); q.push([nx, ny]);
    }
  }
  if (!found) return null;
  const path = []; let k = key(tx, ty); const startK = key(sx, sy);
  while (k !== -1 && k !== startK) { path.push({ x: k % W, y: (k / W) | 0 }); k = prev.get(k); }
  return path.reverse();
}

function update(dt) {
  // grid-locked movement. Keyboard steps one tile per axis; a tap sets a nav
  // goal that the player greedily walks toward, one grid cell at a time.
  if (!player.moving && !env.mapLoading) { // freeze movement while the map-load veil is up
    let dx = 0, dy = 0;
    // keyboard mapping rotated 90° counter-clockwise: W=up-left, A=down-left, S=down-right, D=up-right
    if (keys.has("w")) dx -= 1; if (keys.has("s")) dx += 1;
    if (keys.has("a")) dy += 1; if (keys.has("d")) dy -= 1;

    if (dx !== 0 || dy !== 0) {
      player.nav = null; gathering = null; pendingGather = null; pendingFish = null; pendingCook = null; pendingPray = null; pendingCross = null; combatTarget = null; combatFoe = null; pendingLoot = null; // manual input cancels tap-nav/auto actions
      // try the (possibly diagonal) step; if a diagonal is blocked, slide along an axis
      if (!stepTile(dx, dy) && dx && dy) {
        if (!stepTile(dx, 0)) stepTile(0, dy);
      }
    } else if (player.nav) {
      const px = Math.round(player.gx), py = Math.round(player.gy);
      // (re)compute a route when the destination (or map) changes, then follow it step by step — this auto-routes
      // around lava/buildings/rocks. Keyed by clientMap so a teleport invalidates a stale path. Falls back to a
      // straight steer when there's no path (short combat/gather navs to adjacent tiles).
      const navKey = clientMap + ":" + player.nav.x + "," + player.nav.y;
      if (player._navKey !== navKey) { player._navKey = navKey; player.navPath = findPath(px, py, player.nav.x, player.nav.y); }
      while (player.navPath && player.navPath.length && player.navPath[0].x === px && player.navPath[0].y === py) player.navPath.shift();
      const tgt = (player.navPath && player.navPath.length) ? player.navPath[0] : player.nav;
      const gdx = tgt.x - px, gdy = tgt.y - py;
      if (gdx === 0 && gdy === 0) {
        player.nav = null; player.navPath = null; player._navKey = null; // arrived
      } else {
        const sdx = Math.sign(gdx), sdy = Math.sign(gdy);
        // diagonal first (if both axes remain), then the longer axis, then the other
        const order = [];
        if (sdx && sdy) order.push([sdx, sdy]);
        if (Math.abs(gdx) >= Math.abs(gdy)) order.push([sdx, 0], [0, sdy]);
        else order.push([0, sdy], [sdx, 0]);
        let moved = false;
        for (const [mx, my] of order) {
          if ((mx || my) && stepTile(mx, my)) { moved = true; break; }
        }
        if (!moved) { player.nav = null; player.navPath = null; player._navKey = null; } // blocked / stuck
      }
    }
    if (player.pendingTalk && !player.nav) { // reached (or gave up reaching) a clicked NPC
      if (Math.hypot(player.pendingTalk.x - player.gx, player.pendingTalk.y - player.gy) <= 1.8) talkToNpc();
      player.pendingTalk = null;
    }
    if (pendingGather && !player.nav) { // reached a clicked resource -> start mining it
      if (inRange(pendingGather.x, pendingGather.y) && gatherKindAt(pendingGather)) startGather(pendingGather.x, pendingGather.y, pendingGather.kind);
      pendingGather = null;
    }
    if (pendingFish && !player.nav) { // reached the shore -> cast
      if (inRange(pendingFish.x, pendingFish.y)) startFishing(pendingFish);
      pendingFish = null;
    }
    if (pendingCook && !player.nav) { // reached a clicked campfire -> open the cook menu
      if (nearFire()) openFireCook();
      pendingCook = null;
    }
    if (pendingPray && !player.nav) { // reached a clicked altar -> recharge prayer
      if (nearAltar()) prayAtAltar();
      pendingPray = null;
    }
    if (pendingLoot != null && !player.nav) { // reached a clicked tombstone -> loot it (tap-to-loot)
      const tb = (env.tombstones || []).find((x) => x.id === pendingLoot);
      if (tb && Math.hypot(tb.x - player.gx, tb.y - player.gy) <= 1.8) { net.sendLootTomb(tb.id); playSfx("coin"); flash("Looted the tombstone 💰"); }
      pendingLoot = null;
    }
    if (pendingCross && !player.nav) { const pc = pendingCross; pendingCross = null; stepTile(pc[0], pc[1]); } // reached the edge tile -> step across to the next piece
  }
  tickGather(dt); // advance the auto-mine timer (also works while standing still)
  if (world.crops.size) { const cn = Date.now(); for (const c of world.crops.values()) if (c.ripeAt && c.plantAt) { const st = CROPS[c.crop].stages; c.stage = Math.max(0, Math.min(st - 1, Math.floor((cn - c.plantAt) / (c.ripeAt - c.plantAt) * (st - 1)))); } } // crops ripen on the server's real-time clock; *(st-1) so the FINAL/ripe stage lands exactly at ripeAt (looks-ripe == server-harvestable, no early "ready" look)
  if (attackCd > 0) attackCd -= dt;
  if (combatTarget != null && !inside) { // chase + auto-attack the targeted mob
    const mb = (env.mobs || []).find((m) => m.id === combatTarget);
    if (!mb) { combatTarget = null; }
    else if (inRange(mb.x, mb.y) && losClearC(mb.x, mb.y)) { player.nav = null; if (attackCd <= 0) { attackMobs(mb); attackCd = 0.6; } }
    else { player.nav = { x: Math.round(mb.x), y: Math.round(mb.y) }; } // walk toward it
  }
  if (combatFoe != null) { // chase + auto-attack the targeted player (PvP); attackRemotePlayers re-checks the zone each swing
    const op = (env.remotePlayers || []).find((o) => o.id === combatFoe);
    if (!op) { combatFoe = null; } // they left this map / logged off
    else if (inRange(op.x, op.y) && losClearC(op.x, op.y)) { player.nav = null; if (attackCd <= 0) { attackRemotePlayers(op); attackCd = 0.6; } }
    else { player.nav = { x: Math.round(op.x), y: Math.round(op.y) }; } // run them down
  }
  if (player.moving) {
    player.moveT += dt / (MOVE_TIME * (player.stepDist || 1)) * moveSpeedMult(); // mounts +70%, Speed Potion +40%
    player.animT += dt;
    if (player.moveT >= 1) {
      player.gx = player.tx; player.gy = player.ty;
      player.moving = false;
      checkDoor();
    } else {
      player.gx = player.fromx + (player.tx - player.fromx) * player.moveT;
      player.gy = player.fromy + (player.ty - player.fromy) * player.moveT;
    }
  }

  // Camera follows the player but is CLAMPED to the current piece, so you only ever see
  // the quadrant you're in (not the whole map). Crossing into a new quadrant loads it.
  cam.follow(player.gx, player.gy);
  if (player.moving) { const k = Math.pow(0.5, dt * 3); camPanWorld.x *= k; camPanWorld.y *= k; } // walking re-centres the view
  cam.x += camPanWorld.x; cam.y += camPanWorld.y; // drag-to-look-around offset (clamped to the map below)
  env.exits = null;
  if (inside) {
    env.clip = null; env.mapExits = null; // interiors fill the screen
    if (activeInterior && activeInterior.isDeep) { // deep chains: floor arrows along the deeper + back crossing edges
      // derive arrow directions from the map GEOMETRY + axis: vertical chains cross top<->bottom (n/s),
      // horizontal chains (Greenwood E / Frost W) cross left<->right (e/w). At the bottom level (deeper null) infer from the back edge.
      const di = activeInterior;
      env.mapExits = [];
      if (di.axis === "h") {
        const dEast = di.deeper ? di.deeper.x > di.w / 2 : (di.exit && di.exit.x < di.w / 2);
        const ddir = dEast ? "e" : "w", bdir = dEast ? "w" : "e";
        if (di.deeper) for (let y = 1; y < di.h - 1; y++) env.mapExits.push({ gx: di.deeper.x, gy: y, dir: ddir });
        if (di.exit) for (let y = 1; y < di.h - 1; y++) env.mapExits.push({ gx: di.exit.x, gy: y, dir: bdir });
      } else {
        const dSouth = di.deeper ? di.deeper.y > di.h / 2 : (di.exit && di.exit.y < di.h / 2);
        const ddir = dSouth ? "s" : "n", bdir = dSouth ? "n" : "s";
        if (di.deeper) for (let x = 1; x < di.w - 1; x++) env.mapExits.push({ gx: x, gy: di.deeper.y, dir: ddir });
        if (di.exit) for (let x = 1; x < di.w - 1; x++) env.mapExits.push({ gx: x, gy: di.exit.y, dir: bdir });
      }
    }
  } else {
    const mid = mapIdAt(player.gx, player.gy); // the cell we're standing in (teleport keeps it in sync)
    if (clientMap !== null && mid !== clientMap) {
      env.secFlash = 0.6;                                   // load transition (teleport)
      if (net.connected) net.switchMap(mid, player.gx, player.gy);
    }
    clientMap = mid;
    // bound the view + rendering to this piece so you only ever see the current piece
    const b = mapBounds(clientMap);
    const gx0 = b.x0 - MAP_EDGE, gx1 = b.x1 + MAP_EDGE, gy0 = b.y0 - MAP_EDGE, gy1 = b.y1 + MAP_EDGE;
    env.clip = { x0: gx0, y0: gy0, x1: gx1 - 1, y1: gy1 - 1 }; // tile range the renderer may draw
    // floor arrows ALONG each edge that connects to another cross piece (the teleport tiles)
    const [cc, cr] = clientMap.split("_").map(Number);
    env.mapExits = [];
    const along = (axis, fixed, dir, lo, hi) => { // an arrow on EVERY transition tile of the edge (aligned to exactly where you cross)
      for (let v = lo; v < hi; v++) env.mapExits.push(axis === "x" ? { gx: fixed, gy: v, dir } : { gx: v, gy: fixed, dir });
    };
    const edgeArrows = (side, axis, fixed, dir, base, fLo, fHi, dc, dr) => { // arrows only over the connection's OPENING (width-aware)
      const seg = edgeSegment(clientMap, side);
      let lo, hi;
      if (seg === undefined) { if (!isCrossCell(cc + dc, cr + dr)) return; lo = fLo; hi = fHi; } // graph not loaded -> built-in full edge
      else if (seg === null) return;                                                             // no connection this side
      else { lo = base + seg.start; hi = base + seg.start + seg.length; }                        // the opening
      along(axis, fixed, dir, Math.max(fLo, lo), Math.min(fHi, hi));
    };
    edgeArrows("E", "x", b.x1 - 1, "e", b.y0, b.y0, b.y1, 1, 0);
    edgeArrows("W", "x", b.x0, "w", b.y0, b.y0, b.y1, -1, 0);
    edgeArrows("S", "y", b.y1 - 1, "s", b.x0, b.x0, b.x1, 0, 1);
    edgeArrows("N", "y", b.y0, "n", b.x0, b.x0, b.x1, 0, -1);
    // the deep-Wilderness / deep-Dunes crossing is a 4-tile GATE in the centre of the edge (walk onto it -> cross; see checkDoor + inDeepGate)
    if (clientMap === "1_0") { const r = deepGateRange(b); along("y", b.y0, "n", r.lo, r.hi); along("y", b.y0 + 1, "n", r.lo, r.hi); }
    if (clientMap === "1_2") { const r = deepGateRange(b); along("y", b.y1 - 1, "s", r.lo, r.hi); along("y", b.y1 - 2, "s", r.lo, r.hi); }
    // the Snow / Grass crossings gate on the arm HEIGHT (centre 4 of the outer x-edge; see checkDoor + inDeepGateY)
    if (clientMap === "0_1") { const r = deepGateRangeY(b); along("x", b.x0, "w", r.lo, r.hi); along("x", b.x0 + 1, "w", r.lo, r.hi); }
    if (clientMap === "2_1") { const r = deepGateRangeY(b); along("x", b.x1 - 1, "e", r.lo, r.hi); along("x", b.x1 - 2, "e", r.lo, r.hi); }
    const wxmin = gridToWorld(gx0, gy1).x, wxmax = gridToWorld(gx1, gy0).x;
    const wymin = gridToWorld(gx0, gy0).y, wymax = gridToWorld(gx1, gy1).y;
    const hw = cam.vw / (2 * cam.zoom), hh = cam.vh / (2 * cam.zoom);
    cam.x = (wxmax - wxmin > 2 * hw) ? Math.max(wxmin + hw, Math.min(wxmax - hw, cam.x)) : (wxmin + wxmax) / 2;
    cam.y = (wymax - wymin > 2 * hh) ? Math.max(wymin + hh, Math.min(wymax - hh, cam.y)) : (wymin + wymax) / 2;
  }
  if (env.secFlash > 0) env.secFlash -= dt;

  // ---- effects: swing, particles, prop-shake ----
  if (player.swingT > 0) { player.swingT -= dt; if (player.swingT <= 0) player.swingTool = null; }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.wx += p.vx * dt; p.wy += p.vy * dt;
    p.z += p.vz * dt; p.vz -= 180 * dt;
    if (p.z < 0) { p.z = 0; p.vz = 0; }
  }
  for (let i = shakingProps.length - 1; i >= 0; i--) {
    const p = shakingProps[i];
    p.shakeT -= dt;
    if (p.shakeT <= 0) { p.shakeT = 0; shakingProps.splice(i, 1); }
  }
  for (let i = propFx.length - 1; i >= 0; i--) { propFx[i].t += dt; if (propFx[i].t >= propFx[i].max) propFx.splice(i, 1); }
  for (let i = floaters.length - 1; i >= 0; i--) { const f = floaters[i]; f.life -= dt; f.z += (f.rise != null ? f.rise : 22) * dt; if (f.life <= 0) floaters.splice(i, 1); }
  if (player.health < lastHealth - 0.5) floatHit(player.gx, player.gy, Math.round(lastHealth - player.health)); // hit splat for damage taken
  lastHealth = player.health;
  // regrow chopped trees from their stumps after TREE_REGROW seconds (scan ~every 2s)
  regrowAccum += dt;
  if (regrowAccum >= 2) {
    regrowAccum = 0;
    const tnow = performance.now() / 1000;
    for (let i = 0; i < world.props.length; i++) {
      const p = world.props[i];
      if (p && p.type === "stump" && p.regrowAt && tnow >= p.regrowAt) {
        world.props[i] = { type: "tree", variant: p.variant || 0, hp: 3 };
      }
    }
  }

  // time — timeScale is game-minutes per real second
  env.timeMin += env.timeScale * dt;
  if (env.timeMin >= 1440) {
    env.timeMin -= 1440;
    env.day++;
    world.newDay();
    if (env.day !== quests.dailyDay) { rollDailies(env.day); updateTracker(); }
  }
  computeAmbient();
  env.inside = inside;
  env.now = performance.now() / 1000;
  if (inside) env.ambient = { r: 0, g: 0, b: 0, a: 0 }; // no day/night tint indoors
  env.bloodMoon = 0; // Blood Moon feature removed (renderer tint path kept inert)

  // multiplayer: DEAD-RECKONING. Instead of streaming our position ~10x/sec, we send our movement
  // INTENT (position + velocity) only when it changes (start/turn/stop) + a slow keepalive WHILE
  // moving. Everyone else extrapolates our path locally, so walking traffic drops ~5-10x.
  netSendAccum += dt;
  let vx = 0, vy = 0;
  if (player.moving) {
    const st = MOVE_TIME * (player.stepDist || 1) / moveSpeedMult(); // seconds for this tile step (mount + Speed Potion aware)
    vx = (player.tx - player.fromx) / st; vy = (player.ty - player.fromy) / st;
    lastMoveVel.x = vx; lastMoveVel.y = vy; moveStoppedT = 0;
  } else { moveStoppedT += dt; if (moveStoppedT < 0.1) { vx = lastMoveVel.x; vy = lastMoveVel.y; } } // bridge the 1-frame gap between tile steps
  const movingNow = vx !== 0 || vy !== 0;
  const intentChanged = Math.abs(vx - lastSentVel.x) > 0.15 || Math.abs(vy - lastSentVel.y) > 0.15 || movingNow !== lastSentMoving || player.facing !== lastSentFacing
    || Math.hypot(player.gx - lastSentX, player.gy - lastSentY) > 1.5; // a teleport jumps position without changing the intent -> force a send
  if (intentChanged || (movingNow && netSendAccum >= 0.7)) { // send on change, or keepalive while moving; idle = silent
    netSendAccum = 0; lastSentVel.x = vx; lastSentVel.y = vy; lastSentMoving = movingNow; lastSentFacing = player.facing; lastSentX = player.gx; lastSentY = player.gy;
    net.sendMove({
      x: player.gx, y: player.gy, vx, vy, facing: player.facing, moving: movingNow,
      inside, equip: player.equip.kind === "tool" ? player.equip.tool : "item",
      weaponTier: player.weaponTier, armorTier: player.armorTier,
    });
  }
  // remote players: extrapolate each from their last intent (anchor + velocity*elapsed), then ease the
  // rendered position toward that — sparse updates look smooth at 60 fps (snap on big jumps = teleport).
  const others = net.others().filter((o) => !!o.inside === inside);
  const seen = new Set();
  const k = 1 - Math.exp(-dt * 14);
  for (const o of others) {
    seen.add(o.id);
    let s = remoteSmooth.get(o.id);
    if (!s) { s = { x: o.x, y: o.y, ax: o.x, ay: o.y, vx: o.vx, vy: o.vy, t: env.now }; remoteSmooth.set(o.id, s); }
    if (o.x !== s.ax || o.y !== s.ay || o.vx !== s.vx || o.vy !== s.vy) { s.ax = o.x; s.ay = o.y; s.vx = o.vx; s.vy = o.vy; s.t = env.now; } // new intent -> re-anchor
    const el = Math.min(1.5, env.now - s.t);
    const tx = s.ax + s.vx * el, ty = s.ay + s.vy * el; // extrapolated live target
    if (Math.hypot(tx - s.x, ty - s.y) > 3) { s.x = tx; s.y = ty; } else { s.x += (tx - s.x) * k; s.y += (ty - s.y) * k; }
    o.x = s.x; o.y = s.y; // render + PvP read the smoothed, extrapolated position
    const st = s.swingEnd ? s.swingEnd - env.now : 0; o.swingT = st > 0 ? st : 0; o.swingMax = 0.3; o.swingTool = st > 0 ? (s.swingTool || "hand") : null; // remote attack swing (synced via hitsplat.by)
  }
  for (const id of remoteSmooth.keys()) if (!seen.has(id)) remoteSmooth.delete(id);
  env.remotePlayers = others;
  if (net.connected) { const h = net.selfHealth(); if (typeof h === "number") player.health = h; const mh = net.selfMaxHealth(); if (typeof mh === "number" && mh > 0) player.maxHealth = mh; } // server owns health + the scaled max online
  const zone = inside ? null : pvpZoneAt(Math.round(player.gx), Math.round(player.gy));
  env.inPvp = !!zone;
  if ((zone ? zone.name : null) !== pvpZoneName) { // crossed a PvP boundary -> warn
    pvpZoneName = zone ? zone.name : null;
    if (zone) flash(`⚠ ${zone.name} — PvP enabled! Other players can attack you here.`);
    else flash("✓ Safe zone — PvP off");
  }
  if (elOnline) {
    if (net.connected) { elOnline.textContent = `● ${net.others().length + 1} online`; elOnline.className = "on"; }
    else { elOnline.textContent = "reconnecting…"; elOnline.className = "off"; }
  }
  if (marketEl && !marketEl.classList.contains("hidden")) refreshMarketCoins();

  // mobs: the SERVER owns them (shared + authoritative) — render the synced mobs,
  // eased toward their latest dead-reckoned intent.
  {
    const sm = net.serverMobs();
    const seenM = new Set();
    const km = 1 - Math.exp(-dt * 14);
    for (const m of sm) {
      seenM.add(m.id);
      let s = mobSmooth.get(m.id);
      if (!s) { s = { x: m.ax, y: m.ay, ax: m.ax, ay: m.ay, vx: m.vx, vy: m.vy, t: env.now, hurtT: 0, animT: Math.random() * 5 }; mobSmooth.set(m.id, s); }
      if (m.ax !== s.ax || m.ay !== s.ay || m.vx !== s.vx || m.vy !== s.vy) { s.ax = m.ax; s.ay = m.ay; s.vx = m.vx; s.vy = m.vy; s.t = env.now; } // new intent -> re-anchor
      const el = Math.min(1.5, env.now - s.t);
      const tx = s.ax + s.vx * el, ty = s.ay + s.vy * el; // extrapolated live target
      if (Math.hypot(tx - s.x, ty - s.y) > 3) { s.x = tx; s.y = ty; }
      else { s.x += (tx - s.x) * km; s.y += (ty - s.y) * km; }
      if (s.hurtT > 0) s.hurtT -= dt;
      if (s.lungeT > 0) s.lungeT -= dt;
      if (m.moving) s.animT += dt;
      m.x = s.x; m.y = s.y; m.hurtT = s.hurtT; m.animT = s.animT; // render reads these
      m.lungeT = s.lungeT; m.lungeMax = s.lungeMax; m.lungeDX = s.lungeDX; m.lungeDY = s.lungeDY;
    }
    for (const id of mobSmooth.keys()) if (!seenM.has(id)) mobSmooth.delete(id);
    env.mobs = combatHere() ? sm : []; // show server mobs in the cave-type interiors (volcano/deep wild), hide the surface mobs while in a house
  }
  env.tombstones = !inside ? net.serverTombs() : [];
  updateFishing(dt);
  env.fishing = fishing;
  env.gather = gathering ? { x: gathering.x, y: gathering.y, frac: Math.min(1, gathering.t / gathering.dur) } : null;
  if (env.hurt > 0) env.hurt -= dt;
  if (!net.connected && player.health < player.maxHealth) player.health = Math.min(player.maxHealth, player.health + dt * 1.5); // slow regen — OFFLINE ONLY (online, the server owns health; this vestigial client regen was creeping the health bar UP during a map switch while selfHealth() was briefly null -> "health regens on switch")
  updateHealth();
  updatePrayerHud(); // prayer orb (+ open panel) mirrors the synced points/mask each frame

  // targeting — only show the floor cursor for mouse input, not touch
  const tt = targetTile();
  env.target = tt;
  env.mx = mouse.x; env.my = mouse.y; // raw cursor (CSS px) so the crop timer can hit-test the plant's drawn body, not just its base tile
  env.showTarget = !pointerTouch;
  const tool = TOOLS[selectedTool].id;
  env.targetValid = inRange(tt.x, tt.y) && activeWorld.inBounds(tt.x, tt.y) && validForTool(tool, tt);
  env.navMark = player.nav ? { x: player.nav.x, y: player.nav.y } : null; // click-to-walk destination marker
  // mark each NPC with a "!" when it still has something for you (a tool, or the tutorial)
  if (world.npcs) for (const n of world.npcs) n._gift = n.role === "tutor" ? (quests.tutorialStep < TUTORIAL.length) : !!(n.tools && n.tools.some((t) => !player.tools[t]));
  env.inCave = inside && !!activeInterior && !!activeInterior.isCave && !activeInterior.isVolcano && !activeInterior.isDeep; // torch-lit gloom only in the mines (not the volcano or the outdoor deep maps)

  updateHud();
  updateMapName();
  updateContextHint();
}

// whether a tool would work on a tile, IGNORING ownership (for "you don't have it" hints)
function validForTool(tool, t) { return !!player.tools[tool] && toolWorksOnTile(tool, t); }
function toolWorksOnTile(tool, t) {
  if (!activeWorld.inBounds(t.x, t.y)) return false;
  const i = activeWorld.idx(t.x, t.y);
  const g = activeWorld.ground[i], prop = activeWorld.props[i];
  if (tool === "hoe") return g === T.FARMLAND && !prop; // farming only on dedicated farm plots
  if (tool === "seed") return g === T.TILLED && !activeWorld.crops.has(i);
  if (tool === "can") return activeWorld.crops.has(i);
  if (tool === "axe") return prop && prop.type === "tree";
  if (tool === "pick") return prop && prop.type === "rock";
  if (tool === "rod") return g === T.WATER;
  if (tool === "hand") {
    const c = activeWorld.crops.get(i);
    return (c && c.stage >= CROPS[c.crop].stages - 1) || (prop && prop.type === "bush" && prop.berries);
  }
  return false;
}

function computeAmbient() {
  // day/night cycle removed (user request) — always clear, full daylight, no tint
  env.ambient = { r: 0, g: 0, b: 0, a: 0 };
}

// ---------------- HUD ----------------
const elDay = document.getElementById("day");
const elTime = document.getElementById("time");
const elSeason = document.getElementById("season");
const elCash = document.getElementById("cash");
const elOnline = document.getElementById("online");
const elHint = document.getElementById("hint");
const hotbarEl = document.getElementById("hotbar");
const elHealthFill = document.getElementById("health-fill");
const elHealthTxt = document.getElementById("health-txt");
function updateHealth() {
  const pct = Math.max(0, Math.min(100, (player.health / player.maxHealth) * 100));
  elHealthFill.style.width = pct + "%";
  elHealthTxt.textContent = Math.ceil(player.health);
}
// energy system removed — actions no longer cost energy
const _energyHud = document.getElementById("energy");
if (_energyHud) _energyHud.style.display = "none";
function updateEnergy() {}
function spendEnergy() {}

function updateHud() {
  elDay.textContent = ""; // day NUMBER hidden (it was client-local flavour; crops grow on the server's real-time clock and dailies roll silently off env.day)
  const hh = Math.floor(env.timeMin / 60), mm = Math.floor(env.timeMin % 60);
  elTime.textContent = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  elSeason.textContent = env.season;
  elCash.innerHTML = `<img class="coin-ico" src="${coinGraphic(inv.money)}" alt="">${fmtGold(inv.money)}`;
  if (player.badges && !player.badges.tycoon && inv.money >= 5000) checkBadges(); // wealth milestone
}

let invPick = null; // a tool tapped in the backpack, waiting to be placed in a hotbar slot (touch path)
const slotTool = (slot) => { // the usable tool/seed in a slot (null = empty/unowned)
  const id = hotbarSlots[slot];
  if (!id) return null;
  if (id === "seed" || id.startsWith("seed:")) { // a per-crop seed slot ("seed:carrot"); bare "seed" (legacy) falls back to the active seed
    const crop = id.startsWith("seed:") ? id.slice(5) : inv.selectedSeed;
    return CROPS[crop] ? { id: "seed", crop, ico: "🌱", lbl: CROPS[crop].name + " seed" } : null;
  }
  if (id.startsWith("pick:")) { const t = +id.slice(5); return (PICKS[t - 1] && (inv.picksOwned || []).includes(t)) ? { id: "pick", tier: t, lbl: PICKS[t - 1].name } : null; } // per-tier pickaxe slot — the held tier is the mining boost
  if (id.startsWith("weapon:")) { const t = +id.slice(7); return (WEAPONS[t - 1] && (inv.weaponsOwned || []).includes(t)) ? { id: "weapon", tier: t, lbl: WEAPONS[t - 1].name } : null; } // per-tier weapon slot — SELECT to wield
  if (id.startsWith("food:")) { const fd = foodDef(id); return fd ? { id: "food", food: id, count: fd.count(), lbl: fd.label } : null; } // food slot stays on the bar even at 0 (greyed); tapping it eats one
  if (id.startsWith("potion:")) { const pd = potionDef(id); return pd ? { id: "potion", potion: id, count: pd.count(), lbl: pd.label } : null; } // potion slot stays on the bar even at 0 (greyed); tapping it drinks one
  return (id === "hand" || player.tools[id]) ? TOOLS.find((t) => t.id === id) : null;
};
function buildHotbar() {
  if (!TOOL_ICONS.hoe) buildToolIcons();
  hotbarEl.innerHTML = "";
  hotbarSlots.forEach((toolId, slot) => {
    const tool = slotTool(slot);
    const d = document.createElement("div");
    d.className = "slot" + (tool ? "" : " empty");
    d.dataset.slot = slot;
    d.draggable = !!tool;
    const ico = !tool ? "" : tool.id === "food" ? ((foodDef(hotbarSlots[slot]) || {}).ico || "") : tool.id === "potion" ? ((potionDef(hotbarSlots[slot]) || {}).ico || "") : `<img src="${tool.id === "seed" ? "img/items/seed.png" : (tool.id === "pick" && tool.tier ? ("img/tools/pick" + (tool.tier > 1 ? tool.tier : "") + ".png?v=3") : (tool.id === "weapon" && tool.tier ? ("img/weapons/sword" + tool.tier + ".png?v=4") : (TOOL_ICONS[tool.id] || "")))}" width="22" height="22" alt="${tool.lbl}" style="border-radius:4px">`; // seed=pouch, pick=tier icon, weapon=sword tier icon, food/potion=item img, empty=blank
    d.innerHTML = `<span class="key">${slot + 1}</span><span class="ico">${ico}</span><span class="lbl"></span><span class="qty"></span>`;
    d.addEventListener("click", () => {
      if (invPick) { hotbarSlots.forEach((s, i) => { if (s === invPick) hotbarSlots[i] = null; }); hotbarSlots[slot] = invPick; invPick = null; saveHotbarSlots(); buildHotbar(); if (!invEl.classList.contains("hidden")) renderInventory(); flash(`Placed in slot ${slot + 1}`); return; } // touch: place the picked tool
      if (!tool) { if (player.weaponTier > 0) { econAct("econ_equipgear", { kind: "weapon", idx: player.weaponTier - 1 }); player.weaponTier = 0; } selectSlot(slot); return; } // empty slot -> bare fists (unwield the weapon)
      selectSlot(slot); // tool OR a specific seed (each seed slot is its own crop — no cycle toggle)
    });
    if (tool) d.addEventListener("dragstart", (e) => { try { e.dataTransfer.setData("text/plain", "slot:" + slot); } catch { /* ignore */ } d.classList.add("dragging"); });
    d.addEventListener("dragend", () => [...hotbarEl.children].forEach((c) => c.classList.remove("dragging", "dragover")));
    d.addEventListener("dragover", (e) => { e.preventDefault(); d.classList.add("dragover"); });
    d.addEventListener("dragleave", () => d.classList.remove("dragover"));
    d.addEventListener("drop", (e) => { e.preventDefault(); d.classList.remove("dragover"); hotbarDrop((e.dataTransfer && e.dataTransfer.getData("text/plain")) || "", slot); });
    // touch: drag a slot onto another to rearrange the hotbar (HTML5 drag-and-drop is desktop-only)
    let tDrag = null;
    d.addEventListener("touchstart", (e) => { if (!slotTool(slot)) return; const t = e.touches[0]; tDrag = { from: slot, x: t.clientX, y: t.clientY, moved: false }; }, { passive: true });
    d.addEventListener("touchmove", (e) => {
      if (!tDrag) return;
      const t = e.touches[0];
      if (!tDrag.moved && Math.hypot(t.clientX - tDrag.x, t.clientY - tDrag.y) < 8) return; // tap tolerance
      tDrag.moved = true; e.preventDefault(); d.classList.add("dragging");
      const el = document.elementFromPoint(t.clientX, t.clientY), tgt = el && el.closest(".slot");
      [...hotbarEl.children].forEach((c) => c.classList.toggle("dragover", c === tgt && c !== d));
    }, { passive: false });
    d.addEventListener("touchend", (e) => {
      if (!tDrag) return;
      const from = tDrag.from, moved = tDrag.moved; tDrag = null;
      d.classList.remove("dragging"); [...hotbarEl.children].forEach((c) => c.classList.remove("dragover"));
      if (!moved) return;        // a tap -> fall through to the click handler (select the tool)
      e.preventDefault();        // a real drag -> swallow the follow-up click so it doesn't also select
      const t = e.changedTouches[0], el = document.elementFromPoint(t.clientX, t.clientY), tgt = el && el.closest(".slot");
      if (tgt && tgt.dataset.slot != null && +tgt.dataset.slot !== from) hotbarDrop("slot:" + from, +tgt.dataset.slot);
    }, { passive: false });
    hotbarEl.appendChild(d);
  });
  updateHotbar();
}

function updateHotbar() {
  [...hotbarEl.children].forEach((d, slot) => {
    const tool = slotTool(slot);
    const fistsSel = selectedSlot === -1 && TOOLS[selectedTool] && TOOLS[selectedTool].id === "hand";
    d.classList.toggle("active", slot === selectedSlot || (!tool && fistsSel)); // the active slot glows; empty slots glow when fists are equipped
    const lbl = d.querySelector(".lbl"), qty = d.querySelector(".qty");
    lbl.textContent = ""; // no tool name in the hotbar
    const fc = tool && tool.id === "food" ? (foodDef(hotbarSlots[slot]) || { count: () => 0 }).count() : tool && tool.id === "potion" ? (potionDef(hotbarSlots[slot]) || { count: () => 0 }).count() : null; // food/potion stack count for THIS slot
    qty.textContent = tool && tool.id === "seed" ? (inv.seeds[tool.crop] || 0) : (fc != null ? fc : ""); // per-crop seed count, or food/potion stack count
    const icoEl = d.querySelector(".ico"); if (icoEl) icoEl.style.opacity = fc === 0 ? "0.35" : ""; // grey out depleted food/potions
    d.title = tool ? (tool.id === "seed" ? CROPS[tool.crop].name + " seed" : tool.lbl) : ""; // name on hover only
  });
}

let hintTimer = 0;
function flash(msg) {
  elHint.textContent = msg;
  elHint.classList.add("show");
  hintTimer = performance.now() + 1600;
}
// big "You have died" overlay on death (items drop where you fell -> a tombstone to retrieve)
function showDeath(by) {
  let el = document.getElementById("death-msg");
  if (!el) {
    el = document.createElement("div"); el.id = "death-msg";
    el.style.cssText = "position:fixed;inset:0;z-index:70;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(50,0,0,0.55);color:#fff;font-family:Cinzel,Georgia,serif;pointer-events:none;opacity:0;transition:opacity .35s";
    el.innerHTML = '<div style="font-size:44px;font-weight:800;color:#ff4a4a;text-shadow:0 3px 8px #000,0 0 3px #000">You have died</div><div id="death-sub" style="font-size:17px;margin-top:12px;color:#f0d4d4;text-shadow:0 2px 4px #000"></div>';
    document.body.appendChild(el);
  }
  el.querySelector("#death-sub").textContent = (by ? `Slain by ${by}. ` : "") + "Your items dropped where you fell — hurry back to grab them.";
  el.style.opacity = "1";
  clearTimeout(el._t); el._t = setTimeout(() => { el.style.opacity = "0"; }, 3200);
}
// prominent toast for important notices (e.g. running out of energy)
const elToast = document.getElementById("toast");
let toastTO = null;
function toast(msg) {
  elToast.textContent = msg;
  elToast.classList.add("show");
  clearTimeout(toastTO);
  toastTO = setTimeout(() => elToast.classList.remove("show"), 2800);
}
const elBuy = document.getElementById("t-buy");
const elFire = document.getElementById("t-fire");
const elUse = document.getElementById("t-action");
function updateContextHint() {
  const atBin = nearBin();
  elBuy.classList.toggle("hidden", !atBin); // mobile Buy button only by the bin
  // Fire button only when you can actually build one; Use button only when something's usable
  elFire.classList.toggle("hidden", inside || inv.flint < FIRE_COST.flint || inv.wood < FIRE_COST.wood);
  const f = frontTile();
  const nearTomb = !inside && env.tombstones && env.tombstones.some((tb) => Math.hypot(tb.x - player.gx, tb.y - player.gy) <= 1.8);
  const useAvail = atBin || nearTrader() || nearBank() || nearAltar() || nearBed() || nearNpc() || nearSpinner() || nearCaveExit() || nearTomb || ripeCropNear() || !!fishing ||
    (activeWorld.inBounds(f.x, f.y) && validForTool(TOOLS[selectedTool].id, f));
  elUse.classList.toggle("hidden", !useAvail);
  if (performance.now() < hintTimer) return; // a flash() message is showing
  const npc = currentNpc();
  if (npc) {
    elHint.textContent = `${npc.name} — Use/E to talk`;
    elHint.classList.add("show");
  } else if (nearSpinner()) {
    elHint.textContent = "Wheel of Fortune — Use/E to spin";
    elHint.classList.add("show");
  } else if (atBin) {
    elHint.textContent = "Market — Use/E to open (buy & sell)";
    elHint.classList.add("show");
  } else if (nearTrader()) {
    elHint.textContent = "Blacksmith — Use/E to buy weapons & armor";
    elHint.classList.add("show");
  } else if (nearBank()) {
    elHint.textContent = "Bank Vault — Use/E to deposit & withdraw items";
    elHint.classList.add("show");
  } else if (nearAltar()) {
    elHint.textContent = "Altar — Use/E to pray (restores prayer points)";
    elHint.classList.add("show");
  } else if (nearBed()) {
    elHint.textContent = "Bed — Use/Space: sleep until morning";
    elHint.classList.add("show");
  } else if (ripeCropNear()) {
    elHint.textContent = "Ripe crop — tap it (or E) to harvest";
    elHint.classList.add("show");
  } else {
    elHint.classList.remove("show");
  }
}

// ---------------- boot ----------------
function onResize() { renderer.resize(cam); }
addEventListener("resize", onResize);
addEventListener("orientationchange", () => { onResize(); setTimeout(onResize, 250); }); // re-measure after rotation settles
if (window.visualViewport) { visualViewport.addEventListener("resize", onResize); visualViewport.addEventListener("scroll", onResize); } // mobile URL-bar show/hide / pinch-zoom

// ---- character customizer (start screen) ----
let lookEdited = false; // true once the player picks a look; then it wins over the save
const avatarCanvas = document.getElementById("avatar");
const customOpts = document.getElementById("custom-opts");
function drawAvatar() {
  if (!avatarCanvas) return;
  if (!drawAvatar._hooked) { drawAvatar._hooked = true; whenFaceReady(() => drawAvatar()); } // redraw once the face texture loads
  const g = avatarCanvas.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, avatarCanvas.width, avatarCanvas.height);
  const prevCtx = renderer.ctx, prevDpr = renderer.dpr;
  renderer.ctx = g; renderer.dpr = 1; // borrow the renderer's voxel pipeline for the preview
  renderer._player(avatarCanvas.width / 2, avatarCanvas.height - 16, 2.5, {
    facing: 0, moving: false, animT: 0, appearance: player.appearance,
    swingT: 0, swingMax: 0.3, swingTool: null, equip: null, weaponTier: 0, armorTier: 0,
  });
  renderer.ctx = prevCtx; renderer.dpr = prevDpr;
}
function refreshCustomSel() {
  if (!customOpts) return;
  customOpts.querySelectorAll(".cust-sw").forEach((b) => b.classList.toggle("sel", b.dataset.val === player.appearance[b.dataset.key]));
}
function buildCustomizer() {
  if (!customOpts) return;
  customOpts.innerHTML = "";
  for (const key of ["skin", "hair", "shirt", "pants"]) {
    const row = document.createElement("div"); row.className = "cust-row";
    const lbl = document.createElement("div"); lbl.className = "cust-label"; lbl.textContent = LOOK_LABELS[key];
    const sws = document.createElement("div"); sws.className = "cust-swatches";
    for (const val of LOOKS[key]) {
      const b = document.createElement("button");
      b.className = "cust-sw" + (key === "hairStyle" ? " text" : "");
      b.dataset.key = key; b.dataset.val = val;
      if (key === "hairStyle") b.textContent = val; else b.style.background = val;
      if (player.appearance[key] === val) b.classList.add("sel");
      b.addEventListener("click", () => {
        player.appearance[key] = val; lookEdited = true;
        sws.querySelectorAll(".cust-sw").forEach((e) => e.classList.remove("sel"));
        b.classList.add("sel");
        drawAvatar();
      });
      sws.appendChild(b);
    }
    row.appendChild(lbl); row.appendChild(sws); customOpts.appendChild(row);
  }
  drawAvatar();
}
buildCustomizer();

// ---- title: AuthMe login (temporary, to onboard existing players) ----
const startBtn = document.getElementById("start-btn"); // repurposed as the "Connect Wallet" button
const loginErr = document.getElementById("login-error");
const loginNote = document.getElementById("login-note");
const walletListEl = document.getElementById("wallet-list");
const AUTH_BASE = (typeof window !== "undefined" && window.MYTHARUS_AUTH) || "https://mytharus.com/mytharus-auth"; // same-origin auth (set in config.js)

// remember the session so players don't re-login every visit
const AUTH_STORE = "mytharus_auth";
function saveAuth(token, name, username) { // username: keep the stored one unless a fresh value arrives
  try {
    const prev = loadAuth();
    localStorage.setItem(AUTH_STORE, JSON.stringify({ token, name, username: username !== undefined ? username : (prev && prev.name === name ? prev.username : null) }));
  } catch { /* private mode */ }
}
function loadAuth() { try { return JSON.parse(localStorage.getItem(AUTH_STORE) || "null"); } catch { return null; } }
function clearAuth() { try { localStorage.removeItem(AUTH_STORE); } catch { /* ignore */ } }
function tokenExp(token) { try { const payload = atob(String(token).split(".")[0].replace(/-/g, "+").replace(/_/g, "/")); return Number(payload.slice(payload.lastIndexOf(".") + 1)); } catch { return 0; } }
function tokenValid(token) { return !!token && Date.now() < tokenExp(token) - 30000; }
// Server-side check of a remembered session (the client can only read the expiry, not verify the
// signature — a server secret rotation invalidates tokens that still look fine locally). Returns
// true/false, or null on network trouble — null must NOT log the player out (flaky connection);
// the join-time authfail overlay stays as the last-resort backstop.
async function validateSession(token) {
  try {
    const r = await (await fetch(`${AUTH_BASE}/session`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })).json();
    if (r && r.ok && r.address) saveAuth(token, r.address, r.username || null); // refresh the stored username (may have been set in-game)
    return r && typeof r.ok === "boolean" ? r.ok : null;
  } catch { return null; }
}
// dead stored session -> back to the wallet-connect screen (caught in the lobby, not by an in-game overlay)
function sessionToLogin() {
  clearAuth();
  const d = document.getElementById("dashboard"); if (d) d.style.display = "none";
  document.getElementById("title").classList.remove("hidden");
  const note = document.getElementById("login-note");
  if (note) note.textContent = "Session expired — connect your wallet to sign in again";
}

// ---- Sign-In With Ethereum (EIP-4361) over any EVM wallet (EIP-6963 discovery) ----
const eipWallets = new Map(); // rdns -> { info, provider } (MetaMask, Coinbase, Rabby, Brave, …)
window.addEventListener("eip6963:announceProvider", (e) => { if (e.detail && e.detail.info) { eipWallets.set(e.detail.info.rdns, e.detail); renderWalletModal(); renderMobileWalletHelp(); checkHomeNetwork(); } });
try { window.dispatchEvent(new Event("eip6963:requestProvider")); } catch { /* ignore */ }
watchHomeNetwork(); setTimeout(checkHomeNetwork, 900); // proactively get an already-connected wallet onto Monad on the home screen

// EIP-55 checksum the wallet address for the SIWE message. Phantom (and other strict wallets) refuse to
// display the signature request unless the Address field is checksummed ("address does not match ...").
// Self-contained keccak-256 (no deps; the client build is dependency-free) — validated vs test vectors.
function keccak256(bytes) {
  const MASK = (1n << 64n) - 1n, rotl = (x, n) => { n %= 64n; return n ? (((x << n) | (x >> (64n - n))) & MASK) : x; };
  const RC = [0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an, 0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n];
  const rOff = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]];
  const A = Array.from({ length: 5 }, () => [0n, 0n, 0n, 0n, 0n]), rate = 136;
  const f = () => { for (let r = 0; r < 24; r++) {
    const C = [0n, 0n, 0n, 0n, 0n]; for (let x = 0; x < 5; x++) C[x] = A[x][0] ^ A[x][1] ^ A[x][2] ^ A[x][3] ^ A[x][4];
    const D = [0n, 0n, 0n, 0n, 0n]; for (let x = 0; x < 5; x++) D[x] = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1n);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) A[x][y] ^= D[x];
    const B = Array.from({ length: 5 }, () => [0n, 0n, 0n, 0n, 0n]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y][(2 * x + 3 * y) % 5] = rotl(A[x][y], BigInt(rOff[x][y]));
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) A[x][y] = B[x][y] ^ ((~B[(x + 1) % 5][y] & MASK) & B[(x + 2) % 5][y]);
    A[0][0] ^= RC[r];
  } };
  const len = bytes.length, padded = new Uint8Array(Math.ceil((len + 1) / rate) * rate);
  padded.set(bytes); padded[len] ^= 0x01; padded[padded.length - 1] ^= 0x80;
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate; i += 8) { let lane = 0n; for (let b = 7; b >= 0; b--) lane = (lane << 8n) | BigInt(padded[off + i + b]); const li = i / 8; A[li % 5][Math.floor(li / 5)] ^= lane; }
    f();
  }
  const o = []; for (let li = 0; li < 25 && o.length < 32; li++) { let lane = A[li % 5][Math.floor(li / 5)]; for (let b = 0; b < 8; b++) { o.push(Number(lane & 0xffn)); lane >>= 8n; } }
  let out = ""; for (let i = 0; i < 32; i++) out += ("0" + o[i].toString(16)).slice(-2); return out;
}
function toChecksumAddress(addr) {
  try {
    const a = String(addr).toLowerCase().replace(/^0x/, "");
    if (!/^[0-9a-f]{40}$/.test(a)) return addr;
    const h = keccak256(new TextEncoder().encode(a));
    let out = "0x"; for (let i = 0; i < 40; i++) out += parseInt(h[i], 16) >= 8 ? a[i].toUpperCase() : a[i];
    return out;
  } catch { return addr; }
}

// If the wallet isn't on Monad, prompt to switch — and if Monad isn't added, add it (EIP-3326/3085).
// Best-effort: login itself is chain-agnostic (personal_sign), so a decline still lets them in.
const MONAD_CHAIN = "0x8f"; // 143 — Monad mainnet
async function ensureMonad(provider) {
  try {
    if ((await provider.request({ method: "eth_chainId" })) === MONAD_CHAIN) return;
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: MONAD_CHAIN }] });
  } catch (e) {
    const code = e && (e.code || (e.data && e.data.originalError && e.data.originalError.code));
    if (code === 4902) { // chain not in the wallet -> add it (adding also switches)
      try {
        await provider.request({ method: "wallet_addEthereumChain", params: [{
          chainId: MONAD_CHAIN, chainName: "Monad",
          nativeCurrency: { name: "Monad", symbol: "MON", decimals: 18 },
          rpcUrls: ["https://rpc.monad.xyz"], blockExplorerUrls: ["https://monadvision.com"],
        }] });
      } catch { /* declined adding — proceed (auth is chain-agnostic) */ }
    } /* else declined switching — proceed */
  }
}
// HOME SCREEN network guard: if a wallet is ALREADY connected but on the wrong chain while the title
// screen is up, proactively switch/add Base for them (fresh connects are handled inside siweLogin).
let _netBusy = false;
async function checkHomeNetwork() {
  if (_netBusy) return;                                                 // one switch prompt at a time
  try {
    const title = document.getElementById("title");
    if (started || !title || title.offsetParent === null) return;      // only on the visible home screen
    const provider = window.ethereum || (([...eipWallets.values()][0] || {}).provider) || null;
    if (!provider) return;
    const accts = await provider.request({ method: "eth_accounts" });   // silent — no popup when not connected
    if (!accts || !accts.length) return;                                // not connected yet -> handled at Connect
    if ((await provider.request({ method: "eth_chainId" })) === MONAD_CHAIN) { if (loginNote) loginNote.textContent = ""; return; }
    _netBusy = true;
    await ensureMonad(provider);                                        // wrong network -> prompt switch, or add Monad
    const ok = (await provider.request({ method: "eth_chainId" })) === MONAD_CHAIN;
    if (loginNote) loginNote.textContent = ok ? "" : "Wrong network — switch your wallet to Monad to play.";
  } catch { /* best-effort */ } finally { _netBusy = false; }
}
function watchHomeNetwork() {
  const p = window.ethereum;
  if (p && p.on && !p._mytharusNetWatch) {
    p._mytharusNetWatch = true;
    p.on("chainChanged", () => checkHomeNetwork());
    p.on("accountsChanged", () => checkHomeNetwork());
  }
}
async function siweLogin(provider) {
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  let address = accounts && accounts[0];
  if (!address) throw new Error("No wallet account");
  mythProvider = provider; // keep the connected provider for later MYTH on-chain approvals
  await ensureMonad(provider); // help the user add/switch to Monad if they're on another network
  // the network switch/add can change the active account in some wallets — re-read it so the SIWE message
  // address matches the account that actually signs (else the wallet refuses: "address does not match").
  try { const cur = await provider.request({ method: "eth_accounts" }); if (cur && cur[0]) address = cur[0]; } catch { /* keep the connected address */ }
  address = toChecksumAddress(address); // SIWE requires an EIP-55 checksummed address (Phantom rejects lowercase)
  const nr = await (await fetch(`${AUTH_BASE}/nonce?t=${Date.now()}`, { cache: "no-store" })).json(); // cache-bust: a cached nonce = "used nonce" on re-login
  if (!nr || !nr.nonce) throw new Error("Couldn't reach the server");
  const issuedAt = new Date().toISOString(), exp = new Date(Date.now() + 600000).toISOString();
  const message = `${location.host} wants you to sign in with your Ethereum account:\n${address}\n\nSign in to Mytharus.\n\nURI: ${location.origin}\nVersion: 1\nChain ID: 143\nNonce: ${nr.nonce}\nIssued At: ${issuedAt}\nExpiration Time: ${exp}`;
  const signature = await provider.request({ method: "personal_sign", params: [message, address] });
  const vr = await (await fetch(`${AUTH_BASE}/verify`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, signature }) })).json();
  if (!vr || !vr.ok || !vr.token) throw new Error((vr && vr.error) || "Verification failed");
  saveAuth(vr.token, vr.address, vr.username || null);
  return vr;
}
async function connectAndPlay(detail) {
  loginErr.textContent = "";
  startBtn.disabled = true; startBtn.textContent = "Check your wallet…";
  try {
    const provider = detail ? detail.provider : (window.ethereum || null);
    if (!provider) {
      loginErr.textContent = isMobileClient()
        ? "No wallet in this browser — open this page inside your wallet app (buttons below)."
        : "No EVM wallet found — install MetaMask, Coinbase Wallet or Rabby.";
      renderMobileWalletHelp();
      return;
    }
    const vr = await siweLogin(provider);
    showDashboard(vr.address, vr.token); // lobby; Play Now enters the game
  } catch (e) {
    loginErr.textContent = (e && e.message) ? String(e.message).slice(0, 140) : "Connection failed";
  } finally { startBtn.disabled = false; startBtn.textContent = "Connect a Wallet to Play"; }
}
function renderWalletPicker() {
  if (!walletListEl) return;
  if (isMobileClient()) { walletListEl.innerHTML = ""; return; } // mobile connects via the modal, not the inline list
  const list = [...eipWallets.values()];
  if (list.length <= 1) { walletListEl.innerHTML = ""; return; } // one wallet -> the button connects it directly
  const clean = (s) => String(s || "").replace(/[<>"]/g, "");
  walletListEl.innerHTML = list.map((w) => `<button class="wallet-opt" data-rdns="${clean(w.info.rdns)}" style="display:flex;align-items:center;gap:8px;width:100%;margin:4px 0;padding:8px;background:#2a3122;border:1px solid #5a6150;border-radius:6px;color:#e8e2d0;cursor:pointer"><img src="${clean(w.info.icon)}" width="20" height="20" alt=""> ${clean(w.info.name)}</button>`).join("");
  walletListEl.querySelectorAll(".wallet-opt").forEach((b) => b.addEventListener("click", () => connectAndPlay(eipWallets.get(b.dataset.rdns))));
}
// ---- mobile-wallet detection ----
// A phone browser (Safari/Chrome) with NO injected provider and no EIP-6963 wallet can never
// connect: extensions don't exist on mobile. The no-dependency fix is deep-links that reopen
// THIS page inside a wallet app's in-app browser, where window.ethereum WILL exist and the
// normal one-tap SIWE flow works. (No WalletConnect SDK — keep the client build-free.)
function isMobileClient() {
  const coarse = !!(window.matchMedia && matchMedia("(hover: none) and (pointer: coarse)").matches);
  return coarse || /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || "");
}
function walletDeepLinks() {
  const page = location.host + location.pathname;                        // live host+path — works on any deploy
  const full = encodeURIComponent(location.origin + location.pathname);
  return [
    { name: "MetaMask", href: `https://metamask.app.link/dapp/${page}` },
    { name: "Coinbase Wallet", href: `https://go.cb-w.com/dapp?cb_url=${full}` },
    { name: "Trust Wallet", href: `https://link.trustwallet.com/open_url?url=${full}` },
  ];
}
function deepLinkHtml() { // plain same-tab anchors: universal links must navigate to hand off to the app
  return walletDeepLinks().map((l) => `<a class="mw-link" href="${l.href}">${l.name}</a>`).join("");
}
// Title screen: if we're on mobile with no wallet at all, surface the deep-links right under the
// Connect button (instead of a dead end). Cleared again if a provider shows up late.
function renderMobileWalletHelp() {
  if (!walletListEl) return;
  if (isMobileClient()) { walletListEl.innerHTML = ""; return; } // mobile: the Connect-Wallet button opens the wallet modal (with deep-links); no inline list on the home page
  if (eipWallets.size || window.ethereum || !isMobileClient()) {
    if (walletListEl.dataset.mw) { delete walletListEl.dataset.mw; walletListEl.innerHTML = ""; }
    return;
  }
  walletListEl.dataset.mw = "1";
  walletListEl.innerHTML = `<div class="mw-note">On mobile? Open this page in your wallet app:</div>${deepLinkHtml()}` +
    `<div class="mw-sub">The wallet app's built-in browser reopens Mytharus with its wallet connected.</div>`;
}
// Wallet picker MODAL — the primary connect UX: lists every detected EIP-6963 wallet.
function renderWalletModal() {
  const listEl = document.getElementById("wallet-modal-list");
  if (!listEl) return;
  const list = [...eipWallets.values()];
  const clean = (s) => String(s || "").replace(/[<>"]/g, "");
  const opt = (inner, attr) => `<button class="wallet-opt" ${attr} style="display:flex;align-items:center;gap:10px;width:100%;margin:6px 0;padding:11px 12px;background:#2a3122;border:1px solid #5a6150;border-radius:8px;color:#e8e2d0;cursor:pointer;font-family:inherit;font-size:15px;text-align:left">${inner}</button>`;
  if (list.length) {
    listEl.innerHTML = list.map((w) => opt(`<img src="${clean(w.info.icon)}" width="24" height="24" alt="" style="border-radius:5px">${clean(w.info.name)}`, `data-rdns="${clean(w.info.rdns)}"`)).join("");
  } else if (window.ethereum) {
    // injected provider but no EIP-6963 announcement — typical of a wallet app's in-app
    // browser on mobile (MetaMask / Coinbase / Trust internal browser). One tap connects it.
    listEl.innerHTML = `<p style="color:#b8c0a8;font-size:13px;margin:2px 0 10px">Wallet detected in this browser.</p>` +
      opt(isMobileClient() ? "Connect this wallet" : "Connect injected wallet", `data-generic="1"`);
  } else if (isMobileClient()) {
    // regular mobile browser with no wallet: deep-link this page into a wallet app instead
    listEl.innerHTML = `<p style="color:#b8c0a8;font-size:13px;margin:2px 0 10px">No wallet in this browser — open this page inside your wallet app to connect:</p>` +
      deepLinkHtml() +
      `<p style="color:#8a917c;font-size:12px;margin:10px 0 0;line-height:1.55">Don't have one? Get <a href="https://metamask.io/download/" target="_blank" rel="noopener" style="color:#ffe9b0">MetaMask</a>, <a href="https://www.coinbase.com/wallet/downloads" target="_blank" rel="noopener" style="color:#ffe9b0">Coinbase Wallet</a> or <a href="https://trustwallet.com/download" target="_blank" rel="noopener" style="color:#ffe9b0">Trust</a>, then tap its button above.</p>`;
  } else {
    listEl.innerHTML = `<p style="color:#b8c0a8;font-size:13px;margin:2px 0 10px">No EVM wallet detected in this browser.</p>` +
      `<p style="color:#8a917c;font-size:12px;margin:10px 0 0;line-height:1.55">Install <a href="https://metamask.io/download/" target="_blank" rel="noopener" style="color:#ffe9b0">MetaMask</a>, <a href="https://www.coinbase.com/wallet/downloads" target="_blank" rel="noopener" style="color:#ffe9b0">Coinbase Wallet</a> or <a href="https://rabby.io" target="_blank" rel="noopener" style="color:#ffe9b0">Rabby</a>, then reopen.</p>`;
  }
  listEl.querySelectorAll(".wallet-opt").forEach((b) => b.addEventListener("click", () => { hideWalletModal(); connectAndPlay(b.dataset.generic ? null : eipWallets.get(b.dataset.rdns)); }));
}
function openWalletModal() {
  try { window.dispatchEvent(new Event("eip6963:requestProvider")); } catch { /* ignore */ }
  renderWalletModal();
  const m = document.getElementById("wallet-modal"); if (m) m.style.display = "flex";
}
function hideWalletModal() { const m = document.getElementById("wallet-modal"); if (m) m.style.display = "none"; }
document.getElementById("wallet-modal-close")?.addEventListener("click", hideWalletModal);
document.getElementById("wallet-modal")?.addEventListener("click", (e) => { if (e.target && e.target.id === "wallet-modal") hideWalletModal(); });
startBtn.textContent = "Connect a Wallet to Play"; startBtn.disabled = false;
loginNote.textContent = ""; // the CTA button carries the prompt now (this line is reused for session/error notices)
startBtn.addEventListener("click", openWalletModal);
setTimeout(renderMobileWalletHelp, 700); // let EIP-6963 announcements land before concluding "no wallet on this phone"

// ---- first-join username picker (wallet accounts choose a display name once) ----
const unameModal = document.getElementById("uname-modal");
const unameInput = document.getElementById("uname-input");
const unameGo = document.getElementById("uname-go");
const unameErr = document.getElementById("uname-err");
function showUnameModal() { if (unameModal) { unameModal.style.display = "flex"; if (unameInput) unameInput.focus(); } }
function hideUnameModal() { if (unameModal) unameModal.style.display = "none"; }
if (unameGo) unameGo.addEventListener("click", () => { const v = (unameInput ? unameInput.value : "").trim(); if (unameErr) unameErr.textContent = ""; if (v && net.connected) net.sendSetUsername(v); });
if (unameInput) unameInput.addEventListener("keydown", (e) => { if (e.key === "Enter" && unameGo) unameGo.click(); });

async function beginGame(name, token) {
  username = (name || "farmer").slice(0, 16);
  // wire net callbacks BEFORE connecting
  net.onYouAre = (d) => { if (d && d.token && d.addr) saveAuth(d.token, d.addr, d.username || undefined); if (d && d.username) { username = String(d.username).slice(0, 16); if (typeof player !== "undefined") player.name = username; hideUnameModal(); } else { showUnameModal(); } }; // store the server-refreshed token (sliding 12h session), then: first join with no username -> prompt
  net.onAuthFail = () => showSessionExpired();
  net.onMountNote = (m) => { if (m && m.mount) { playSfx("levelup"); toast(`🐴 You tamed a ${m.mount}! Faster travel — /dismount to release.`); } }; // stored token rejected at join -> we're a guest; force a clean re-login
  net.onUsernameErr = (e) => { if (unameErr) unameErr.textContent = (e && e.error) || "Try another name"; };
  net.onChat = (n, t) => addChat(n, t);
  net.onSystem = (t) => addChat(null, t);
  net.onReconnect = (silent) => { // re-sync authoritative state; `silent` = a deliberate map switch (not a recovery)
    net.sendAppearance(player.appearance);
    net.econQuery();
    if (marketEl && !marketEl.classList.contains("hidden")) { net.sendGeQuery(geItem); net.sendGeMine(); }
    hideConnLost();
    if (!silent) flash("✓ Reconnected"); // only announce on an actual dropped-connection recovery
  };
  net.onKicked = () => { // this account logged in on another world/tab/device -> this session ended
  connLost = true;
  if (!connEl) { connEl = document.createElement("div"); connEl.style.cssText = "position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(8,10,12,.82);color:#e8ecdd;font:600 19px Cinzel, serif;text-align:center;backdrop-filter:blur(2px)"; document.body.appendChild(connEl); }
  connEl.innerHTML = `<div><div style="font-size:36px;margin-bottom:10px">👋</div>Logged in elsewhere<br><span style="font:400 14px Cinzel, serif;opacity:.82">This account just started a session on another world, tab or device — only one can be live at a time.</span><br><button id="conn-reload" style="margin-top:16px;padding:10px 26px;font:700 15px Cinzel, serif;background:linear-gradient(#f3ab4c,#e07d2c);color:#3a2410;border:none;border-radius:8px;cursor:pointer">Play here instead</button></div>`;
  const rb = connEl.querySelector("#conn-reload"); if (rb) rb.onclick = () => location.reload();
  connEl.style.display = "flex";
};
net.onDisconnect = () => showConnLost(); // online-only: pause + overlay until we're back
  net.onPvpHit = (by) => { env.hurt = 0.45; playSfx("hurt"); flash(`Hit by ${by}!`); };
  net.onPvpSplat = (m) => { // a PvP hit landed -> float the damage number over the target (attacker + bystanders all see it)
    if (!m) return;
    if (m.target === net.self) return; // MY damage is shown ONCE by the local health-drop splat below (avoids a 2nd number at a different spot -> trailing/repeat while running)
    const o = (env.remotePlayers || []).find((o) => o.id === m.target); if (o) floatHit(o.x, o.y, m.dmg | 0); // show it over the foe that was hit
  };
  net.onDied = (by) => {
    playSfx("die");
    if (inside) { inside = false; activeInterior = null; activeWorld = world; clientMap = "1_1"; if (net.connected) net.switchMap("1_1", world.spawn.x, world.spawn.y); } // dying in the cave/volcano returns you to the surface
    placePlayer(world.spawn.x, world.spawn.y); player.facing = 0; player.health = player.maxHealth;
    // death drops ALL gear + tools into the tombstone — mirror that on the client (the snapshot confirms; loot restores)
    player.tools = { hand: true }; player.weaponTier = 0; player.armorTier = 0; player.pickTier = 0;
    selectTool(TOOLS.findIndex((t) => t.id === "hand")); // un-hold the dropped tool (no longer owned) -> bare hands
    inv.weaponsOwned = []; inv.armorsOwned = []; inv.picksOwned = []; inv.helmetsOwned = []; inv.bodiesOwned = []; inv.legsOwned = [];
    buildHotbar(); updateHotbar();
    if (!invEl.classList.contains("hidden")) renderInventory(); // refresh an open backpack
    showDeath(by);
  };
  // restore saved position so we join the right realm, then REQUIRE a live connection
  const returning = loadGame();
  buildHotbar(); updateHotbar(); // loadGame set player.tools — rebuild so the hotbar shows the loaded tools (was built once at startup with only Hand)
  clientMap = mapIdAt(player.gx, player.gy);
  // ONLINE-ONLY: the game NEVER starts without a live server connection. The connLost
  // overlay covers the INITIAL connect too — "Connecting…" while an attempt is in
  // flight, then "Server unavailable — Retry" between attempts (auto-retry with capped
  // backoff; the Retry button skips the wait). The game stays paused (started=false,
  // connLost=true) until the join succeeds.
  let ok = false;
  for (let attempt = 0; !ok; attempt++) {
    showConnLost("connect");
    ok = await net.connect(username, { x: player.gx, y: player.gy }, token, clientMap);
    if (!ok) {
      if ((net.lastJoinError || "").startsWith("logged_in_elsewhere")) { hideConnLost(); if (net.onKicked) net.onKicked(); return; } // single-session lock: this account is live on another world/tab — stop retrying, show the "logged in elsewhere" screen
      showConnLost("retry");
      const delay = Math.min(8000, 1000 * Math.pow(2, attempt));
      await new Promise((res) => { const t = setTimeout(res, delay); connRetryNow = () => { clearTimeout(t); res(); }; });
      connRetryNow = null;
    }
  }
  hideConnLost();
  document.getElementById("title").classList.add("hidden");
  document.getElementById("chat").classList.remove("hidden");
  started = true;
  if (quests.dailyDay !== env.day) rollDailies(env.day); // fresh dailies for today
  updateTracker();
  net.sendAppearance(player.appearance); net.econQuery(); // sync look + pull authoritative inventory
  flash(returning ? "Welcome back to the valley" : "Welcome to the valley");
  return true;
}

// ---- post-login dashboard (lobby): updates / status / level, then "Play Now" (RuneScape-style) ----
function dashData() {
  let d = {};
  try { d = JSON.parse(lsGet(SAVE_KEY) || "{}") || {}; } catch { d = {}; }
  const sk = d.skills || {};
  const skl = (id) => { try { return skillLevel(Math.floor((sk[id] || {}).xp || 0)); } catch { return 1; } };
  let total = 0; for (const s of SKILLS) total += skl(s.id);
  const support = GATHER_SKILLS.reduce((a, id) => a + skl(id), 0) / GATHER_SKILLS.length;
  const combat = Math.max(1, Math.round(0.75 * skl("combat") + 0.25 * support));
  return { d, total, combat };
}
function dashTotalLevel() { return dashData().total || null; } // legacy
// REAL recent updates (kept honest — no features we don't have)
const DASH_UPDATES = [
  { t: "Wilderness I–IV & the Combat Level", b: "The north is now a four-tier Wilderness — open dark forest sinking into a fiery hell of demons, giants and a dragon. Entry is gated by your new Combat Level (II needs 10, III 15, IV 20), shown in your Skills." },
  { t: "64-slot Bank Vault", b: "Your bank is a full drag-and-drop grid now — 64 stacks. Drag (or tap) items between your backpack and the vault." },
  { t: "Brighter mines & edge arrows", b: "The Mines are fully lit, and map edges show floor arrows pointing the way across so you never wander off by accident." },
];
function dashRenderChar(canvas, appearance) {
  if (!canvas || typeof renderer === "undefined" || !renderer) return;
  dashRenderChar._last = { canvas, appearance };  // redraw the dashboard avatar once the face texture loads
  if (!dashRenderChar._hooked) { dashRenderChar._hooked = true; whenFaceReady(() => { const l = dashRenderChar._last; if (l) dashRenderChar(l.canvas, l.appearance); }); }
  const g = canvas.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height);
  const pc = renderer.ctx, pd = renderer.dpr;
  renderer.ctx = g; renderer.dpr = 1;
  try {
    renderer._player(canvas.width / 2, canvas.height - 18, 2.7, {
      facing: 0, moving: false, animT: 0, appearance: appearance || player.appearance,
      swingT: 0, swingMax: 0.3, swingTool: null, equip: null, weaponTier: 0, armorTier: 0,
    });
  } catch { /* renderer not ready */ }
  renderer.ctx = pc; renderer.dpr = pd;
}
function showDashboard(name, token) {
  const dEsc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dashAuth = loadAuth(), dashUname = (dashAuth && dashAuth.name === name && dashAuth.username) || null; // display name; null until claimed
  const { d, total, combat } = dashData();
  const appearance = d.appearance || (typeof player !== "undefined" ? player.appearance : null);
  const prevLogin = lsGet("mytharus_lastlogin") || "";
  try { localStorage.setItem("mytharus_lastlogin", new Date().toISOString()); } catch { /* ignore */ }
  let loginStr = "First visit — welcome!";
  try { if (prevLogin) loginStr = new Date(prevLogin).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); } catch { /* ignore */ }
  // inventory preview from the SAVE (the dashboard shows before the game/live inv loads)
  const ITEMS = [["money", coinImg(d.money || 0)], ...["gold", "wood", "stone", "coal", "iron", "berry", "meat", "flint", "cookedFish", "cookedMeat", "silk", "pelt", "venom", "ember", "ankh", "obsidian"].map((k) => [k, itemMeta(k).ico])]; // money=coins; rest via the central itemMeta registry
  const sumv = (o) => o ? Object.values(o).reduce((a, b) => a + (b || 0), 0) : 0;
  let items = ITEMS.map(([k, ic]) => ({ ic, n: Math.floor(d[k] || 0) })).filter((x) => x.n > 0);
  if (sumv(d.fish)) items.push({ ic: "🐟", n: sumv(d.fish) });
  if (sumv(d.produce)) items.push({ ic: "🌾", n: sumv(d.produce) });
  items = items.slice(0, 12);
  const slot = (inner, dashed) => `<div class="dslot"${dashed ? ' style="border-style:dashed"' : ""}>${inner}</div>`;
  const itemsHtml = items.length ? items.map((x) => slot(`${x.ic}<span class="ct">${x.n}</span>`)).join("") : `<div class="empty">Empty — gather some resources!</div>`;
  const MICON = { horse: "🐎", stag: "🦌", boar: "🐗" };
  const mountsHtml = (d.mount ? slot(MICON[d.mount] || "🐎") : "") + Array.from({ length: d.mount ? 6 : 7 }, () => slot("", true)).join("");
  const newsHtml = DASH_UPDATES.map((u) => `<div class="dnews"><div class="nt">${dEsc(u.t)}</div><div class="nb">${dEsc(u.b)}</div></div>`).join("");
  let el = document.getElementById("dashboard");
  if (!el) { el = document.createElement("div"); el.id = "dashboard"; document.body.appendChild(el); }
  el.innerHTML = `<style>
    #dashboard{position:fixed;inset:0;z-index:80;overflow-y:auto;background:radial-gradient(130% 130% at 50% -10%,#16170f,#0c0d0b 60%);font-family:"Cinzel",Georgia,serif;color:var(--ui-text);display:block}
    #dashboard .dwrap{max-width:1180px;margin:0 auto;padding:14px 16px 44px}
    #dashboard .dnav{display:flex;align-items:center;gap:16px;padding:12px 18px;margin-bottom:16px;background:var(--ui-bg);border:2px solid var(--ui-edge);border-radius:10px}
    #dashboard .logo{font-weight:800;font-size:20px;letter-spacing:3px;color:var(--accent);text-transform:uppercase}
    #dashboard .beta{font-size:9px;background:#2a3122;border:1px solid var(--ui-edge);color:var(--ui-dim);padding:3px 7px;border-radius:6px;margin-left:7px;vertical-align:middle;letter-spacing:1px}
    #dashboard .links{display:flex;gap:18px;margin-left:14px}
    #dashboard .dnav a{color:var(--ui-dim);text-decoration:none;font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;cursor:pointer}
    #dashboard .dnav a.active{color:var(--ui-text)}
    #dashboard .dnav a:hover{color:var(--accent)}
    #dashboard .spacer{flex:1}
    #dashboard .pill{background:linear-gradient(#3fd07a,#2fae63);color:#06351c;font-weight:800;padding:7px 14px;border-radius:20px;font-size:12px;letter-spacing:1px;white-space:nowrap}
    #dashboard .pill.off{background:linear-gradient(#e06b5b,#c0432c);color:#fff}
    #dashboard .panel{background:var(--ui-bg);border:2px solid var(--ui-edge);border-radius:10px;padding:15px 17px;box-shadow:0 10px 40px #000}
    #dashboard .ph{font-size:13px;font-weight:800;letter-spacing:3px;color:var(--accent);margin-bottom:12px;text-transform:uppercase}
    #dashboard .grid2{display:grid;grid-template-columns:minmax(300px,0.9fr) 1.1fr;gap:16px}
    #dashboard .rcol{display:flex;flex-direction:column;gap:16px}
    #dashboard .dslot{width:54px;height:54px;border-radius:8px;background:#14160f;border:1px solid var(--ui-edge);display:flex;align-items:center;justify-content:center;position:relative;font-size:24px}
    #dashboard .dslot .ct{position:absolute;bottom:1px;right:4px;font-size:11px;font-weight:800;color:#fff;text-shadow:0 1px 2px #000}
    #dashboard .shelf{display:flex;gap:6px;flex-wrap:wrap}
    #dashboard .empty{color:var(--ui-dim);font-size:13px;padding:8px 2px}
    #dashboard .playbtn{display:block;width:100%;padding:14px;font-size:18px;font-weight:800;font-family:inherit;letter-spacing:1px;background:linear-gradient(#f3ab4c,#e07d2c);color:#3a2410;border:none;border-radius:10px;cursor:pointer;box-shadow:0 4px 0 #b5601f;margin-top:16px}
    #dashboard .playbtn:active{transform:translateY(2px);box-shadow:0 2px 0 #b5601f}
    #dashboard .stat{display:flex;align-items:center;gap:8px;margin:8px 0;font-size:14px;color:var(--ui-dim)}
    #dashboard .stat b{color:var(--ui-text);font-weight:800}
    #dashboard .dnews{background:#14160f;border:1px solid var(--ui-edge);border-radius:8px;padding:11px 13px;margin-bottom:9px}
    #dashboard .dnews .nt{font-weight:800;color:var(--accent);font-size:13px;margin-bottom:3px;letter-spacing:.5px}
    #dashboard .dnews .nb{font-size:12px;color:var(--ui-dim);line-height:1.5}
    @media(max-width:760px){#dashboard .grid2{grid-template-columns:1fr}#dashboard .links{display:none}}
  </style>
  <div class="dwrap">
    <div class="dnav">
      <span class="logo">MYTHARUS<span class="beta">BETA</span></span>
      <span class="links">
        <a class="active">Dashboard</a><a data-go="news">Updates</a>
      </span>
      <span class="spacer"></span>
      <span class="pill" id="dash-conn">● Online</span>
    </div>
    <div class="grid2">
      <div class="panel">
        <div class="ph">PROFILE</div>
        <div style="display:flex;gap:16px;flex-wrap:wrap">
          <canvas id="dash-avatar" width="150" height="186" style="background:#14160f;border:1px solid var(--ui-edge);border-radius:10px;flex:0 0 auto"></canvas>
          <div style="flex:1;min-width:190px">
            <div style="font-size:23px;font-weight:800;color:var(--ui-text);margin-bottom:10px;word-break:break-word">${dEsc(dashUname || (String(name).startsWith("0x") ? name.slice(0, 6) + "…" + name.slice(-4) : name))}</div>
            ${dashUname ? "" : `<div style="margin:-4px 0 10px"><div style="font-size:12px;color:var(--ui-dim);margin-bottom:6px">Choose the name other players will see:</div><div style="display:flex;gap:6px"><input id="dash-uname" maxlength="16" placeholder="Your name" style="flex:1;background:#14160f;border:1px solid var(--ui-edge);color:var(--ui-text);border-radius:6px;padding:8px 10px;font-family:inherit;font-size:14px"><button id="dash-uname-btn" style="padding:8px 16px;font-family:inherit;font-weight:700;background:linear-gradient(#f3ab4c,#e07d2c);color:#3a2410;border:none;border-radius:6px;cursor:pointer">Claim</button></div><div id="dash-uname-err" style="color:#e06b54;font-size:12px;min-height:15px;margin-top:4px"></div></div>`}
            <div class="stat">📊 Total Level: <b>${total}</b></div>
            <div class="stat">⚔️ Combat Level: <b>${combat}</b></div>
            <div class="stat">👥 Friends Online: <b id="dash-fo">0</b></div>
            <div class="stat">🕐 Last Login: <b>${dEsc(loginStr)}</b></div>
          </div>
        </div>
        <div id="dash-worlds" style="display:flex;gap:8px;margin-top:16px">${(window.MYTHARUS_WORLDS || []).map((w) => `<button data-world="${dEsc(w.id)}" style="flex:1;padding:9px;font-family:inherit;font-weight:700;font-size:13px;letter-spacing:1px;border-radius:8px;cursor:pointer;background:${w.id === net.worldId ? "#2a3122" : "#14160f"};border:1px solid ${w.id === net.worldId ? "var(--accent)" : "var(--ui-edge)"};color:${w.id === net.worldId ? "#e8efcf" : "var(--ui-dim)"}">${dEsc(w.name)}</button>`).join("")}</div>
        <button class="playbtn" id="dash-play" style="margin-top:10px">▶  Play Now</button>
      </div>
      <div class="rcol">
        <div class="panel"><div class="ph">GOLD &amp; ITEMS</div><div class="shelf">${itemsHtml}</div></div>
        <div class="panel"><div class="ph">MOUNTS</div><div class="shelf">${mountsHtml}</div></div>
      </div>
    </div>
    <div class="panel" id="dash-news" style="margin-top:16px"><div class="ph">RECENT UPDATES</div>${newsHtml}</div>
  </div>`;
  el.style.display = "block";
  dashRenderChar(el.querySelector("#dash-avatar"), appearance);
  try { const fo = (typeof friendsList !== "undefined" && Array.isArray(friendsList)) ? friendsList.filter((f) => f && f.online).length : 0; const foEl = el.querySelector("#dash-fo"); if (foEl) foEl.textContent = fo; } catch { /* ignore */ }
  el.querySelectorAll(".dnav a[data-go]").forEach((a) => { a.onclick = () => { const t = el.querySelector("#dash-" + a.dataset.go); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }; });
  el.querySelectorAll("#dash-worlds [data-world]").forEach((b) => { b.onclick = () => { setWorld(b.dataset.world); showDashboard(name, token); }; }); // re-render highlights the pick
  const unameBtn = el.querySelector("#dash-uname-btn");
  if (unameBtn) unameBtn.onclick = async () => {
    const inp = el.querySelector("#dash-uname"), err = el.querySelector("#dash-uname-err");
    unameBtn.disabled = true;
    try {
      const r = await (await fetch(`${AUTH_BASE}/username`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, name: (inp && inp.value || "").trim() }) })).json();
      if (r && r.ok) { saveAuth(token, name, r.name); showDashboard(name, token); }
      else if (err) err.textContent = (r && r.error) || "Try another name";
    } catch { if (err) err.textContent = "Couldn't reach the server"; }
    unameBtn.disabled = false;
  };
  const play = el.querySelector("#dash-play");
  play.onclick = async () => {
    play.disabled = true; play.textContent = "Entering…";
    // the dashboard may have sat open past the token's life — re-check before joining, so a dead
    // session goes to the login screen here instead of joining the game as a guest
    if (await validateSession(token) === false) { sessionToLogin(); return; }
    const ok = await beginGame(dashUname || name, token);
    if (ok) el.style.display = "none";
    else {
      play.disabled = false; play.textContent = "▶  Play Now";
      const c = el.querySelector("#dash-conn");
      if (c) { c.textContent = "● Server unreachable"; c.style.background = "linear-gradient(#e06b5b,#c0432c)"; c.style.color = "#fff"; }
    }
  };
}

// (legacy username/password login removed — auth is now Connect Wallet / SIWE, wired above)

// ---- chat ----
const chatLogEl = document.getElementById("chat-log");
const chatInputEl = document.getElementById("chat-input");
const chatBubbles = new Map(); // player name -> { text, until } (floats above their head)
function setBubble(name, text) { if (name) chatBubbles.set(name, { text, until: performance.now() + 5000 }); }
function addChat(name, text) {
  const d = document.createElement("div");
  d.className = name ? "cm" : "cm sys";
  d.innerHTML = name ? `<b>${escapeHtml(name)}:</b> ${escapeHtml(text)}` : escapeHtml(text);
  chatLogEl.appendChild(d);
  while (chatLogEl.children.length > 8) chatLogEl.removeChild(chatLogEl.firstChild);
  if (name) setBubble(name, text); // also float it above that player's head
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
// ---- mounts (rare SERVER-rolled mob drop): faster movement until you /dismount ----
function dismount() { if (player.mount) { player.mount = null; net.sendDismount(); toast("Released your mount"); } } // server clears it on the account; snapshot confirms

// ---- leaderboard (richest players; server-owned coins) ----
let lbEl = null;
function openLeaderboard() {
  net.sendLeaderboard(); // server replies with the rows -> renderLeaderboard
}
function renderLeaderboard(rows) {
  if (!lbEl) {
    lbEl = document.createElement("div");
    lbEl.style.cssText = "position:fixed;top:12%;left:50%;transform:translateX(-50%);z-index:60;background:rgba(20,24,18,.95);color:#e8ecdd;border:2px solid #6b5a3a;border-radius:10px;padding:14px 18px;min-width:240px;font:14px Cinzel, serif;box-shadow:0 8px 28px rgba(0,0,0,.5);cursor:pointer";
    lbEl.addEventListener("click", () => { lbEl.style.display = "none"; });
    document.body.appendChild(lbEl);
  }
  const list = (rows || []).map((r, i) => `<div style="display:flex;justify-content:space-between;gap:20px;padding:2px 0"><span>${i + 1}. ${escapeHtml((r.name || "?").slice(0, 14))}</span><span style="color:#f3c63a">$${r.coins | 0}</span></div>`).join("") || "<div>No players yet</div>";
  lbEl.innerHTML = `<div style="font-weight:bold;margin-bottom:8px;color:#f3c63a">🏆 Richest Players</div>${list}<div style="margin-top:8px;opacity:.55;font-size:12px">click to close</div>`;
  lbEl.style.display = "block";
}

// ---- casino spinner (free spin every 12h; server-authoritative) ----
function currentNpc() { const list = inside ? (activeInterior && activeInterior.npcs) : world.npcs; return list ? list.find((n) => Math.hypot(n.x - player.gx, n.y - player.gy) <= 1.8) : null; }
function nearNpc() { return !!currentNpc(); }
// ---- RuneScape-style NPC dialog box (live in-game portrait + name plate + pages + numbered options) ----
let dlg = null, convo = null;
function drawNpcPortrait(canvas, npc) { // render the ACTUAL in-game character model (same path the world uses)
  const c = canvas.getContext("2d");
  c.clearRect(0, 0, 96, 96);
  c.fillStyle = "#20281c"; c.fillRect(0, 0, 96, 96); // mossy backdrop + soft vignette
  const g = c.createRadialGradient(48, 42, 8, 48, 52, 66);
  g.addColorStop(0, "rgba(140,160,105,.28)"); g.addColorStop(1, "rgba(0,0,0,.55)");
  c.fillStyle = g; c.fillRect(0, 0, 96, 96);
  const look = (npc && npc.look) || { skin: "#caa07a", hair: "#e4ded0", hairStyle: "long", shirt: "#46597e", pants: "#3a4866" };
  // RS-chathead style: FRONT-facing (dir 3 = the model's camera-facing view), zoomed so the face fills the frame
  const pl = { appearance: look, moving: false, animT: 0, facing: 0, _vdir: 3, swingT: 0, swingMax: 0.3, swingTool: null, equip: { kind: "tool", tool: "hand" }, weaponTier: 0, helmetTier: 0, bodyTier: 0, legsTier: 0, pickTier: 0, mount: null };
  const z = 5.4, cx = 46, by = 44 + 21 * z; // head centred in the 96px frame, body cropped below it
  const old = renderer.ctx; renderer.ctx = c; // borrow the world renderer for one frame (same trick as the wardrobe preview)
  try {
    renderer._player(cx, by, z, pl);
    if (npc && npc.beard) { // chin beard sized for the closeup (in-world _npc keeps its own smaller rects)
      c.fillStyle = look.hair || "#e4ded0";
      c.fillRect(cx - 3.2 * z, by - 16.9 * z, 6.6 * z, 2.2 * z);
      c.fillRect(cx - 1.6 * z, by - 14.8 * z, 3.4 * z, 1.4 * z);
    }
  } finally { renderer.ctx = old; }
}
function buildDialog() {
  const el = document.createElement("div");
  el.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);width:min(680px,94vw);z-index:70;display:none;background:linear-gradient(#2b2620,#1f1a14);border:2px solid #6b5836;border-radius:10px;box-shadow:0 12px 44px #000c, inset 0 1px 0 #ffffff14;font-family:inherit;color:#e8e2d0;user-select:none;cursor:pointer";
  el.innerHTML = `<div style="display:flex;gap:13px;padding:13px 15px">
    <div style="flex:0 0 auto;text-align:center">
      <canvas width="96" height="96" style="width:92px;height:92px;background:#15170f;border:2px solid #8a6a3a;border-radius:8px;box-shadow:inset 0 2px 8px #0009"></canvas>
    </div>
    <div style="flex:1;min-width:0;display:flex;flex-direction:column">
      <div class="dlg-name" style="font-weight:700;font-size:16px;color:#e8c860;letter-spacing:2px;text-transform:uppercase;margin-bottom:6px;padding-bottom:5px;border-bottom:1px solid #6b5836;text-shadow:0 1px 2px #000"></div>
      <div class="dlg-text" style="font-size:15px;line-height:1.5;flex:1;font-family:Georgia,serif"></div>
      <div class="dlg-opts" style="display:none;flex-direction:column;gap:5px;margin-top:8px"></div>
      <div class="dlg-foot" style="text-align:right;font-size:11px;color:#9a8f70;margin-top:7px;letter-spacing:.5px"></div>
    </div></div>`;
  document.body.appendChild(el);
  dlg = { el, canvas: el.querySelector("canvas"), name: el.querySelector(".dlg-name"), text: el.querySelector(".dlg-text"), opts: el.querySelector(".dlg-opts"), foot: el.querySelector(".dlg-foot") };
  el.addEventListener("click", (e) => { if (!e.target.closest(".dlg-opt")) advanceDialog(); });
}
function openDialog(name, pages, options, npc) {
  if (!dlg) buildDialog();
  dialogOpen = true; convo = { pages: pages.slice(), page: 0, options: options || null };
  dlg.name.textContent = name; dlg.el.style.display = "block"; playSfx("door");
  drawNpcPortrait(dlg.canvas, npc); // live portrait of THIS npc's in-game model
  renderDialog();
}
function renderDialog() {
  dlg.text.textContent = convo.pages[convo.page] || "";
  const last = convo.page >= convo.pages.length - 1;
  if (last && convo.options) {
    dlg.opts.innerHTML = "";
    convo.options.forEach((o, i) => {
      const b = document.createElement("div"); b.className = "dlg-opt";
      b.innerHTML = `<span style="display:inline-block;width:18px;height:18px;line-height:18px;text-align:center;background:#3a3326;border:1px solid #6a5a38;border-radius:4px;font-size:11px;color:#e8c860;margin-right:8px">${i + 1}</span>${o.label}`;
      b.style.cssText = "padding:7px 10px;border-radius:6px;background:rgba(255,255,255,.05);border:1px solid transparent;font-size:14px;font-family:Georgia,serif;transition:background .1s,border-color .1s";
      b.onmouseenter = () => { b.style.background = "rgba(232,200,96,.14)"; b.style.borderColor = "#8a6a3a"; };
      b.onmouseleave = () => { b.style.background = "rgba(255,255,255,.05)"; b.style.borderColor = "transparent"; };
      b.onclick = (e) => { e.stopPropagation(); playSfx("door"); selectOption(o); };
      dlg.opts.appendChild(b);
    });
    dlg.opts.style.display = "flex"; dlg.foot.textContent = "pick an answer — or press 1-" + convo.options.length;
  } else {
    dlg.opts.style.display = "none";
    dlg.foot.textContent = last && !convo.options ? "click / Space to close ▾" : "click / Space to continue ▾";
  }
}
function advanceDialog() {
  if (!convo) return;
  if (convo.page < convo.pages.length - 1) { convo.page++; renderDialog(); return; }
  if (convo.options) return;     // options are showing — wait for a choice
  closeDialog();
}
function selectOption(o) {
  if (o.act) { closeDialog(); o.act(); return; }                                   // option runs an action (e.g. open the prayer menu) then closes
  if (o.reply) { convo.pages = o.reply.slice(); convo.page = 0; renderDialog(); } // reply, then options return
  else closeDialog();
}
function closeDialog() { dialogOpen = false; convo = null; if (dlg) dlg.el.style.display = "none"; }
const ROLE_TEACH = {
  farming:     ["Till the soil, tuck a seed in, and give it water — the valley does the rest. Harvest when it stands tall and ripe.", "Crops keep you fed on the road, and the market pays honest coin for a good harvest. Higher Farming unlocks rarer seeds at the shop."],
  woodcutting: ["Take the axe to a tree and put your back into it — the forest always grows back, given time.", "Logs sell well at the market, or keep them: a campfire for cooking, timber for a shack of your own."],
  mining:      ["Swing the pickaxe at the rocks — stone comes easy, but coal, iron and even gold hide in the deeper veins.", "A finer pickaxe bites faster. Ore is the lifeblood of the valley's economy — smart miners get rich."],
  fishing:     ["Stand at the water's edge, cast the rod, and wait. The river rewards patience, not haste.", "Raw fish is poor eating — cook your catch over a fire and it'll see you through a hard fight."],
  cooking:     ["Strike flint over wood for a campfire, then lay your raw fish or meat upon it.", "Mark me: cooked food heals twice what raw does, and in the wilds a full satchel of it is the line between life and a long walk back."],
};
const ROLE_GREET = {
  farming:     "Maren's the name, traveller. These fields have fed the valley since before the Elder's beard turned grey.",
  woodcutting: "Bjorn. The forest gives freely to those who respect the axe — and drops branches on those who don't.",
  mining:      "Doran, of the western crags. These hills sing to those who listen... with a pickaxe.",
  fishing:     "Wren. Every ripple on this water tells a story — most of them end in supper.",
  cooking:     "Pol, cook of this valley. An empty stomach has killed more adventurers than any dragon, mark my words.",
};
function talkToNpc() {
  const npc = currentNpc(); if (!npc) return;
  if (npc.role === "shop_store") { openShop(); return; }    // Shopkeeper inside the Store -> sell goods + buy seeds
  if (npc.role === "shop_armory") { openTrader(); return; } // Armourer -> weapons / armor / pickaxes
  if (npc.role === "shop_potions") { openPotions(); return; } // Potions Master -> apothecary (Strength / Regen)
  if (npc.role === "shop_bank") { openBank(); return; }     // Banker -> the vault
  if (npc.role === "priest") {                              // Priest by the altar -> blessing that restores prayer + opens the prayer menu
    net.sendPrayAltar();                                    // he stands beside the altar, so talking to him restores your prayer points (server verifies altar proximity; the 'recharge' reply flashes confirmation)
    playSfx("levelup");
    openDialog(npc.name, ["Peace be with you, traveller.", "Kneel at this altar and your devotion is restored — go forth, and let prayer steady your hand in the wilds."], [
      { label: "Show me my prayers.", act: openPrayers },
      { label: "Bless you, Father.", reply: null },
    ], npc);
    return;
  }
  if (npc.role === "tutor") {
    const step = TUTORIAL[quests.tutorialStep];
    const intro = ["Well met, traveller. I am Elder Rowan, keeper of Mytharus."];
    intro.push("Each trade has a teacher: seek Maren for farming, Bjorn for the axe, Doran for the pickaxe, Wren for the rod. They'll set you up.");
    if (step) intro.push(`Your next task: ${step.desc.split(" (")[0]}. See it done for ${step.gold} coins.`);
    openDialog(npc.name, intro, [
      { label: "Where do I find the teachers?", reply: ["Maren farms just south of here. Bjorn's lodge is east among the trees, Doran's hut west in the crags, and Wren's by the water.", "Visit each and they'll hand you the tools of their trade — free of charge, for a new face."] },
      { label: "How do I earn coin?", reply: ["Gather wood, stone, fish and crops, then sell them at the market by the fountain — or post an offer on the Grand Exchange and let another adventurer pay your price."] },
      { label: "Is the wilderness dangerous?", reply: ["Gravely. The four arms of the valley grow deadlier the further you walk — and in the far north, adventurers may raise blades against each other.", "Bank your coin before you wander, and carry cooked food. The dead keep no purses."] },
      { label: "Farewell.", reply: null },
    ], npc);
    return;
  }
  // skill teacher — hand over their tools on this visit, then teach
  const teach = ROLE_TEACH[npc.role] || ["..."];
  const intro = [ROLE_GREET[npc.role] || "Well met."];
  const gave = [];
  if (npc.tools) { for (const t of npc.tools) { if (giveTool(t)) gave.push((TOOLS.find((x) => x.id === t) || {}).lbl || t); ensureInHotbar(t); } buildHotbar(); updateHotbar(); } // place each tool on the bar (even already-owned ones not currently slotted)
  if (gave.length) { intro.push(`Here — take the ${gave.join(" + ")}. ${teach[0]}`); playSfx("coin"); flash(`Received: ${gave.join(", ")}`); }
  else intro.push(`Back again? ${teach[0]}`);
  if (npc.role === "farming") intro.push("That turnip seed will get you started — buy more seeds at the shop by the fountain.");
  if (questHook) questHook("meet", npc.name); // advance the onboarding "Visit <teacher>" step
  openDialog(npc.name, intro, [
    { label: `Teach me ${npc.role}.`, reply: teach },
    { label: "Farewell.", reply: null },
  ], npc);
}
function nearSpinner() { return !inside && world.spinner && Math.hypot(world.spinner.x - player.gx, world.spinner.y - player.gy) <= 1.8; }
function doSpin() { net.sendSpin(); } // server rolls the prize + enforces the 12h cooldown (net.onSpin shows the result)

// slash commands typed into chat
function handleCommand(text) {
  const parts = text.slice(1).split(/\s+/);
  const cmd = (parts[0] || "").toLowerCase();
  if (cmd === "who") {
    const names = [username, ...net.others().map((o) => o.name)].filter(Boolean);
    toast(`👥 Here (${names.length}): ${names.join(", ")}`);
  } else if (cmd === "help") {
    toast("Commands: /who · /online · /friends · /friend add|remove <name> · /dm <name> <msg> · /top · /shack · /pickup · /dismount · /sound");
  } else if (cmd === "pickup") {
    makeFire(); // toggles: picks up a campfire you're facing
  } else if (cmd === "shack" || cmd === "build") {
    makeShack();
  } else if (cmd === "dismount") {
    if (player.mount) dismount(); else toast("You're not mounted");
  } else if (cmd === "sound" || cmd === "mute") {
    toast(toggleMuted() ? "🔇 Sound off" : "🔊 Sound on");
  } else if (cmd === "top" || cmd === "leaderboard") {
    openLeaderboard();
  } else if (cmd === "online") {
    net.sendOnline();
  } else if (cmd === "friends") {
    net.sendFriend("list", "");
  } else if (cmd === "friend") {
    const op = (parts[1] || "").toLowerCase(), name = parts.slice(2).join(" ");
    if ((op === "add" || op === "remove") && name) net.sendFriend(op, name);
    else toast("Usage: /friend add <name> · /friend remove <name>");
  } else if (cmd === "dm" || cmd === "msg" || cmd === "w") {
    const name = parts[1], text = parts.slice(2).join(" ");
    if (name && text) net.sendDm(name, text);
    else toast("Usage: /dm <name> <message>");
  } else {
    toast(`Unknown command: /${cmd}`);
  }
}
chatInputEl.addEventListener("keydown", (e) => {
  e.stopPropagation();
  if (e.key === "Enter") {
    const text = chatInputEl.value.trim();
    if (text && text[0] === "/") handleCommand(text);
    else if (text) { net.sendChat(text); setBubble(username, text); }
    chatInputEl.value = "";
    chatInputEl.blur();
  } else if (e.key === "Escape") {
    chatInputEl.value = ""; chatInputEl.blur();
  }
});

// flag touch devices early so the on-screen controls appear
addEventListener("touchstart", () => document.body.classList.add("touch"), { once: true, passive: true });

// inventory panel
const invEl = document.getElementById("inventory");
const invBody = document.getElementById("inv-body");
let invSlots = []; // current backpack layout: slot index -> stack key (for drag-reorder)
let invCookMode = false; // backpack opened by tapping a campfire -> raw fish/meat get a COOK badge
// AI-generated (Imagen) item icons rendered as <img> (consumers interpolate ico into HTML)
const ITEM_IMG = (src, alt) => `<img src="${src}?v=78" alt="${String(alt || "").replace(/"/g, "")}" style="width:34px;height:34px;border-radius:5px;vertical-align:middle">`;
const CROP_ICO = {};
for (const _c of Object.keys(CROPS)) CROP_ICO[_c] = ITEM_IMG("img/crops/" + _c + ".png", (CROPS[_c] || {}).name || _c);
const SEED_ICO = ITEM_IMG("img/items/seed.png", "seed");
const WEAPON_IMG = (t) => ITEM_IMG("img/weapons/sword" + t + ".png?v=4", (WEAPONS[t - 1] || {}).name || "weapon"); // ?v=2: steel sword recoloured white
const ARMOR_TABLES = { helmet: HELMETS, body: BODIES, legs: LEGS };
const ARMOR_IMG = (slot, t) => ITEM_IMG("img/armor/" + slot + t + ".png?v=2", ((ARMOR_TABLES[slot] || [])[t - 1] || {}).name || slot); // helmet1/body2/legs3 etc. (?v=2 for the redesigned icons)
// Ore icons: transparent RS low-poly PNG (rembg, 128px) — replaces emoji color-circles in inventory
const ORE_ICO = { coal: ITEM_IMG("img/items/coal.png", "Coal"), iron: ITEM_IMG("img/items/iron.png", "Iron Ore"), gold: ITEM_IMG("img/items/gold.png", "Gold Ore"), stone: ITEM_IMG("img/items/stone.png", "Stone") };
const FISH_ICO = {}; for (const _f of Object.keys(FISH)) FISH_ICO[_f] = ITEM_IMG("img/fish/" + _f + ".png", (FISH[_f] || {}).name || _f); // AI voxel fish icons (replace the generic emoji)
// Pickaxe icons: per-tier transparent PNG (bronze/iron/steel) — pick=tier1, pick2=tier2, pick3=tier3
const PICK_IMG = (t) => ITEM_IMG("img/tools/pick" + (t > 1 ? t : "") + ".png?v=3", (PICKS[t - 1] || {}).name || "pickaxe"); // ?v=2: T-shaped tier-coloured picks
const MAT_COLOR = { wood: "#8a5e34", stone: "#9aa0a2", coal: "#26242a", iron: "#c87a38", gold: "#f2c844", berry: "#d23b32", meat: "#b5503e", flint: "#3a3f44", silk: "#e8e4d0", pelt: "#cfd8de", venom: "#7aa83a", ember: "#f08030", ankh: "#e8c33a", obsidian: "#2a2630" };
function invItem(ico, name, qty, kind, id) {
  const tag = kind ? ` data-kind="${kind}" data-id="${id}" data-key="${kind}:${id}" role="button" draggable="true"` : "";
  const eq = / ✓$/.test(name);                          // equipped marker -> show as a glow (name is hover-only now)
  const nm = String(name).replace(/"/g, "&quot;");
  // uniform square cell: icon centred, quantity as a corner badge, name only on hover (data-name -> CSS tooltip)
  return `<div class="inv-item bag${eq ? " equipped" : ""}${kind ? " clickable" : ""}"${tag} data-name="${nm}" title="${nm}"><div class="ii-ico">${ico}</div>${qty !== "" && qty != null ? `<div class="ii-qty">${qty}</div>` : ""}</div>`;
}
function renderInventory() {
  // ONE simple flat grid — no category sections (everything is an item; equipment drops on death)
  const TOOL_NM = { axe: "Axe", pick: "Bronze Pickaxe", rod: "Fishing Rod", hoe: "Hoe", can: "Watering Can", seed: "Seed Pouch" };
  const GC = ["#b87333", "#c8ccd0", "#9aa6b4"]; // bronze / iron / steel tints so the tiers are visually distinct
  const chip = (emoji, t) => `<span style="background:${GC[t - 1] || '#8a7a5a'};border-radius:4px;padding:0 2px;box-shadow:inset 0 0 0 1px rgba(0,0,0,.25)">${emoji}</span>`;
  const cell = (ico, name, qty, kind, id) => {
    let html = invItem(ico, name, qty, kind, id);
    { const sv = bagSellValue(kind, id); if (sv > 0) { html = html.replace('class="inv-item bag', `data-sell="1" title="Sell ${name} for 🪙${sv}" class="inv-item bag selling`); html = html.slice(0, html.lastIndexOf("</div>")) + `<div class="ii-sell">$${sv}</div></div>`; } } // store open: mark sellable items + show price (badge + hover tooltip)
    if (invCookMode && (kind === "fish" || (kind === "material" && id === "meat"))) { html = html.replace('class="inv-item bag', `title="Cook ${name}" class="inv-item bag selling`); html = html.slice(0, html.lastIndexOf("</div>")) + `<div class="ii-sell">COOK</div></div>`; } // fire tapped: mark the raw stacks (tap = cook one, the normal path)
    return { key: kind + ":" + id, html };
  };
  const stacks = []; // {key, html}
  // owned tools — draggable to the hotbar AND reorderable within the pack
  for (const id of ["axe", "rod", "hoe", "can"]) if (player.tools[id] && !hotbarSlots.includes(id)) // picks are per-tier (below); hide a tool that's already on the hotbar
    stacks.push({ key: "tool:" + id, html: `<div class="inv-item bag clickable${invPick === id ? " picked" : ""}" draggable="true" data-tool="${id}" data-key="tool:${id}" data-name="${TOOL_NM[id]}" title="${TOOL_NM[id]}"><div class="ii-ico"><img src="${TOOL_ICONS[id] || ""}" width="28" height="28" style="border-radius:5px"></div></div>` });
  // ---- worn-equipment slots (RuneScape-style): the equipped weapon + armor; tap a filled slot to unequip ----
  const eqSlot = (kind, label, tier, arr, emoji) => {
    const g = tier > 0 && arr[tier - 1];
    const eqIco = g ? gearIco(kind, tier) : `<span class="eq-ph">${emoji}</span>`;
    return `<div class="eq-slot${g ? " filled clickable" : ""}"${g ? ` data-kind="${kind}" data-id="${tier}" role="button" title="${arr[tier - 1].name} — tap to unequip"` : ` title="Empty ${label} slot — tap a ${label} in your pack to wear it"`}><div class="eq-ico">${eqIco}</div></div>`;
  };
  const equipHtml = `<div class="inv-section-title">Armour</div><div class="equip-slots">${eqSlot("helmet", "helmet", player.helmetTier, HELMETS, "⛑️")}${eqSlot("body", "chestplate", player.bodyTier, BODIES, "🛡️")}${eqSlot("legs", "leggings", player.legsTier, LEGS, "👖")}</div>`; // weapons are wielded from the hotbar now, not an equip slot
  // owned-but-not-worn gear sits in the pack (the worn tier shows in the equipment slot above); tap to equip
  for (const t of (inv.weaponsOwned || [])) if (WEAPONS[t - 1] && !hotbarSlots.includes("weapon:" + t)) stacks.push(cell(WEAPON_IMG(t), WEAPONS[t - 1].name, "", "weapon", t)); // weapons live in the hotbar; hide one already placed
  for (const t of (inv.helmetsOwned || [])) if (HELMETS[t - 1] && player.helmetTier !== t) stacks.push(cell(ARMOR_IMG("helmet", t), HELMETS[t - 1].name, "", "helmet", t));
  for (const t of (inv.bodiesOwned || [])) if (BODIES[t - 1] && player.bodyTier !== t) stacks.push(cell(ARMOR_IMG("body", t), BODIES[t - 1].name, "", "body", t));
  for (const t of (inv.legsOwned || [])) if (LEGS[t - 1] && player.legsTier !== t) stacks.push(cell(ARMOR_IMG("legs", t), LEGS[t - 1].name, "", "legs", t));
  for (const t of (inv.picksOwned || [])) if (PICKS[t - 1] && !hotbarSlots.includes("pick:" + t)) stacks.push(cell(PICK_IMG(t), PICKS[t - 1].name, "", "pick", t)); // hide a pickaxe that's already on the hotbar
  for (const c of SEED_ORDER) if (inv.seeds[c] > 0 && !hotbarSlots.includes("seed:" + c)) stacks.push(cell(SEED_ICO, CROPS[c].name + " seed", inv.seeds[c], "seed", c)); // hide a seed that's already on the hotbar
  for (const c of SEED_ORDER) if (inv.produce[c] > 0) stacks.push(cell(CROP_ICO[c], CROPS[c].name, inv.produce[c], "produce", c));
  for (const f of Object.keys(FISH)) if (inv.fish[f] > 0) stacks.push(cell(FISH_ICO[f] || "🐟", FISH[f].name, inv.fish[f], "fish", f));
  if (inv.cookedFish) stacks.push(cell(MAT_META.cookedFish.ico, "Cooked Fish", inv.cookedFish, "cooked", "fish"));
  if (inv.cookedMeat) stacks.push(cell(MAT_META.cookedMeat.ico, "Cooked Meat", inv.cookedMeat, "cooked", "meat"));
  if (inv.wood) stacks.push(cell(MAT_META.wood.ico, "Wood", inv.wood, "material", "wood"));
  if (inv.stone) stacks.push(cell(MAT_META.stone.ico, "Stone", inv.stone, "material", "stone"));
  if (inv.coal) stacks.push(cell(MAT_META.coal.ico, "Coal", inv.coal, "material", "coal"));
  if (inv.iron) stacks.push(cell(MAT_META.iron.ico, "Iron Ore", inv.iron, "material", "iron"));
  if (inv.gold) stacks.push(cell(MAT_META.gold.ico, "Gold Ore", inv.gold, "material", "gold"));
  if (inv.flint) stacks.push(cell(MAT_META.flint.ico, "Flint", inv.flint, "material", "flint"));
  if (inv.berry) stacks.push(cell(MAT_META.berry.ico, "Berry", inv.berry, "material", "berry"));
  if (inv.meat) stacks.push(cell(MAT_META.meat.ico, "Raw Meat", inv.meat, "material", "meat"));
  if (inv.bones) stacks.push(cell(MAT_META.bones.ico, "Bones", inv.bones, "material", "bones"));
  if (inv.bond) stacks.push(cell(MAT_META.bond.ico, "Bond", inv.bond, "material", "bond"));
  if (inv.silk) stacks.push(cell(MAT_META.silk.ico, "Silk", inv.silk, "material", "silk"));
  if (inv.pelt) stacks.push(cell(MAT_META.pelt.ico, "Yeti Pelt", inv.pelt, "material", "pelt"));
  if (inv.venom) stacks.push(cell(MAT_META.venom.ico, "Venom Sac", inv.venom, "material", "venom"));
  if (inv.ember) stacks.push(cell(MAT_META.ember.ico, "Ember", inv.ember, "material", "ember"));
  if (inv.ankh) stacks.push(cell(MAT_META.ankh.ico, "Golden Ankh", inv.ankh, "material", "ankh"));
  if (inv.obsidian) stacks.push(cell(MAT_META.obsidian.ico, "Obsidian Shard", inv.obsidian, "material", "obsidian"));
  if (inv.strengthPotion) stacks.push(cell(MAT_META.strengthPotion.ico, "Strength Potion", inv.strengthPotion, "potion", "strength"));
  if (inv.regenPotion) stacks.push(cell(MAT_META.regenPotion.ico, "Regen Potion", inv.regenPotion, "potion", "regen"));
  if (inv.healthPotion) stacks.push(cell(MAT_META.healthPotion.ico, "Health Potion", inv.healthPotion, "potion", "health"));
  if (inv.speedPotion) stacks.push(cell(MAT_META.speedPotion.ico, "Speed Potion", inv.speedPotion, "potion", "speed"));
  if (inv.antifirePotion) stacks.push(cell(MAT_META.antifirePotion.ico, "Antifire Potion", inv.antifirePotion, "potion", "antifire"));
  // place each stack at its saved slot (server-stored, cosmetic positions); unplaced -> first free slot
  const order = inv.slotOrder || {}, slots = new Array(24).fill(null), overflow = [];
  for (const st of stacks) { const s = order[st.key]; if (Number.isInteger(s) && s >= 0 && s < 24 && slots[s] === null) slots[s] = st; else overflow.push(st); }
  for (const st of overflow) { let f = slots.indexOf(null); if (f < 0) { f = slots.length; slots.push(null); } slots[f] = st; }
  invSlots = slots.map((st) => st ? st.key : null);
  const grid = slots.map((st, i) => st ? st.html.replace('class="inv-item', `data-slot="${i}" class="inv-item`) : `<div class="inv-item bag empty-cell" data-slot="${i}"></div>`).join("");
  const coinHdr = `<div style="text-align:center;font-weight:700;font-size:15px;color:#f3c63a;text-shadow:0 1px 2px #000;padding:2px 0 6px" title="Coins — your money. Spent when you buy; bank them to keep them safe (carried coins drop on death in the wilderness).">${coinImg(inv.money || 0)} ${fmtGold(inv.money || 0)}</div>`; // carried coins only — bank balance shows in the Bank UI, not the backpack
  invBody.innerHTML = coinHdr + equipHtml + `<div class="inv-section-title">Backpack</div><div class="inv-grid">${grid}</div>`;
}
// eat food for energy, or equip seeds/materials
let lastEatAt = 0; // eat tick — mirrors the server's 1.5s econ_consume gate (food is no longer an instant HP pool)
function eat(amount, label) { // food now restores HEALTH (energy system removed)
  const now = performance.now();
  if (now - lastEatAt < 1500) { flash("You're still eating…"); return false; }
  if (player.health >= player.maxHealth) { flash("You're at full health"); return false; }
  lastEatAt = now;
  attackCd = Math.max(attackCd, 0.6); // eating takes your action this beat — the next swing waits (matches the server)
  player.health = Math.min(player.maxHealth, player.health + amount);
  updateHealth(); playSfx("eat"); flash(`Ate ${label} (+${amount} health)`);
  return true;
}
// eat one food from a hotbar slot (number key / tap) — same heal + econ_consume as eating from the backpack
function eatFromHotbar(slot) {
  const fd = foodDef(hotbarSlots[slot]);
  if (!fd) return;
  if (fd.count() <= 0) { flash(`No ${fd.label} left`); return; }
  if (eat(fd.heal, fd.label)) { econAct("econ_consume", { id: fd.consume }); updateHotbar(); if (invEl && !invEl.classList.contains("hidden")) renderInventory(); }
}
// drink one potion — SHARED by the backpack tap and the hotbar slot. Sends econ_drinkpotion (the
// server owns the real effect); the buff timers here only drive the on-screen indicators, and the
// count decrements optimistically (the econ snapshot confirms within a frame).
function drinkPotion(which) {
  const item = POTION_ITEMS[which];
  if (!item) return false;
  const pd = potionDef("potion:" + which);
  if (!(inv[item] > 0)) { flash(`No ${pd.label} left`); return false; }
  if (which === "health" && Date.now() < healthDrinkCd) return false; // health has a ~1s drink gate (mirrors the server)
  econAct("econ_drinkpotion", { which });
  inv[item]--; // optimistic — the authoritative snapshot corrects any drift
  if (which === "strength") { buffStrengthUntil = Date.now() + 60000; flash("Drank Strength Potion · +25% damage 60s 💪"); }
  else if (which === "regen") { buffRegenUntil = Date.now() + 5000; flash("Drank Regen Potion · regenerating ❤️"); }
  else if (which === "health") { healthDrinkCd = Date.now() + 1000; flash("Drank Health Potion · +50 HP ❤️"); } // server applies +50 HP (synced back within a frame)
  else if (which === "speed") { buffSpeedUntil = Date.now() + 30000; flash("Drank Speed Potion · +40% speed 30s 💨"); }
  else if (which === "antifire") { buffAntifireUntil = Date.now() + 60000; flash("Drank Antifire Potion · fire damage halved 60s 🔥"); } // server enforces the real halving vs demon/dragon/imp/obsidian
  playSfx("coin");
  return true;
}
// drink one potion from a hotbar slot (number key / tap) — same econ_drinkpotion as the backpack
function drinkFromHotbar(slot) {
  const pd = potionDef(hotbarSlots[slot]);
  if (!pd) return;
  if (drinkPotion(pd.which)) { updateHotbar(); if (invEl && !invEl.classList.contains("hidden")) renderInventory(); }
}
function equipInventory(kind, id) {
  if (kind === "pick") { // pickaxe: add THIS tier to the hotbar + HOLD it (held tier = the mining boost; picks are NOT gear-toggled)
    const tier = +id; if (!PICKS[tier - 1]) return;
    player.tools.pick = true;
    const key = "pick:" + tier;
    if (!hotbarSlots.includes(key)) { const fe = hotbarSlots.indexOf(null); if (fe >= 0) { hotbarSlots[fe] = key; saveHotbarSlots(); } }
    buildHotbar();
    const ps = hotbarSlots.indexOf(key);
    if (ps >= 0) selectSlot(ps); else { player.equip = { kind: "tool", tool: "pick", tier }; updateHotbar(); } // bar full: still hold it
    flash(`Holding ${PICKS[tier - 1].name}`); renderInventory(); toggleInventory(false); return;
  }
  if (kind === "weapon") { // weapons are wielded from the HOTBAR now: add this tier + hold it
    const tier = +id; if (!WEAPONS[tier - 1]) return;
    const key = "weapon:" + tier;
    if (!hotbarSlots.includes(key)) { const fe = hotbarSlots.indexOf(null); if (fe >= 0) { hotbarSlots[fe] = key; saveHotbarSlots(); buildHotbar(); } }
    const ws = hotbarSlots.indexOf(key);
    if (ws >= 0) selectSlot(ws); else { if (equippedTier("weapon") !== tier) econAct("econ_equipgear", { kind: "weapon", idx: tier - 1 }); player.weaponTier = tier; player.equip = { kind: "tool", tool: "hand" }; updateHotbar(); } // bar full: still wield it
    flash(`Wielding ${WEAPONS[tier - 1].name}`); renderInventory(); toggleInventory(false); return;
  }
  if (GEAR_KINDS[kind] || kind === "armor") { // tap ARMOUR in the backpack to equip/unequip (works on mobile)
    const tier = +id, cur = equippedTier(kind);
    const next = cur === tier ? 0 : tier;
    econAct("econ_equipgear", { kind, idx: tier - 1 }); // the snapshot flips the worn tier
    flash(next ? `Equipped ${gearTable(kind)[tier - 1].name}` : `Unequipped ${gearTable(kind)[tier - 1].name}`);
    renderInventory(); return;
  }
  if (kind === "seed") { // tap a seed -> drop it on the hotbar (if room) and select it; that crop becomes the active plant
    inv.selectedSeed = id;
    ensureSeedInHotbar(id);
    const slot = hotbarSlots.indexOf("seed:" + id);
    if (slot >= 0) selectSlot(slot);
    else { selectedSlot = -1; selectedTool = TOOLS.findIndex((t) => t.id === "seed"); player.equip = { kind: "tool", tool: "seed" }; updateHotbar(); } // bar full: still set the active seed
    flash(`Equipped ${CROPS[id].name} seeds`);
    toggleInventory(false); return;
  }
  if (kind === "material" && (id === "wood" || id === "stone" || id === "flint")) {
    player.equip = { kind: "item", color: MAT_COLOR[id], label: id };
    flash(`Holding ${id}`); toggleInventory(false); return;
  }
  // ---- food: raw fish/meat must be cooked at a campfire; veg/berries eat raw ----
  if (kind === "fish" && inv.fish[id] > 0) {
    if (!nearFire()) flash("Raw — cook it at a campfire outdoors, or a stove indoors");
    else { econAct("econ_cook", { id: "f_" + id }); playSfx("cook"); floatText(player.gx, player.gy, "+1 cooked fish", "#f0b35a"); spawnParticles(player.gx, player.gy, "#e8902a", 4, 10); if (questHook) questHook("cook", {}); }
  } else if (kind === "material" && id === "meat" && inv.meat > 0) {
    if (!nearFire()) flash("Raw meat — cook it at a campfire or a stove");
    else { econAct("econ_cook", { id: "meat" }); floatText(player.gx, player.gy, "+1 cooked meat", "#f0b35a"); spawnParticles(player.gx, player.gy, "#e8902a", 4, 10); if (questHook) questHook("cook", {}); }
  } else if (kind === "cooked") {
    if (id === "fish" && inv.cookedFish > 0) { if (eat(42, "cooked fish")) econAct("econ_consume", { id: "cookedFish" }); }
    else if (id === "meat" && inv.cookedMeat > 0) { if (eat(48, "cooked meat")) econAct("econ_consume", { id: "cookedMeat" }); }
  } else if (kind === "produce" && inv.produce[id] > 0) { if (eat(22, CROPS[id].name)) econAct("econ_consume", { id: "p_" + id }); }
  else if (kind === "material" && id === "berry" && inv.berry > 0) { if (eat(12, "berry")) econAct("econ_consume", { id: "berry" }); }
  else if (kind === "material" && id === "bones" && inv.bones > 0) { econAct("econ_bury", {}); flash("Buried bones · +15 Prayer XP 🙏"); playSfx("coin"); floatText(player.gx, player.gy, "+15 Prayer XP", "#cfe0ff"); }
  else if (kind === "potion") { drinkPotion(id); updateHotbar(); } // shared with the hotbar quick-drink (drinkFromHotbar)
  renderInventory();
}
let invOpenedAt = 0;
function toggleInventory(force) {
  const show = force !== undefined ? force : invEl.classList.contains("hidden");
  if (show) { renderInventory(); invEl.classList.remove("hidden"); invOpenedAt = performance.now(); }
  else { invEl.classList.add("hidden"); invCookMode = false; } // closing always leaves cook mode
}
document.getElementById("inv-btn").addEventListener("click", (e) => { e.stopPropagation(); toggleInventory(); });
document.getElementById("logout-btn").addEventListener("click", () => { net.leave(); saveGame(); clearAuth(); location.reload(); });

// ---------------- player marketplace (online, server-authoritative) ----------------
// Item ids: produce = "p_<crop>", fish = "f_<fish>", else a material id. These map
// the local backpack to the server's tradeable-item vocabulary.
const TRADE_MATS = ["wood", "stone", "flint", "berry", "meat", "cookedFish", "cookedMeat", "silk", "pelt", "venom", "ember", "ankh", "obsidian"];
// CENTRAL item-icon registry: every material -> the SAME voxel PNG, used by inventory, GE, shop + hotbar (via itemMeta).
const MAT_IMG = (id, name) => ITEM_IMG("img/items/" + id + ".png", name);
// glossy color-swatch icon for drop items that don't have a rendered PNG yet
const MAT_DOT = (color) => `<span style="display:inline-block;width:26px;height:26px;border-radius:50%;background:${color};box-shadow:inset -4px -5px 8px rgba(0,0,0,.4),inset 3px 4px 6px rgba(255,255,255,.28),0 0 0 1px rgba(0,0,0,.35);vertical-align:middle"></span>`;
const MAT_META = {
  wood: { ico: MAT_IMG("wood", "Wood"), name: "Wood" }, stone: { ico: MAT_IMG("stone", "Stone"), name: "Stone" },
  coal: { ico: MAT_IMG("coal", "Coal"), name: "Coal" }, iron: { ico: MAT_IMG("iron", "Iron Ore"), name: "Iron Ore" },
  gold: { ico: MAT_IMG("gold", "Gold Ore"), name: "Gold Ore" }, flint: { ico: MAT_IMG("flint", "Flint"), name: "Flint" },
  berry: { ico: MAT_IMG("berry", "Berry"), name: "Berry" }, meat: { ico: MAT_IMG("meat", "Raw Meat"), name: "Raw Meat" },
  cookedFish: { ico: MAT_IMG("cookedFish", "Cooked Fish"), name: "Cooked Fish" }, cookedMeat: { ico: MAT_IMG("cookedMeat", "Cooked Meat"), name: "Cooked Meat" },
  bones: { ico: MAT_IMG("bones", "Bones"), name: "Bones" }, bond: { ico: MAT_IMG("bond", "Bond"), name: "Bond" },
  strengthPotion: { ico: MAT_IMG("strengthPotion", "Strength Potion"), name: "Strength Potion" }, regenPotion: { ico: MAT_IMG("regenPotion", "Regen Potion"), name: "Regen Potion" },
  healthPotion: { ico: MAT_IMG("healthPotion", "Health Potion"), name: "Health Potion" }, speedPotion: { ico: MAT_IMG("speedPotion", "Speed Potion"), name: "Speed Potion" },
  antifirePotion: { ico: MAT_IMG("antifirePotion", "Antifire Potion"), name: "Antifire Potion" }, // crafted at the Potions Master (2 ember + 1 venom + 🪙80)
  // mob-drop items — low-poly PNGs (placeholders from scripts/gen-item-placeholders.py; rerun scripts/gen-item-icons.py with Vertex access for AI renders)
  silk: { ico: MAT_IMG("silk", "Silk"), name: "Silk" }, pelt: { ico: MAT_IMG("pelt", "Yeti Pelt"), name: "Yeti Pelt" },
  venom: { ico: MAT_IMG("venom", "Venom Sac"), name: "Venom Sac" }, ember: { ico: MAT_IMG("ember", "Ember"), name: "Ember" },
  ankh: { ico: MAT_IMG("ankh", "Golden Ankh"), name: "Golden Ankh" }, obsidian: { ico: MAT_IMG("obsidian", "Obsidian Shard"), name: "Obsidian Shard" },
};
function itemMeta(id) {
  id = String(id);
  if (id.startsWith("p_")) { const c = id.slice(2); return { ico: CROP_ICO[c] || "🌱", name: (CROPS[c] || {}).name || c }; }
  if (id.startsWith("f_")) { const f = id.slice(2); return { ico: FISH_ICO[f] || "🐟", name: (FISH[f] || {}).name || f }; }
  if (id.startsWith("s_")) { const c = id.slice(2); return { ico: SEED_ICO, name: ((CROPS[c] || {}).name || c) + " seed" }; }
  return MAT_META[id] || { ico: "📦", name: id };
}
function itemCount(id) {
  id = String(id);
  if (id.startsWith("p_")) return inv.produce[id.slice(2)] || 0;
  if (id.startsWith("f_")) return inv.fish[id.slice(2)] || 0;
  if (id.startsWith("s_")) return inv.seeds[id.slice(2)] || 0;
  return inv[id] || 0;
}
function myTradeables() {
  const out = [];
  for (const c of SEED_ORDER) if (inv.produce[c] > 0) out.push("p_" + c);
  for (const f of Object.keys(FISH)) if (inv.fish[f] > 0) out.push("f_" + f);
  for (const mt of TRADE_MATS) if (inv[mt] > 0) out.push(mt);
  return out;
}

const marketEl = document.getElementById("market");
const marketBody = document.getElementById("market-body");
const marketCoinsEl = document.getElementById("market-coins");
// ---------------- Grand Exchange (order-matching; reuses the #market panel) ----------------
let geItem = "bond", geBook = null, geMine = { orders: [], box: { coins: 0, items: {} } }, geTab = "mine", geSide = "buy";
const GE_SLOTS = 10;
const myKey = () => (username || "").toLowerCase();
const GE_ITEMS = ["bond", "wood", "stone", "coal", "iron", "gold", "flint", "berry", "meat", "cookedFish", "cookedMeat", "silk", "pelt", "venom", "ember", "ankh", "obsidian", ...SEED_ORDER.map((c) => "p_" + c), ...Object.keys(FISH).map((f) => "f_" + f)];
// marketplace grid state (browse ALL items, no dropdown): nav = a category id | "orders" | "detail"
let geNav = "produce", geBackCat = "produce", gePrices = {}, geSearch = "";
let gePricesLoaded = false; // false until the first ge_prices packet — cards show "…" (loading) instead of "—" (no orders)
const GE_CATS = [
  { id: "produce",    label: "Produce",    ico: "🌾", type: "Crop",     match: (it) => it.startsWith("p_") },
  { id: "materials",  label: "Materials",  ico: "⛏️", type: "Material", match: (it) => ["wood", "stone", "coal", "iron", "gold", "flint", "bond"].includes(it) },
  { id: "provisions", label: "Provisions", ico: "🍗", type: "Food",     match: (it) => ["berry", "meat", "cookedFish", "cookedMeat"].includes(it) },
  { id: "fish",       label: "Fish",       ico: "🐟", type: "Fish",     match: (it) => it.startsWith("f_") },
];
const geCatOf = (it) => (GE_CATS.find((c) => c.match(it)) || GE_CATS[0]); // which category an item belongs to
function coinGraphic(n) { // RS-style: the pile grows with the amount (low-poly Imagen renders)
  n = Number(n) || 0;
  if (n >= 1e6) return "img/ui/coins-heap.png?v=3";
  if (n >= 1e5) return "img/ui/coins-stack.png?v=3";
  if (n >= 1000) return "img/ui/coins-pile.png?v=3";
  if (n >= 100) return "img/ui/coins-few.png?v=3";
  return "img/ui/coin.png?v=3";
}
function fmtGold(n) { // 999 -> "999", 1500 -> "1.5k", 1_100_000 -> "1.1m"
  n = Math.round(Number(n) || 0);
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "m";
  if (n >= 1000) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return String(n);
}
const geFmt = fmtGold; // GE prices share the same k/m formatting
function refreshMarketCoins() {
  const c = net.selfCoins();
  marketCoinsEl.innerHTML = coinImg(typeof c === "number" ? c : 0) + " " + fmtGold(typeof c === "number" ? c : 0);
}
function geBoxHas() { const b = geMine.box || {}; return (b.coins | 0) > 0 || Object.keys(b.items || {}).some((k) => b.items[k] > 0); }
function geSyncTotal() { // live total = qty × price + INLINE affordability check (red + disabled Confirm, not a post-hoc toast)
  const q = Math.floor(Number((marketBody.querySelector("#ge-qty") || {}).value) || 0);
  const pr = Math.floor(Number((marketBody.querySelector("#ge-price") || {}).value) || 0);
  const t = marketBody.querySelector("#ge-total"), c = marketBody.querySelector(".ge-confirm");
  if (!t) return;
  const total = q * pr, coins = net.selfCoins() || 0;
  let warn = "";
  if (geSide === "buy" && total > coins) warn = `not enough coins — you have ${COIN}${fmtGold(coins)}`;
  else if (geSide === "sell" && q > itemCount(geItem)) warn = `you only have ${itemCount(geItem)}`;
  const incomplete = q < 1 || pr < 1; // don't shout while the form is still empty — just keep Confirm off
  t.innerHTML = "Total: " + COIN + total.toLocaleString() + (warn ? ` <span class="ge-warn">· ${warn}</span>` : "");
  t.classList.toggle("bad", !!warn);
  if (c) c.disabled = !!warn || incomplete;
}
function geSideBar() { // left rail: category browse + My Orders (real <button>s: keyboard-focusable, screen-reader friendly)
  return `<div class="ge-side">
    <div class="ge-sh">Browse</div>
    ${GE_CATS.map((c) => `<button class="ge-cat${geNav === c.id ? " on" : ""}" data-nav="${c.id}"><span class="ge-ci">${c.ico}</span>${c.label}</button>`).join("")}
    <div class="ge-sh" style="margin-top:14px">Trade</div>
    <button class="ge-cat${geNav === "orders" ? " on" : ""}" data-nav="orders"><span class="ge-ci">📋</span>My Orders${geBoxHas() ? ` <span class="ge-badge">●</span>` : ""}</button>
    ${(mythCfg && mythCfg.enabled) ? `<button class="ge-cat${geNav === "myth" ? " on" : ""}" data-nav="myth"><span class="ge-ci"><img src="img/ui/myth.png?v=1" alt="" style="width:18px;height:18px;vertical-align:middle"></span>MYTH Market</button>` : ""}
  </div>`;
}
function geGridHtml(catId) { // a category's items as a card grid (icon, guide price, best buy/sell, BUY/SELL)
  const cat = GE_CATS.find((c) => c.id === catId) || GE_CATS[0];
  const q = geSearch.trim().toLowerCase();
  const items = GE_ITEMS.filter(cat.match).filter((it) => !q || itemMeta(it).name.toLowerCase().includes(q));
  const cards = items.map((it) => {
    const p = gePrices[it] || {};
    return `<div class="ge-card" data-item="${it}">
      <div class="ge-ico">${itemMeta(it).ico}</div>
      <div class="ge-nm">${itemMeta(it).name}</div><div class="ge-ty">${cat.type}</div>
      <div class="ge-bs"><span>Buy <b>${p.buy ? geFmt(p.buy) : (gePricesLoaded ? "—" : "…")}</b></span><span>Sell <b>${p.sell ? geFmt(p.sell) : (gePricesLoaded ? "—" : "…")}</b></span></div>
      <div class="ge-acts"><button class="ge-cbuy" data-item="${it}" data-cside="buy">BUY</button><button class="ge-csell" data-item="${it}" data-cside="sell">SELL</button></div>
    </div>`;
  }).join("");
  return `<div class="ge-bar"><input id="ge-search" class="ge-search" placeholder="Search ${cat.label.toLowerCase()}…" value="${geSearch.replace(/"/g, "&quot;")}"><span class="ge-count">${items.length} items</span></div>
    <div class="ge-grid">${cards || `<div class="inv-empty">No items here.</div>`}</div>`;
}
function geDetailHtml() { // an item's order book + the buy/sell offer form (was the dropdown screen)
  const b = geBook && geBook.item === geItem ? geBook : null, guide = (b && b.guide) || 0;
  const sideBtn = (s, lbl) => `<button class="mk-act${geSide === s ? " on" : ""}" data-side="${s}">${lbl}</button>`;
  const step = (a, v, lbl) => `<button class="ge-step" data-${a}="${v}">${lbl}</button>`;
  const obRow = (label, list, col) => (list && list.length)
    ? `<div class="mk-sub" style="display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin:2px 0"><span style="color:${col}">${label}</span> ${list.slice(0, 4).map((o) => `<button class="ge-step" data-p="${o.price}" title="Match at ${fmtGold(o.price)} each — ${geFmt(o.qty)} available" style="display:inline-flex;align-items:center;gap:3px;font-size:11px">${COIN}<b>${fmtGold(o.price)}</b><span style="opacity:.55">×${geFmt(o.qty)}</span></button>`).join("")}</div>`
    : `<div class="mk-sub" style="margin:1px 0;opacity:.55">${label} — none yet</div>`;
  const lastT = (b && b.trades && b.trades.length) ? `<div class="mk-sub" style="opacity:.7;margin-top:3px">recently sold: ${b.trades.slice(0, 5).map((t) => COIN + geFmt(t.price)).join(", ")}</div>` : "";
  const bookHtml = b
    ? `<div class="ge-book"><div class="mk-sub ge-book-hd">📊 Live market — tap a price to match</div>${obRow("Sellers want", b.sells, "#e08a6a")}${obRow("Buyers offer", b.buys, "#6fd06f")}${lastT}</div>`
    : `<div class="ge-book"><div class="mk-sub" style="opacity:.6">📊 Loading the order book…</div></div>`; // book not fetched yet ≠ empty book
  // bond: the MYTH market is its OWN tab (single path — the old in-detail Gold/MYTH toggle duplicated it); link across
  const mythLink = (geItem === "bond" && mythCfg && mythCfg.enabled) ? `<button class="mk-act" data-nav="myth" style="margin-left:8px" title="Trade bonds for MYTH">${MYTH_ICO} MYTH Market ›</button>` : "";
  return `<div class="ge-detail">
    <div class="ge-dhead"><button class="mk-act" data-act="back" aria-label="Back to ${geBackCat}">‹ Back</button><span class="ii-ico">${itemMeta(geItem).ico}</span><b style="font-size:16px;color:var(--ui-text)">${itemMeta(geItem).name}</b><span class="mk-sub" style="margin-left:auto">guide ${guide ? COIN + geFmt(guide) : "—"}</span>${mythLink}</div>
    <div class="ge-sides">${sideBtn("buy", "Buy")}${sideBtn("sell", "Sell")}</div>
    <div class="mk-sub" style="margin-bottom:3px">Quantity${geSide === "sell" ? ` — you have ${itemCount(geItem)}` : ""}</div>
    <div class="ge-frow"><input id="ge-qty" type="number" min="${geSide === "sell" ? 0 : 1}" value="${geSide === "sell" ? itemCount(geItem) : 1}" style="width:74px">${step("q", "1", "1")}${step("q", "10", "10")}${step("q", "100", "100")}${step("q", "max", "Max")}</div>
    <div class="mk-sub" style="margin-bottom:3px">Price per item${guide ? ` · <span style="color:#f3c63a">guide ${COIN}${geFmt(guide)}</span>` : ""}</div>
    <div class="ge-frow"><input id="ge-price" type="number" min="1" value="${guide || ""}" placeholder="price" style="width:90px">${step("p", "guide", "Guide")}${step("p", "-5", "−5%")}${step("p", "5", "+5%")}</div>
    ${bookHtml}
    <div id="ge-total" class="ge-total">Total: ${COIN}${(guide || 0).toLocaleString()}</div>
    <button class="mk-act ge-confirm ${geSide}" data-act="confirm">Confirm ${geSide === "buy" ? "Buy" : "Sell"} offer</button>
  </div>`;
}
function geMineHtml() { // My Offers — coin offers + MYTH bond listings SHARE the GE_SLOTS slots + collection box
  const orders = geMine.orders || [], myth = mythMine || [];
  const items = [...orders.map((o) => ({ coin: o })), ...myth.map((l) => ({ myth: l }))];
  let slots = "";
  for (const it of items) {
    if (it.coin) {
      const o = it.coin, pct = o.qty ? Math.round((1 - o.remaining / o.qty) * 100) : 0;
      slots += `<div class="ge-slot"><div style="display:flex;align-items:center;gap:6px"><span class="ii-ico">${itemMeta(o.item).ico}</span><div style="font-size:12px;line-height:1.3"><b style="color:${o.side === "buy" ? "#6fd06f" : "#e08a6a"}">${o.side === "buy" ? "Buy" : "Sell"}</b> ${itemMeta(o.item).name}<br><span class="mk-sub">×${o.remaining}/${o.qty} @ ${COIN}${o.price}</span></div></div><div class="ge-fill" title="${pct}% filled"><i style="width:${pct}%"></i></div><button class="mk-act danger ge-x" data-act="cancel" data-id="${o.id}" aria-label="Cancel this offer">✕</button></div>`;
    } else if (it.myth) {
      const l = it.myth, price = mythUnitsToStr(l.priceUnits);
      slots += `<div class="ge-slot"><div style="display:flex;align-items:center;gap:6px"><span class="ii-ico">${itemMeta("bond").ico}</span><div style="font-size:12px;line-height:1.3"><b style="color:#c9a0ff">${MYTH_ICO} MYTH</b> Sell ${l.qty}× Bond<br><span class="mk-sub">${price} MYTH${l.reserved ? " · selling…" : ""}</span></div></div><button class="mk-act danger ge-x" data-myth="cancel" data-id="${l.id}"${l.reserved ? ' disabled title="A buyer is paying — can\'t cancel mid-settlement"' : ' aria-label="Cancel this listing"'}>✕</button></div>`;
    }
  }
  for (let i = items.length; i < GE_SLOTS; i++) slots += `<div class="ge-slot empty" data-act="new"><span style="font-size:20px">＋</span><span class="mk-sub">New offer</span></div>`; // show EVERY free slot as its own box (all slots visible at once)
  const box = geMine.box || { coins: 0, items: {} };
  const chips = [];
  if ((box.coins | 0) > 0) chips.push(`<span class="ge-chip">${coinImg(box.coins)} ${fmtGold(box.coins)}</span>`);
  for (const k of Object.keys(box.items || {})) if (box.items[k] > 0) chips.push(`<span class="ge-chip"><span class="ii-ico">${itemMeta(k).ico}</span> ${box.items[k]}× ${itemMeta(k).name}</span>`);
  return `<div class="mk-sub" style="text-align:center;margin-bottom:6px">Your offers — ${items.length}/${GE_SLOTS} slots</div>
    <div class="ge-slots">${slots}</div>
    <div class="inv-section-title">Collection Box</div><div class="mk-row"><div class="mk-info">${chips.length ? `<span class="ge-boxchips">${chips.join("")}</span>` : "empty"}</div>${geBoxHas() ? `<button class="mk-act" data-act="collect">Collect all</button>` : ""}</div>`;
}
function renderMarket() { // Grand Exchange — browse ALL items as a grid; tap one for its order book
  refreshMarketCoins();
  const badge = document.getElementById("ge-title-badge"); if (badge) badge.classList.toggle("hidden", !geBoxHas()); // header ● — visible even when the mobile chip bar is scrolled away
  if (!net.connected) { marketBody.innerHTML = `<div class="inv-empty">Reconnecting to the server…</div>`; return; } // connection-status guard (play is paused while disconnected)
  const main = geNav === "orders" ? geMineHtml() : geNav === "myth" ? ('<div class="inv-section-title" style="margin-top:0">Bond ⇄ MYTH</div>' + mythMarketHtml()) : geNav === "detail" ? geDetailHtml() : geGridHtml(geNav);
  marketBody.innerHTML = `<div class="ge-wrap">${geSideBar()}<div class="ge-main">${main}</div></div>`;
  if (geNav === "detail") geSyncTotal();
  // phones: the sidebar is a horizontal chip bar — keep the ACTIVE chip scrolled into view so nav never hides
  if (matchMedia("(max-width: 620px)").matches) { const on = marketBody.querySelector(".ge-side .ge-cat.on"); if (on && on.scrollIntoView) try { on.scrollIntoView({ inline: "nearest", block: "nearest" }); } catch (_) {} }
}
function geFilterGrid() { // live search without re-render (keeps input focus)
  const q = geSearch.trim().toLowerCase(); let vis = 0;
  marketBody.querySelectorAll(".ge-card").forEach((c) => { const m = !q || itemMeta(c.dataset.item).name.toLowerCase().includes(q); c.style.display = m ? "" : "none"; if (m) vis++; });
  const cnt = marketBody.querySelector(".ge-count"); if (cnt) cnt.textContent = vis + " items";
}
function geSwitchTab(tab) { geTab = tab; document.querySelectorAll(".mk-tab").forEach((x) => x.classList.toggle("sel", x.dataset.tab === tab)); if (tab === "ex") net.sendGeQuery(geItem); else net.sendGeMine(); renderMarket(); }
function openMarket() {
  if (!net.connected) { toast("🏪 Reconnecting to the server…"); return; } // connection-status guard
  geNav = "produce"; geBackCat = "produce"; geSearch = "";
  net.sendGePrices(GE_ITEMS); net.sendGeMine(); net.sendMythConfig(); // also learn whether the bond<->MYTH market is live
  renderMarket(); marketEl.classList.remove("hidden");
}
function closeMarket() { marketEl.classList.add("hidden"); }
document.getElementById("market-btn").addEventListener("click", (e) => { e.stopPropagation(); if (marketEl.classList.contains("hidden")) openMarket(); else closeMarket(); });
document.getElementById("market-close").addEventListener("click", closeMarket);
marketEl.addEventListener("click", (e) => { if (e.target === marketEl) closeMarket(); });
addEventListener("keydown", (e) => { // Escape closes whichever trade panel is open (parity with chat/wardrobe)
  if (e.key !== "Escape" || document.activeElement === chatInputEl) return;
  if (!marketEl.classList.contains("hidden")) closeMarket();
  else if (!shopEl.classList.contains("hidden")) closeShop();
  else if (!traderEl.classList.contains("hidden")) closeTrader();
  else if (!bankEl.classList.contains("hidden")) closeBank();
});
marketBody.addEventListener("input", (e) => {
  if (!e.target) return;
  if (e.target.id === "ge-qty") { delete e.target.dataset.max; geSyncTotal(); } // manual qty edit turns "Max tracking" off
  else if (e.target.id === "ge-price") {
    // Max was qty = coins ÷ price — keep it TRUE when the price changes instead of going silently stale
    const qi = marketBody.querySelector("#ge-qty");
    if (qi && qi.dataset.max && geSide === "buy") { const pr = Math.floor(Number(e.target.value) || 1); qi.value = Math.max(1, Math.floor((net.selfCoins() || 0) / Math.max(1, pr))); }
    geSyncTotal();
  }
  else if (e.target.id === "ge-search") { geSearch = e.target.value; geFilterGrid(); }
});
marketBody.addEventListener("click", (e) => {
  const nav = e.target.closest("[data-nav]");
  if (nav) { geNav = nav.dataset.nav; if (geNav !== "orders" && geNav !== "detail" && geNav !== "myth") geBackCat = geNav; if (geNav === "orders") { net.sendGeMine(); net.sendMythListings(); } if (geNav === "myth") { net.sendMythConfig(); net.sendMythListings(); } renderMarket(); return; }
  if (geNav !== "detail") { // grid: tap a card (or its BUY/SELL) -> open that item's order-book detail
    const card = e.target.closest("[data-item]");
    if (card) { geItem = card.dataset.item; const cb = e.target.closest("[data-cside]"); geSide = cb ? cb.dataset.cside : "buy"; geNav = "detail"; net.sendGeQuery(geItem); renderMarket(); return; }
  }
  const back = e.target.closest("[data-act='back']"); if (back) { geNav = geBackCat || "produce"; renderMarket(); return; }
  // cancelling kills an escrowed offer — arm on the first tap ("Sure?"), act on the second (mis-tap protection)
  const cx = e.target.closest("[data-act='cancel'], [data-myth='cancel']");
  if (cx && !cx.dataset.armed) {
    cx.dataset.armed = "1"; cx.classList.add("armed"); const was = cx.textContent; cx.textContent = "Sure?";
    setTimeout(() => { if (cx.isConnected) { delete cx.dataset.armed; cx.classList.remove("armed"); cx.textContent = was; } }, 2500);
    return;
  }
  const mb = e.target.closest("[data-myth]"); if (mb) return onMythClick(e); // MYTH buy/sell/cancel (MYTH tab + My Orders slots)
  const sb = e.target.closest("[data-side]"); if (sb) { geSide = sb.dataset.side; renderMarket(); return; }
  const st = e.target.closest(".ge-step"); if (st) {
    const qi = marketBody.querySelector("#ge-qty"), pi = marketBody.querySelector("#ge-price");
    if (st.dataset.q != null) { let v = st.dataset.q; if (qi) delete qi.dataset.max; if (v === "max") { const pr = Math.floor(Number(pi && pi.value) || 1); v = geSide === "sell" ? itemCount(geItem) : Math.floor((net.selfCoins() || 0) / Math.max(1, pr)); if (qi && geSide === "buy") qi.dataset.max = "1"; } if (qi) qi.value = Math.max(1, v | 0); }
    else if (st.dataset.p != null) { const b = geBook && geBook.item === geItem ? geBook : null, guide = (b && b.guide) || 0, cur = Math.floor(Number(pi && pi.value) || 0); const np = st.dataset.p === "guide" ? (guide || cur || 1) : /^\d+$/.test(st.dataset.p) ? (Number(st.dataset.p) | 0) : Math.round(cur * (st.dataset.p === "-5" ? 0.95 : 1.05)); if (pi) pi.value = Math.max(1, np | 0); }
    geSyncTotal(); return;
  }
  const btn = e.target.closest(".mk-act, .ge-slot.empty"); if (!btn) return;
  const act = btn.dataset.act;
  if (act === "new") { geNav = geBackCat || "produce"; renderMarket(); }
  else if (act === "confirm") {
    const qty = Math.floor(Number((marketBody.querySelector("#ge-qty") || {}).value) || 0);
    const price = Math.floor(Number((marketBody.querySelector("#ge-price") || {}).value) || 0);
    if (qty < 1) { toast("Enter a quantity"); return; }
    if (price < 1) { toast("Enter a price each"); return; }
    if (((geMine.orders || []).length + (mythMine || []).length) >= GE_SLOTS) { toast("All " + GE_SLOTS + " GE slots are full"); return; }
    if (geSide === "sell" && itemCount(geItem) < qty) { toast("You don't have that many to sell"); return; }
    net.sendGeOffer(geSide, geItem, qty, price); geNav = "orders"; net.sendGeMine(); renderMarket();
  } else if (act === "cancel") { net.sendGeCancel(Number(btn.dataset.id)); }
  else if (act === "collect") { net.sendGeCollect(); }
});
// market network events
// Route an inventory change to the server: it validates + mutates the authoritative
// account and replies with an `econ` snapshot that refreshes the client mirror.
// Visual feedback at the call site runs immediately; the snapshot corrects any drift.
function econAct(type, payload) {
  net.sendEcon(type, payload || {});
}
// The server owns the inventory — apply its authoritative snapshot into the
// client mirror (the displayed `inv`) + equipped gear, then refresh any open UI.
// Skills are SERVER-AUTHORITATIVE — the econ snapshot is the source of truth. The first snapshot seeds
// silently; later snapshots fire a level-up toast on any increase.
let skillsSeeded = false;
function applyServerSkills(serverSkills) {
  // Skills start FRESH server-side (user 1611) — no localStorage import; the server snapshot is the only source.
  for (const s of SKILLS) {
    const sk = player.skills[s.id]; if (!sk) continue;
    const srv = serverSkills[s.id];
    const newXp = srv && typeof srv.xp === "number" ? srv.xp : 0;
    const before = skillLevel(sk.xp), after = skillLevel(newXp);
    sk.xp = newXp;
    if (skillsSeeded && after > before) { // not the initial login seed -> celebrate the level-up
      playSfx("levelup");
      toast(`⭐ ${s.name} reached level ${after}!`);
      floatText(player.gx, player.gy, `${s.name} Lv ${after}`, "#ffe14a");
      if (questHook) questHook("level", { skill: s.id, level: after });
    }
  }
  skillsSeeded = true;
  if (skillsEl && !skillsEl.classList.contains("hidden")) renderSkills(); // refresh the panel if it's open
}
let serverFarmKeys = new Set(); // surface tile indices the server says are tilled/cropped (so we can revert ones it drops)
function keyToIdx(k) { const [x, y] = String(k).split(",").map(Number); return (Number.isFinite(x) && Number.isFinite(y) && world.inBounds(x, y)) ? world.idx(x, y) : -1; }
function applyEconSnapshot(s) {
  if (!s) return;
  inv.money = s.coins | 0;
  inv.bankCoins = s.bankCoins | 0;
  if ("mount" in s) { const had = player.mount; player.mount = s.mount || null; if (player.mount && !had) { player.stats.mount = 1; checkBadges(); } } // mount is server-authoritative now
  if (s.skills) applyServerSkills(s.skills);
  if (s.quests) { // server-persisted quests are authoritative (survive death / new device); reconcile with local
    const sv = s.quests, before = quests.tutorialStep;
    quests.tutorialStep = Math.max(quests.tutorialStep | 0, sv.tutorialStep | 0);
    if (typeof sv.dailyDay === "number" && sv.dailyDay >= (quests.dailyDay | 0) && Array.isArray(sv.daily) && sv.daily.length) {
      quests.dailyDay = sv.dailyDay;
      quests.daily = sv.daily.map((d) => ({ event: d.id, target: d.need | 0, count: d.n | 0, done: !!d.done, gold: d.reward | 0, xp: 0, skill: "", label: d.label || "" }));
    }
    if (quests.tutorialStep !== before && quests.tutorialStep > (sv.tutorialStep | 0)) syncQuests(); // local was ahead -> push it up
    if (typeof updateTracker === "function") updateTracker();
    if (typeof renderQuests === "function" && questsEl && !questsEl.classList.contains("hidden")) renderQuests();
  }
  for (const c in inv.seeds) inv.seeds[c] = (s.seeds && s.seeds[c]) || 0;
  for (const c in inv.produce) inv.produce[c] = (s.produce && s.produce[c]) || 0;
  for (const f in inv.fish) inv.fish[f] = (s.fish && s.fish[f]) || 0;
  const it = s.items || {};
  inv.wood = it.wood || 0; inv.stone = it.stone || 0; inv.coal = it.coal || 0; inv.flint = it.flint || 0;
  inv.iron = it.iron || 0; inv.gold = it.gold || 0;
  inv.berry = it.berry || 0; inv.meat = it.meat || 0;
  inv.cookedFish = it.cookedFish || 0; inv.cookedMeat = it.cookedMeat || 0;
  inv.bones = it.bones || 0;
  inv.bond = it.bond || 0; // Bond (GE/MYTH tradeable) — was missing from the mirror, so itemCount("bond") always read 0
  inv.silk = it.silk || 0; inv.pelt = it.pelt || 0; inv.venom = it.venom || 0;
  inv.ember = it.ember || 0; inv.ankh = it.ankh || 0; inv.obsidian = it.obsidian || 0;
  inv.strengthPotion = it.strengthPotion || 0; inv.regenPotion = it.regenPotion || 0;
  inv.healthPotion = it.healthPotion || 0; inv.speedPotion = it.speedPotion || 0;
  inv.antifirePotion = it.antifirePotion || 0;
  inv.kills = (s && s.kills) || {}; inv.bestiaryClaims = (s && s.bestiaryClaims) || {}; // bestiary (feature B) — read-only mirrors; tolerate servers that don't send them yet
  inv.bank = s.bank || {};
  inv.slotOrder = s.slotOrder || {}; // cosmetic backpack positions (server-stored)
  inv.weaponsOwned = s.weaponsOwned || []; inv.picksOwned = s.picksOwned || [];
  inv.helmetsOwned = s.helmetsOwned || []; inv.bodiesOwned = s.bodiesOwned || []; inv.legsOwned = s.legsOwned || [];
  player.weaponTier = s.weaponTier | 0; player.pickTier = s.pickTier | 0;
  player.helmetTier = s.helmetTier | 0; player.bodyTier = s.bodyTier | 0; player.legsTier = s.legsTier | 0;
  // tools are SERVER-authoritative. FIRST snapshot only: keep the player's localStorage tools and
  // migrate them onto the account (one-time). After that the server's set wins — so a death-strip
  // actually empties the hotbar/backpack (the old per-snapshot re-grant kept undoing death drops).
  const serverTools = s.tools || {};
  const toolsBefore = Object.keys(player.tools).filter((k) => player.tools[k]).sort().join(",");
  if (!toolsMigrated) {
    toolsMigrated = true;
    const local = { ...player.tools };
    player.tools = { hand: true, ...serverTools };
    for (const id in local) if (local[id]) { player.tools[id] = true; if (id !== "hand" && !serverTools[id]) net.sendEcon("econ_tool", { id }); }
  } else {
    player.tools = { hand: true, ...serverTools };
  }
  if (player.pickTier > 0) player.tools.pick = true; // owning a shop pickaxe lets you mine
  if (Object.keys(player.tools).filter((k) => player.tools[k]).sort().join(",") !== toolsBefore) buildHotbar();
  // FARMING (server-authoritative): rebuild the SURFACE crops + tilled soil from the snapshot, so they
  // survive reloads + map switches. Tiles the server no longer lists revert to dirt (harvested/elsewhere).
  {
    const nk = new Set(), til = s.tilled || {}, scr = s.crops || {};
    for (const k in til) { const i = keyToIdx(k); if (i >= 0) { if (world.ground[i] !== T.TILLED) world.ground[i] = T.TILLED; nk.add(i); } }
    for (const k in scr) { const i = keyToIdx(k), c = scr[k]; if (i >= 0 && c && CROPS[c.crop]) { world.ground[i] = T.TILLED; world.crops.set(i, { crop: c.crop, plantAt: c.plantAt, ripeAt: c.ripeAt, stage: 0, watered: !!c.watered }); nk.add(i); } }
    for (const i of serverFarmKeys) if (!nk.has(i)) { world.crops.delete(i); if (world.ground[i] === T.TILLED) world.ground[i] = T.FARMLAND; } // revert to the farm plot (re-tillable), not path dirt
    serverFarmKeys = nk;
  }
  updateHud(); pruneSeedSlots(); updateHotbar(); // a seed stack that hit 0 on the server clears its hotbar slot here (no "0" stub)
  if (!invEl.classList.contains("hidden")) renderInventory();
  if (shopEl && !shopEl.classList.contains("hidden")) renderShop();
  if (traderEl && !traderEl.classList.contains("hidden")) renderTrader();
  if (marketEl && !marketEl.classList.contains("hidden")) renderMarket();
  if (bankEl && !bankEl.classList.contains("hidden")) renderBank(); // refresh the vault + coin row on every snapshot
  if (bestiaryEl && !bestiaryEl.classList.contains("hidden")) renderBestiary(); // live kill counts / milestone ticks
  saveGame(); // mirror the AUTHORITATIVE server inventory into localStorage every snapshot, so the lobby dashboard preview matches your in-game inventory (no stale items)
}
net.onEcon = (s) => applyEconSnapshot(s);
net.onMobAttack = (m) => { // a mob struck a player: lunge it + spray blood (+ flash if it's me)
  if (!m) return;
  spawnParticles(m.x, m.y, m.blood || "#c0392b", 12, 28);
  const s = mobSmooth.get(m.id);
  if (s) {
    const dx = m.x - s.x, dy = m.y - s.y, dl = Math.hypot(dx, dy) || 1;
    if (m.ranged) { for (let i = 1; i <= 5; i++) spawnParticles(s.x + dx * i / 6, s.y + dy * i / 6, m.blood || "#c0392b", 1, 6); } // ranged bite: projectile streak in the mob's blood color
    else { s.lungeT = 0.28; s.lungeMax = 0.28; s.lungeDX = dx / dl; s.lungeDY = dy / dl; }
  }
  if (m.blocked) floatText(m.x, m.y, "Block", "#8fd0f0"); // the hit MISSED (defence roll won) — trains the victim's Defence
  else if (m.dmg != null && m.victim !== net.self) floatHit(m.x, m.y, m.dmg | 0); // damage over the victim (NOT me — my own hit is shown once by the local health-drop splat, so it can't trail/repeat while I run)
  playMobSfx(m.type);                          // the mob's attack cry
  if (m.victim && m.victim === net.self && !m.blocked) { env.hurt = 0.5; playSfx("hurt"); }
};
net.onHitSplat = (m) => { // server rolled damage on a mob -> show the splat for EVERYONE + the attacker's swing
  if (!m || m.id == null) return;
  const mob = (env.mobs || []).find((x) => String(x.id) === String(m.id));
  if (mob) { floatHit(mob.x, mob.y, m.dmg | 0); const ms = mobSmooth.get(mob.id); if (ms) ms.hurtT = 0.25; }
  if (m.by && m.by !== net.self) { const s = remoteSmooth.get(m.by); if (s) { s.swingEnd = env.now + 0.3; s.swingTool = "hand"; } } // a remote player's hands swing on their hit
};
net.onMobKill = (m) => { // server confirmed a kill -> feedback only (loot + XP arrive via the econ snapshot)
  if (!m || !m.type) return;
  const def = MOB_TYPES[m.type] || MOB_TYPES.wolf;
  if (m.meat) floatText(player.gx, player.gy, `+${m.meat} meat`, "#e09078");
  if (m.bones) floatText(player.gx, player.gy, `+${m.bones} 🦴`, "#e8e0d0");
  if (m.drops) { // per-mob loot table rolls (silk/pelt/venom/ember/ankh/obsidian/...)
    let dy = 0.45;
    for (const k in m.drops) {
      floatText(player.gx, player.gy - dy, `+${m.drops[k]} ${itemMeta(k).name}`, MAT_COLOR[k] || "#fff7e6"); dy += 0.45;
    }
  }
  playMobSfx(m.type); playSfx("coin");
  flash(`${def.label} defeated!`);
  if (questHook) questHook("kill", { mob: m.type });
  updateHud();
};
// room-wide world events (server broadcast "event"): none currently (Blood Moon removed); ignore unknown kinds
net.onEvent = () => {};
net.onLeaderboard = (rows) => renderLeaderboard(rows);
net.onSpin = (m) => { if (!m) return; if (m.ok) { playSfx("levelup"); toast(`🎰 You won $${m.prize}!`); } else flash(m.msg || "No spin available"); };
net.onGathered = (m) => { // server confirmed a gather -> show the real yield as floats
  if (!m || !m.items) return;
  const META = { wood: ["wood", "#d2a96a"], stone: ["stone", "#cdd2d4"], coal: ["coal", "#5a5a64"], iron: ["iron", "#e0954c"], gold: ["gold", "#ffe066"], flint: ["flint", "#aab0b4"], berry: ["berry", "#e0584f"] };
  let dy = 0;
  for (const k in m.items) { const meta = META[k] || [k, "#fff"]; floatText(m.x, m.y - dy, `+${m.items[k]} ${meta[0]}`, meta[1]); dy += 0.45; }
};
// another player gathered a resource node -> mirror the depletion so chops are shared + visible to all
function applyRemoteGather(x, y, type, regrowSec) {
  if (!world.inBounds(x, y)) return;
  const i = world.idx(x, y), pr = world.props[i];
  if (!pr || pr.type !== type) return; // only if the expected node is still standing (idempotent)
  if (type === "tree") world.props[i] = { type: "stump", variant: pr.variant | 0, regrowAt: performance.now() / 1000 + (regrowSec || TREE_REGROW) };
  else if (type === "rock") world.props[i] = null;   // mined rock clears (mirrors a local mine)
  else if (type === "bush") pr.berries = false;
}
net.onPropGather = (m) => { if (m) applyRemoteGather(m.x | 0, m.y | 0, m.type, (m.regrowMs || 280000) / 1000); };
net.onSwing = ({ by, tool } = {}) => { if (by && by !== net.self) { const s = remoteSmooth.get(by); if (s) { s.swingEnd = env.now + 0.3; s.swingTool = (tool === "axe" || tool === "pick") ? tool : "hand"; } } }; // another player's gather swing -> animate their arm (mirrors onHitSplat)
net.onOnline = (names) => toast(`🌐 Online (${names.length}): ${names.join(", ").slice(0, 200)}`);
net.onFriends = (list) => renderFriends(list); // update the Friends panel (server pushes this on add/remove/list + when a friend logs in/out)
net.onDm = (m) => {
  if (!m) return;
  if (m.error) { flash(m.error); return; }
  if (m.self) addChat(`→ ${m.to}`, m.text);                 // sent confirmation
  else { addChat(`✉ ${m.from}`, m.text); playSfx("open"); flash(`✉ DM from ${m.from}`); } // received
};
net.onGeBook = (m) => { if (m && m.item) { geBook = m; if (!marketEl.classList.contains("hidden") && geNav === "detail" && m.item === geItem) renderMarket(); } };
net.onGeMine = (m) => { if (m) { geMine = { orders: m.orders || [], box: m.box || { coins: 0, items: {} } }; if (!marketEl.classList.contains("hidden") && geNav === "orders") renderMarket(); } };
net.onGePrices = (m) => { if (m && m.prices) { gePrices = m.prices; gePricesLoaded = true; if (!marketEl.classList.contains("hidden") && geNav !== "orders" && geNav !== "detail") renderMarket(); } }; // bulk grid prices arrived

// ---------------- admin map editor (server-gated: the toolbar only appears for allowlisted admins) ----------------
const BLD_FOOT = { cottage: 3, cabin: 3, bank: 4, store: 3, armory: 3, townhouse: 3, hut: 3, church: 5, apothecary: 3, lodge: 3 }; // mirrors server BUILD_FOOT (editor cursor sizing)
let mapAdmin = false, editMode = false, editBrush = { kind: "ground", g: T.GRASS }, editFace = "sw", moveCarry = null, editorBuilt = false;
let mapConnections = []; // admin-editable map graph (from worldedit); edited in the Map Links panel
function applyTileEdit(o) { // apply one override to the SURFACE world (the renderer reads world.ground/props each frame)
  if (!world.inBounds(o.x, o.y)) return;
  const i = world.idx(o.x, o.y);
  if (o.g != null) { world.ground[i] = o.g | 0; if (world.ground[i] === T.WATER) world.props[i] = null; } // painting water removes any prop on the tile (no trees/rocks on water)
  if (o.p !== undefined) world.props[i] = (o.p && o.p.type) ? { type: o.p.type, variant: (o.p.variant | 0), hp: 3 } : null;
}
function applyBuildingEdit(o) { // surface world only (deep-map worlds have no addBuilding); idempotent re-apply on resync
  if (!world || !world.addBuilding) return;
  if (o.remove) world.removeBuilding(o.x, o.y); // removes ANY building (core town buildings included)
  else if (!world.houses.some((h) => h.x === o.x && h.y === o.y)) world.addBuilding(o);
}
function applyNpcEdit(o) { if (!world) return; if (o.remove && world.removeNpc) world.removeNpc(o.x, o.y); else if (o.add && world.addNpc) world.addNpc(o.x, o.y, o.key); } // surface NPC add/delete
function paintTile(x, y) {
  const b = editBrush;
  if (b.kind === "building") { net.sendSetBuilding({ x, y, model: b.model, face: editFace }); return; } // server validates + broadcasts; applied via buildingedit
  if (b.kind === "rmbuilding") { net.sendSetBuilding({ remove: true, x, y }); return; }
  if (b.kind === "rmnpc") { net.sendSetNpc({ remove: true, x, y }); return; }
  if (b.kind === "addnpc") { net.sendSetNpc({ add: true, x, y, npc: b.npc }); return; }
  if (b.kind === "movebuilding") { // 2-tap move: pick up ANY building, then drop it elsewhere (preserves model + facing)
    if (!moveCarry) {
      const h = world.houses.find((hh) => x >= hh.x && x < hh.x + hh.foot && y >= hh.y && y < hh.y + hh.foot);
      if (h) { moveCarry = { model: h.model, face: h.face, foot: h.foot }; net.sendSetBuilding({ remove: true, x, y }); flash("Picked up the " + (BLD_LABEL[h.model] || h.model) + " — tap a spot to drop it"); }
      else flash("Tap a building to move it");
    } else {
      // validate the drop CLIENT-SIDE first — the server silently rejects out-of-bounds/overlap, and
      // since we already removed the building on pick-up, a rejected drop would lose it entirely
      const foot = moveCarry.foot || BLD_FOOT[moveCarry.model] || 3;
      const oob = x < 1 || y < 1 || x + foot > world.w - 1 || y + foot > world.h - 1;
      const overlap = world.houses.some((hh) => x < hh.x + hh.foot && x + foot > hh.x && y < hh.y + hh.foot && y + foot > hh.y);
      if (oob || overlap) { flash(overlap ? "Doesn't fit — overlaps a building" : "Doesn't fit — too close to the edge"); return; } // keep carrying; tap a clear spot
      net.sendSetBuilding({ x, y, model: moveCarry.model, face: moveCarry.face });
      flash("Moved the " + (BLD_LABEL[moveCarry.model] || moveCarry.model)); moveCarry = null;
    }
    return;
  }
  const o = b.kind === "ground" ? { x, y, g: b.g } : b.kind === "prop" ? { x, y, p: { type: b.type, variant: (Math.random() * 4) | 0 } } : { x, y, p: null };
  net.sendSetTile(o); applyTileEdit(o); // optimistic; the server broadcast confirms/corrects for everyone
}
function paintFurniture(x, y) { // indoors: place/clear furniture on this building kind's shared template
  const b = editBrush;
  const kind = activeInterior && (activeInterior.kindKey || activeInterior.kind);
  if (!kind || !activeInterior || activeInterior.isCave || activeInterior.isDeep) { flash("Furniture only works inside buildings"); return; }
  if (b.kind !== "furn" && b.kind !== "rmfurn") { flash("Pick a furniture piece (or Remove furniture) to edit indoors"); return; }
  if (x < 1 || y < 1 || x > activeInterior.w - 2 || y > activeInterior.h - 2) { flash("Inside the walls only"); return; }
  let p = b.kind === "furn" ? { type: b.type, variant: (Math.random() * 4) | 0 } : null;
  if (p && p.type === "rug") p = { ...p, color: "#8a2f3c", edge: "rgba(90,20,30,0.5)" }; // mirror the server's fixed rug palette
  net.sendSetInterior({ kind, x, y, p });
  applyInteriorEdit({ kind, x, y, p }); // optimistic; the broadcast confirms for everyone (incl. every other building of this kind)
  flash(p ? `Placed ${b.type} (all ${kind}s share this layout)` : "Furniture cleared");
}
net.onWorldEdit = (d) => { mapAdmin = !!(d && d.isAdmin); if (d && Array.isArray(d.connections)) mapConnections = d.connections; ((d && d.buildings) || []).forEach(applyBuildingEdit); ((d && d.removed) || []).forEach((r) => { if (r.t === "abld" || r.t === "anpc") return; /* admin tombstones are server-merge bookkeeping; buildings/npcs arrive pre-filtered — applying one here deleted the building that REPLACED a removed one at the same spot */ if (r.t === "npc") applyNpcEdit({ remove: true, x: r.x, y: r.y }); else applyBuildingEdit({ remove: true, x: r.x, y: r.y }); }); ((d && d.npcs) || []).forEach((n) => applyNpcEdit({ add: true, x: n.x, y: n.y, key: n.key })); ((d && d.overrides) || []).forEach(applyTileEdit); ((d && d.depleted) || []).forEach((n) => applyRemoteGather(n.x | 0, n.y | 0, n.type, (n.remainMs || 280000) / 1000)); ((d && d.interiors) || []).forEach(applyInteriorEdit); if (mapAdmin) buildEditorUI(); if (d && d.v) net.wev = d.v; worldEditMap = net.mapId && net.mapId(); }; // tile paints applied LAST; net.wev echoes the edit version on the next switch so an unchanged map skips the ~22 KB re-send; record that this surface map's edits are applied (veil waits for it)
net.onTileEdit = (o) => applyTileEdit(o);
net.onInteriorEdit = (o) => applyInteriorEdit(o); // live admin furniture edit
net.onBuildingEdit = (o) => applyBuildingEdit(o);
net.onNpcEdit = (o) => applyNpcEdit(o);
// ---------------- admin Map Links panel ----------------
// A visual overview of every map. The plus of surface cells sits in a 3x3 grid; the special maps
// (Mines / Volcano / deep chains) are satellite nodes. Define a connection two ways: DRAG from one
// map onto another (auto-picks the facing sides), or select a map and click a N/S/E/W ARROW to link
// it to the neighbour in that direction. Saves the graph to the server (authoring; live crossing
// still uses the built-in edges until stage 2 wires this in).
// ALL maps as a geographic cross centred on Town: the 5 surface cells, the 4 deep chains
// (each 3 levels deep off its arm — Wild N, Frost W, Wood E, Dunes S) and the two instanced
// satellites (Mines, Volcano). Zoom the panel out to see the whole thing; every node is
// linkable. col/row are RAW grid coords (normalised to pixels at render time).
const MAP_NODES = { // id -> { label, col, row }
  // vertical N-S axis (col 4)
  "wild3":   { label: "Wild IV",    col: 4, row: 0 },
  "wild2":   { label: "Wild III",   col: 4, row: 1 },
  "wild1":   { label: "Wild II",    col: 4, row: 2 },
  "1_0":     { label: "Wilderness", col: 4, row: 3 },
  "1_1":     { label: "Town",       col: 4, row: 4 },
  "1_2":     { label: "Dunes",      col: 4, row: 5 },
  "desert1": { label: "Dunes II",   col: 4, row: 6 },
  "desert2": { label: "Dunes III",  col: 4, row: 7 },
  "desert3": { label: "Dunes IV",   col: 4, row: 8 },
  // horizontal W-E axis (row 4)
  "snow3":   { label: "Frost IV",   col: 0, row: 4 },
  "snow2":   { label: "Frost III",  col: 1, row: 4 },
  "snow1":   { label: "Frost II",   col: 2, row: 4 },
  "0_1":     { label: "Snow",       col: 3, row: 4 },
  "2_1":     { label: "Grass",      col: 5, row: 4 },
  "grass1":  { label: "Wood II",    col: 6, row: 4 },
  "grass2":  { label: "Wood III",   col: 7, row: 4 },
  "grass3":  { label: "Wood IV",    col: 8, row: 4 },
  // instanced satellites (entered by mouths/rifts, not edge-crossings — position is organisational)
  "cave":    { label: "Mines",      col: 2, row: 2 },
  "volcano": { label: "Volcano",    col: 6, row: 2 },
};
const OPP = { N: "S", S: "N", E: "W", W: "E" };
const EDGE_W = 36; // surface cross-cell edge width (tiles); segments are centred within it
function connWidthLabel(c) { return (c.length | 0) >= EDGE_W ? "Full edge" : `${c.length | 0} blocks (centre)`; }
function setConnWidth(c, len) { // full edge (len>=EDGE_W) or a centred segment of `len` blocks
  const L = Math.max(1, Math.min(EDGE_W, len | 0));
  c.length = L; c.start = L >= EDGE_W ? 0 : Math.floor((EDGE_W - L) / 2);
}
function sideBetween(aNode, bNode) { // which side of A faces B (by grid position), or null if not orthogonally aligned
  const dc = bNode.col - aNode.col, dr = bNode.row - aNode.row;
  if (dc === 0 && dr < 0) return "N"; if (dc === 0 && dr > 0) return "S";
  if (dr === 0 && dc > 0) return "E"; if (dr === 0 && dc < 0) return "W";
  return dr < 0 ? (dc > 0 ? "N" : "N") : dr > 0 ? "S" : dc > 0 ? "E" : "W"; // diagonal fallback: pick vertical then horizontal
}
let mapLinksEl = null, mapLinkSel = null, mapLinkSnapshot = null, mapLinkZoom = 0; // zoom 0 = auto-fit on first open
function openMapLinks() {
  if (!mapLinksEl) {
    mapLinksEl = document.createElement("div"); mapLinksEl.id = "maplinks";
    mapLinksEl.style.cssText = "position:fixed;inset:0;z-index:82;display:flex;align-items:center;justify-content:center;background:rgba(6,8,6,.72)";
    document.body.appendChild(mapLinksEl);
    mapLinksEl.addEventListener("click", (e) => { if (e.target === mapLinksEl) mapLinksEl.style.display = "none"; });
  }
  mapLinkSnapshot = JSON.parse(JSON.stringify(mapConnections)); // for Revert
  mapLinkZoom = 0; // auto-fit the whole map cross each time it opens
  mapLinksEl.style.display = "flex";
  renderMapLinks();
}
function connExists(a, b) { return mapConnections.some((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a)); }
function addConn(a, b) {
  if (a === b || connExists(a, b)) return;
  const an = MAP_NODES[a], bn = MAP_NODES[b]; if (!an || !bn) return;
  const aSide = sideBetween(an, bn);
  mapConnections.push({ a, aSide, b, bSide: OPP[aSide], start: 0, length: 36 });
  renderMapLinks();
}
function removeConn(a, b) { mapConnections = mapConnections.filter((c) => !((c.a === a && c.b === b) || (c.a === b && c.b === a))); renderMapLinks(); }
function renderMapLinks() {
  if (!mapLinksEl) return;
  const isTouch = document.body.classList.contains("touch");
  // grid extent (only the used cells) so we don't pad out empty quadrants
  let minC = 1e9, maxC = -1e9, minR = 1e9, maxR = -1e9;
  for (const id in MAP_NODES) { const n = MAP_NODES[id]; minC = Math.min(minC, n.col); maxC = Math.max(maxC, n.col); minR = Math.min(minR, n.row); maxR = Math.max(maxR, n.row); }
  const cols = maxC - minC + 1, rows = maxR - minR + 1;
  const BASE_CELL = 78, BASE_GAP = 16, PAD = 16;
  // auto-fit zoom on first open (or the Fit button): fit the whole cross into the viewport
  const availW = Math.min(window.innerWidth * 0.9, 1040) - PAD * 2, availH = window.innerHeight * 0.56;
  const natW = cols * BASE_CELL + (cols - 1) * BASE_GAP, natH = rows * BASE_CELL + (rows - 1) * BASE_GAP;
  const fitZoom = Math.max(0.28, Math.min(1, availW / natW, availH / natH));
  if (mapLinkZoom <= 0) mapLinkZoom = fitZoom;
  const CELL = BASE_CELL * mapLinkZoom, GAP = BASE_GAP * mapLinkZoom;
  const gridW = cols * CELL + (cols - 1) * GAP, gridH = rows * CELL + (rows - 1) * GAP;
  const px = (col) => (col - minC) * (CELL + GAP), py = (row) => (row - minR) * (CELL + GAP);
  const centre = (id) => { const n = MAP_NODES[id]; return { x: px(n.col) + CELL / 2, y: py(n.row) + CELL / 2 }; };
  const nameFs = Math.max(8, Math.round(13 * mapLinkZoom)), idFs = Math.max(7, Math.round(10 * mapLinkZoom));
  let lines = "";
  for (const c of mapConnections) { const A = MAP_NODES[c.a], B = MAP_NODES[c.b]; if (!A || !B) continue; const a = centre(c.a), b = centre(c.b); const on = mapLinkSel && (c.a === mapLinkSel || c.b === mapLinkSel); lines += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${on ? "#e8c860" : "#7fd06a"}" stroke-width="${on ? 5 : 3}" stroke-linecap="round"/>`; } // the SELECTED map's links glow gold
  let nodes = "";
  for (const id in MAP_NODES) {
    const n = MAP_NODES[id], x = px(n.col), y = py(n.row), sel = mapLinkSel === id;
    nodes += `<div class="ml-node${sel ? " sel" : ""}" data-map="${id}"${isTouch ? "" : ' draggable="true"'} style="left:${x}px;top:${y}px;width:${CELL}px;height:${CELL}px"><div class="ml-name" style="font-size:${nameFs}px">${n.label}</div><div class="ml-id" style="font-size:${idFs}px">${id}</div>`;
    if (sel) for (const [sd, dx, dy] of [["N", 0, -1], ["S", 0, 1], ["E", 1, 0], ["W", -1, 0]]) {
      const ar = Math.max(14, 18 * mapLinkZoom), ax = CELL / 2 + dx * (CELL / 2 - 6) - ar / 2, ay = CELL / 2 + dy * (CELL / 2 - 6) - ar / 2;
      nodes += `<button class="ml-arrow" data-arrow="${sd}" style="left:${ax}px;top:${ay}px;width:${ar}px;height:${ar}px">${{ N: "▲", S: "▼", E: "▶", W: "◀" }[sd]}</button>`;
    }
    nodes += `</div>`;
  }
  const viewW = Math.min(gridW, availW), viewH = Math.min(gridH, availH);
  mapLinksEl.innerHTML = `<div id="ml-panel" style="position:relative;width:${viewW + PAD * 2}px;max-width:96vw;background:linear-gradient(#26211a,#181510);border:2px solid #6b5836;border-radius:12px;padding:0;box-shadow:0 14px 50px #000c">
    <div style="display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid #3a3228"><b style="color:#e8c860;letter-spacing:2px;flex:1">🗺 MAP LINKS</b>
      <button id="ml-zout" title="Zoom out" style="width:28px;height:28px;background:#2a251c;color:#e8dcc0;border:1px solid #5a4a2c;border-radius:6px;cursor:pointer;font-size:16px;line-height:1">−</button>
      <button id="ml-zfit" title="Fit all maps" style="height:28px;padding:0 8px;background:#2a251c;color:#e8dcc0;border:1px solid #5a4a2c;border-radius:6px;cursor:pointer;font-size:12px">Fit</button>
      <button id="ml-zin" title="Zoom in" style="width:28px;height:28px;background:#2a251c;color:#e8dcc0;border:1px solid #5a4a2c;border-radius:6px;cursor:pointer;font-size:16px;line-height:1">+</button>
      <button id="ml-close" style="background:none;border:none;color:#b8c0a8;font-size:20px;cursor:pointer;margin-left:4px">✕</button></div>
    <div id="ml-scroll" style="width:${viewW + PAD * 2}px;height:${viewH + PAD * 2}px;overflow:auto;-webkit-overflow-scrolling:touch">
      <div style="position:relative;width:${gridW + PAD * 2}px;height:${gridH + PAD * 2}px">
        <div style="position:absolute;left:${PAD}px;top:${PAD}px;width:${gridW}px;height:${gridH}px">
          <svg width="${gridW}" height="${gridH}" style="position:absolute;inset:0;pointer-events:none">${lines}</svg>
          ${nodes}
        </div>
      </div>
    </div>
    <div style="padding:6px 16px 4px;color:#9a8f76;font-size:12px;line-height:1.5">Tap a map to select it (its links glow gold), then tap a ▲▼◀▶ arrow to link/unlink that neighbour${isTouch ? "" : " — or drag one map onto another"}. Zoom out to see every map.</div>
    <div id="ml-list" style="max-height:130px;overflow-y:auto;padding:2px 12px 6px">${mapConnections.map((c, i) => `<div class="ml-row" style="display:flex;align-items:center;gap:8px;padding:5px 4px;border-bottom:1px solid #2a251c"><span style="flex:1;color:#e8efcf;font-size:12px">${(MAP_NODES[c.a] || {}).label || c.a} <span style="color:#7fd06a">↔</span> ${(MAP_NODES[c.b] || {}).label || c.b}</span><select data-ci="${i}" class="ml-width" style="background:#14160f;border:1px solid #5a4a2c;color:#e8dcc0;border-radius:5px;padding:3px 5px;font-family:inherit;font-size:11px">${[["Full edge", EDGE_W], ["8 blocks", 8], ["6 blocks", 6], ["4 blocks", 4], ["2 blocks", 2]].map(([lbl, v]) => `<option value="${v}"${(c.length | 0) === v || (v === EDGE_W && (c.length | 0) >= EDGE_W) ? " selected" : ""}>${lbl}</option>`).join("")}</select><button data-rm="${i}" style="background:#3a201c;border:1px solid #6a3a2c;color:#e08a6a;border-radius:5px;padding:2px 8px;cursor:pointer;font-family:inherit">✕</button></div>`).join("") || '<div style="color:#7e8570;font-size:12px;padding:6px 4px">No connections yet — link some maps above.</div>'}</div>
    <div style="display:flex;gap:8px;padding:10px 16px 14px"><button id="ml-save" style="flex:1;padding:10px;font-family:inherit;font-weight:700;background:linear-gradient(#3fd07a,#2fae63);color:#06351c;border:none;border-radius:8px;cursor:pointer">Save connections</button><button id="ml-reset" style="padding:10px 14px;font-family:inherit;background:#2a251c;color:#cbbf9c;border:1px solid #5a4a2c;border-radius:8px;cursor:pointer">Revert</button></div>
  </div>`;
  const rezoom = (z) => { mapLinkZoom = Math.max(0.28, Math.min(2, z)); renderMapLinks(); };
  mapLinksEl.querySelector("#ml-close").onclick = () => { mapLinksEl.style.display = "none"; };
  mapLinksEl.querySelector("#ml-zout").onclick = () => rezoom(mapLinkZoom * 0.8);
  mapLinksEl.querySelector("#ml-zin").onclick = () => rezoom(mapLinkZoom * 1.25);
  mapLinksEl.querySelector("#ml-zfit").onclick = () => { mapLinkZoom = 0; renderMapLinks(); }; // 0 -> recompute fit
  mapLinksEl.querySelector("#ml-save").onclick = () => { net.sendSetMapConn(mapConnections); flash("🗺 Map connections saved"); mapLinksEl.style.display = "none"; };
  mapLinksEl.querySelector("#ml-reset").onclick = () => { if (mapLinkSnapshot) mapConnections = JSON.parse(JSON.stringify(mapLinkSnapshot)); renderMapLinks(); flash("Reverted unsaved changes"); };
  mapLinksEl.querySelectorAll(".ml-node").forEach((el) => {
    const id = el.dataset.map;
    const selectThis = (e) => { if (e.target.closest(".ml-arrow")) return; mapLinkSel = (mapLinkSel === id ? null : id); renderMapLinks(); }; // tap a DIFFERENT map -> switches selection to it (its links glow)
    el.addEventListener("click", selectThis);
    if (!isTouch) {
      el.addEventListener("dragstart", (e) => { try { e.dataTransfer.setData("text/plain", id); } catch {} });
      el.addEventListener("dragover", (e) => e.preventDefault());
      el.addEventListener("drop", (e) => { e.preventDefault(); const from = (e.dataTransfer && e.dataTransfer.getData("text/plain")) || ""; if (from && from !== id) addConn(from, id); });
    }
  });
  mapLinksEl.querySelectorAll(".ml-width").forEach((sel) => { sel.onchange = () => { const c = mapConnections[+sel.dataset.ci]; if (c) { setConnWidth(c, +sel.value); flash("Width: " + connWidthLabel(c)); } }; });
  mapLinksEl.querySelectorAll("[data-rm]").forEach((b) => { b.onclick = () => { mapConnections.splice(+b.dataset.rm, 1); renderMapLinks(); }; });
  mapLinksEl.querySelectorAll(".ml-arrow").forEach((b) => { b.onclick = (e) => {
    e.stopPropagation();
    if (!mapLinkSel) return;
    const n = MAP_NODES[mapLinkSel], sd = b.dataset.arrow;
    const d = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[sd];
    const tgt = Object.keys(MAP_NODES).find((k) => MAP_NODES[k].col === n.col + d[0] && MAP_NODES[k].row === n.row + d[1]);
    if (!tgt) { flash("No map in that direction"); return; }
    if (connExists(mapLinkSel, tgt)) removeConn(mapLinkSel, tgt); else addConn(mapLinkSel, tgt);
  }; });
}

function buildEditorUI() {
  if (editorBuilt) return; editorBuilt = true;
  const bar = document.createElement("div"); bar.id = "map-editor"; bar.className = "hidden";
  const GROUNDS = [["Grass", T.GRASS, "#5a9a4a"], ["Sand", T.SAND, "#d8c98a"], ["Water", T.WATER, "#2b7fc0"], ["Dirt", T.DIRT, "#8a6a44"], ["Stone", T.STONE, "#9aa0a2"], ["Dark grass", T.DGRASS, "#3a5a36"], ["Snow", T.SNOW, "#e8eef2"]];
  const PROPS = [["🌳 Tree", "tree"], ["🪨 Rock", "rock"], ["🌿 Bush", "bush"], ["🌵 Cactus", "cactus"], ["🚧 Fence", "fence"], ["🍄 Mushroom", "mushroom"], ["🪵 Stump", "stump"], ["🥀 Dead tree", "deadtree"], ["🌾 Fern", "plant"], ["🌰 Dead bush", "deadbush"]];
  const mk = (label, on, bg) => { const el = document.createElement("button"); el.textContent = label; el.className = "me-swatch"; if (bg) { el.style.borderLeft = `10px solid ${bg}`; } el.onclick = () => { on(); [...bar.querySelectorAll(".me-swatch")].forEach((x) => x.classList.remove("on")); el.classList.add("on"); }; return el; };
  for (const [lbl, g, bg] of GROUNDS) bar.appendChild(mk(lbl, () => (editBrush = { kind: "ground", g }), bg));
  for (const [lbl, type] of PROPS) bar.appendChild(mk(lbl, () => (editBrush = { kind: "prop", type })));
  bar.appendChild(mk("✕ Erase prop", () => (editBrush = { kind: "erase" })));
  const BUILDINGS = [["🏦 Bank", "bank"], ["🏪 Store", "store"], ["⚔️ Armoury", "armory"], ["⛪ Temple", "church"], ["⚗️ Apothecary", "apothecary"], ["🏠 Cottage", "cottage"], ["🛖 Cabin", "cabin"], ["🏕️ Lodge", "lodge"], ["🏚️ Hut", "hut"], ["🏘️ Townhouse", "townhouse"]];
  for (const [lbl, model] of BUILDINGS) bar.appendChild(mk(lbl, () => (editBrush = { kind: "building", model })));
  bar.appendChild(mk("✕ Remove building", () => (editBrush = { kind: "rmbuilding" })));
  const FURN = [["🪑 Armchair", "armchair"], ["🛋 Table", "table"], ["🛢 Barrel", "barrel"], ["📦 Crate", "crate"], ["📚 Shelf", "shelf"], ["🕯 Lamp", "lamp"], ["🖼 Painting", "painting"], ["🧺 Rug", "rug"], ["🌿 Plant", "plant"], ["🔥 Stove", "stove"], ["🍲 Cauldron", "cauldron"], ["⚒ Anvil", "anvil"], ["🔨 Forge", "forge"], ["🗡 Rack", "rack"], ["🛎 Counter", "counter"], ["⛪ Altar", "altar"]];
  for (const [lbl, type] of FURN) bar.appendChild(mk(lbl, () => (editBrush = { kind: "furn", type }))); // indoors-only: paints the building kind's shared interior template
  bar.appendChild(mk("✕ Remove furniture", () => (editBrush = { kind: "rmfurn" })));
  bar.appendChild(mk("⇄ Move building", () => { editBrush = { kind: "movebuilding" }; moveCarry = null; }));
  bar.appendChild(mk("✕ Remove NPC", () => (editBrush = { kind: "rmnpc" })));
  const NPCS = [["Elder", "elder"], ["Maren", "maren"], ["Bjorn", "bjorn"], ["Doran", "doran"], ["Wren", "wren"], ["Pol", "pol"], ["Villager", "villager"]];
  let npcIdx = -1;
  const npcBtn = document.createElement("button"); npcBtn.className = "me-swatch"; npcBtn.textContent = "+ NPC (tap to pick)";
  npcBtn.onclick = () => { npcIdx = (npcIdx + 1) % NPCS.length; editBrush = { kind: "addnpc", npc: NPCS[npcIdx][1] }; npcBtn.textContent = "+ NPC: " + NPCS[npcIdx][0]; [...bar.querySelectorAll(".me-swatch")].forEach((x) => x.classList.remove("on")); npcBtn.classList.add("on"); };
  bar.appendChild(npcBtn);
  const faceBtn = document.createElement("button"); faceBtn.className = "me-swatch"; faceBtn.textContent = "Door: S"; // building door orientation toggle (not a brush)
  faceBtn.onclick = () => { editFace = editFace === "se" ? "sw" : "se"; faceBtn.textContent = "Door: " + (editFace === "se" ? "E" : "S"); };
  bar.appendChild(faceBtn);
  // admin Bond mint (the supply lever) — the server re-checks the admin gate + per-day cap + writes an append-only audit row
  const mintBtn = document.createElement("button"); mintBtn.className = "me-swatch"; mintBtn.textContent = "💰 Mint Bonds";
  mintBtn.onclick = () => { const acct = prompt("Mint Bonds to which account? (username)", myKey()); if (!acct) return; const qty = Math.floor(Number(prompt("How many Bonds to mint?", "100")) || 0); if (qty < 1) return; net.sendMintBond(acct.trim().toLowerCase(), qty); flash(`Minting ${qty}× Bond → ${acct}…`); };
  bar.appendChild(mintBtn);
  bar.firstChild.classList.add("on"); document.body.appendChild(bar);
  bar.appendChild(mk("🗺 Map Links", () => { editBrush = { kind: "ground", g: T.GRASS }; openMapLinks(); }));
  const btn = document.createElement("button"); btn.id = "editor-btn"; btn.title = "Map Editor (admin)"; btn.textContent = "🛠️";
  btn.onclick = () => { editMode = !editMode; bar.classList.toggle("hidden", !editMode); btn.classList.toggle("on", editMode); flash(editMode ? "🛠️ Edit mode ON — tap a tile to paint" : "Edit mode off"); };
  const hud = document.getElementById("hud-right"); if (hud) hud.appendChild(btn);
}
net.onGeNote = (m) => {
  if (!m) return;
  if (m.kind === "offer") flash(`Offer placed${m.filled ? ` — ${m.filled} filled now` : ""}`);
  else if (m.kind === "collected") { const got = []; if (m.coins) got.push("🪙" + m.coins); for (const k in (m.items || {})) got.push(m.items[k] + "× " + itemMeta(k).name); flash(got.length ? "Collected " + got.join(", ") : "Collection box empty"); }
  else if (m.kind === "minted") flash(`Minted ${m.qty}× Bond → ${m.target}`);
  if (!marketEl.classList.contains("hidden")) renderMarket();
};
net.onGeError = (m) => {
  const err = (m && m.error) || "error";
  if (mythBusy) { mythBusy = false; mythSetStatus(""); if (!marketEl.classList.contains("hidden")) renderMarket(); } // a pending MYTH buy ended in error/pending -> re-enable the UI
  const msg = { coins: "Not enough 🪙 coins", no_items: "You don't own that many", auth: "Log in to trade", untradeable: "That can't be traded", too_many: "Too many open offers", qty: "Enter a quantity", price: "Enter a price each", not_owner: "Not your offer", not_found: "Offer not found", cap: "Mint cap reached — try later", bad_mint: "Bad mint request", side: "Pick buy or sell", myth_off: "MYTH trading isn't live yet", no_bond: "You don't have that many bonds", gone: "That listing is no longer available", self: "That's your own listing", busy: "Busy — try again in a moment", too_many_reserves: "Too many pending MYTH buys — finish or wait", settle_failed: "MYTH payment failed — check your approval + balance", settle_pending: "Payment is confirming on-chain — check your ‘My Orders’ box shortly", finalize_failed: "Trade couldn't be finalized" }[err] || "Exchange action failed";
  toast("🏪 " + msg);
};

// ---------------- bond <-> MYTH marketplace (client) — gated: only usable when the server reports MYTH enabled ----------------
let mythProvider = null;             // the EIP-1193 provider the user signed in with (set in siweLogin)
let mythCfg = null;                  // { enabled, spender, token, chainId, decimals, feeBps }
let mythListings = [], mythMine = [], mythBusy = false, mythStatusMsg = "";
// in-panel loading indicator for the MYTH buy flow — updates the #myth-status banner without a full re-render
function mythSetStatus(msg) { mythStatusMsg = msg || ""; const el = document.getElementById("myth-status"); if (el) el.innerHTML = mythStatusMsg ? ("⏳ " + mythStatusMsg) : ""; }
const mythShort = (a) => a ? (a.slice(0, 6) + "…" + a.slice(-4)) : "?";
function mythUnitsToStr(units) {     // base units -> human decimal (BigInt; no float)
  const d = (mythCfg && mythCfg.decimals) || 18, s = BigInt(units).toString().padStart(d + 1, "0");
  const w = s.slice(0, -d) || "0", f = s.slice(-d).replace(/0+$/, "");
  return f ? (w + "." + f) : w;
}
function mythStrToUnits(amount) {    // human decimal -> base units string (no float)
  const d = (mythCfg && mythCfg.decimals) || 18, parts = String(amount).trim().split(".");
  const w = parts[0] || "0", fp = ((parts[1] || "") + "0".repeat(d)).slice(0, d);
  return (BigInt(w) * (10n ** BigInt(d)) + BigInt(fp || "0")).toString();
}
// the MYTH market lives INSIDE the GE bond detail (currency tab) — re-render the market when it's showing
const mythViewOpen = () => !marketEl.classList.contains("hidden") && (geNav === "myth" || geNav === "orders");
net.onMythConfig = (m) => { mythCfg = m || null; if (!marketEl.classList.contains("hidden")) renderMarket(); };
net.onMythListings = (m) => { mythListings = (m && m.listings) || []; if (m && Array.isArray(m.mine)) mythMine = m.mine; if (mythViewOpen()) renderMarket(); };
net.onMythMine = (m) => { mythMine = Array.isArray(m) ? m : ((m && m.listings) || []); if (mythViewOpen()) renderMarket(); };
net.onMythNote = (m) => {
  if (!m) return;
  if (m.kind === "bought") { flash("✅ Buy succeeded — " + m.qty + "× Bond in your ‘My Orders’ box"); mythBusy = false; mythSetStatus(""); }
  else if (m.kind === "listed") flash("Listed your bond for MYTH");
  else if (m.kind === "cancelled") flash("Listing cancelled — " + m.qty + "× Bond is in your ‘My Orders’ box");
  net.sendMythListings();
};
const mythFmt = (n) => !isFinite(n) ? "?" : (n >= 100 ? n.toFixed(1) : n >= 1 ? n.toFixed(2) : n.toPrecision(3)).replace(/\.?0+$/, "") || "0";
function mythMarketHtml() { // the MYTH Market tab: swap box + sell form + listings (sorted cheapest-per-bond first)
  if (!(mythCfg && mythCfg.enabled)) return '<div class="inv-empty">MYTH trading isn\'t live yet.</div>';
  const feeBps = mythCfg.feeBps || 0;
  const unitOf = (l) => (parseFloat(mythUnitsToStr(l.priceUnits)) || 0) / Math.max(1, l.qty);
  const rows = [...mythListings].sort((a, b) => unitOf(a) - unitOf(b)).map((l) => {
    const mine = mythMine.some((x) => x.id === l.id), price = mythUnitsToStr(l.priceUnits);
    const nets = mythUnitsToStr(((BigInt(l.priceUnits) * BigInt(10000 - feeBps)) / 10000n).toString()); // seller's take after the on-chain fee
    const act = mine
      ? '<button class="mk-act" data-myth="cancel" data-id="' + l.id + '">Cancel</button>'
      : '<button class="mk-act" data-myth="buy" data-id="' + l.id + '"' + ((l.reserved || mythBusy) ? " disabled" : "") + '>' + (l.reserved ? "…" : "Buy") + '</button>';
    return '<div class="myth-row"><span class="ii-ico">' + itemMeta("bond").ico + '</span><div class="myth-l"><span>' + l.qty + '× Bond</span><span class="mk-sub">' + mythFmt(unitOf(l)) + '/ea · seller nets ' + mythFmt(parseFloat(nets)) + '</span></div><span class="myth-price">' + price + ' MYTH</span><span class="myth-who">' + (mine ? "yours" : mythShort(l.seller)) + '</span>' + act + '</div>';
  }).join("");
  return '<div id="myth-status" style="color:#c9a0ff;font-weight:700;text-align:center;min-height:1.2em">' + (mythStatusMsg ? "⏳ " + mythStatusMsg : "") + '</div>' +
    '<div class="myth-note">Buy and list your bonds for MYTH.</div>' +
    '<div class="myth-swap" style="margin:8px 0"><button class="mk-act" data-myth="swap">Get MYTH ↗</button></div>' +
    '<div class="myth-sell"><div class="inv-section-title" style="margin-top:0">Sell a bond for MYTH — you have ' + itemCount("bond") + '</div><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><input id="myth-qty" type="number" min="0" value="' + itemCount("bond") + '" style="width:64px"><input id="myth-price" type="text" placeholder="price (MYTH)" style="width:130px"><button class="mk-act" data-myth="list">List</button></div></div>' +
    '<div class="inv-section-title">Listings</div>' + (rows || '<div class="inv-empty">No bonds listed yet.</div>');
}
// Uniswap deep link prefilled for MON -> MYTH on Monad (Uniswap can't be iframed — CSP — so it opens in a new tab)
function mythSwapUrl() {
  const token = ((mythCfg && mythCfg.token) || "0x7ce32abe1d4b034c26dcd2eededc007761e5cc00").toLowerCase();
  return "https://app.uniswap.org/swap?chain=monad&inputCurrency=NATIVE&outputCurrency=" + token + "&value=1&field=input";
}
async function onMythClick(e) {
  const b = e.target.closest("[data-myth]"); if (!b) return;
  const act = b.dataset.myth;
  if (!mythCfg || !mythCfg.enabled) return toast("MYTH trading isn't live");
  if (act === "swap") { window.open(mythSwapUrl(), "_blank", "noopener"); return; } // allowed even mid-action: it's just a link out
  if (mythBusy) return toast("Hold on — a MYTH action is already in progress");
  if (act === "list") {
    const qty = Math.floor(Number((document.getElementById("myth-qty") || {}).value) || 0);
    const priceStr = ((document.getElementById("myth-price") || {}).value || "").trim();
    if (qty < 1) return toast("Enter a quantity");
    if (!priceStr) return toast("Enter a MYTH price");
    if (itemCount("bond") < qty) return toast("You don't have that many bonds");
    let units; try { units = mythStrToUnits(priceStr); } catch (_) { return toast("Bad price"); }
    if (!units || units === "0") return toast("Enter a MYTH price");
    net.sendMythList(qty, units); return;
  }
  if (act === "cancel") { net.sendMythCancel(Number(b.dataset.id)); return; }
  if (act === "buy") { const l = mythListings.find((x) => x.id === Number(b.dataset.id)); if (l) await mythApproveAndBuy(l); }
}
const mythHexChain = (id) => "0x" + Number(id).toString(16);
async function mythSwitchChain(provider) {
  const hex = mythHexChain(mythCfg.chainId);
  try { await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] }); }
  catch (err) {
    if (err && err.code === 4902) { // chain not in the wallet -> add it with the server-provided rpc(s)/name (audit NEW-L2)
      const rpcs = (mythCfg && mythCfg.rpcs && mythCfg.rpcs.length) ? mythCfg.rpcs : [(mythCfg && mythCfg.rpc) || "https://monad.rpc.blxrbdn.com"];
      const name = (mythCfg && mythCfg.chainName) || "Monad";
      await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: name, nativeCurrency: { name, symbol: "MON", decimals: 18 }, rpcUrls: rpcs }] });
    } else throw err;
  }
}
async function mythWaitReceipt(provider, hash) {
  for (let i = 0; i < 60; i++) {
    try { const r = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] }); if (r && r.blockNumber) return r; } catch (_) {}
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error("approve not confirmed in time");
}
async function mythApproveAndBuy(l) {
  const provider = mythProvider || (typeof window !== "undefined" ? window.ethereum : null);
  if (!provider) return toast("Connect a wallet first");
  mythBusy = true; if (!marketEl.classList.contains("hidden")) renderMarket(); // disable Buy buttons + show the status banner
  let submitted = false;
  try {
    const accs = await provider.request({ method: "eth_requestAccounts" });
    const from = accs && accs[0]; if (!from) return toast("No wallet account");
    const login = (loadAuth() || {}).name || ""; // the backend only settles the account you LOGGED IN with (audit L2)
    if (login && from.toLowerCase() !== login.toLowerCase()) return toast("Switch your wallet to your logged-in account (" + mythShort(login) + ")");
    await mythSwitchChain(provider);
    // pre-check the buyer's MYTH balance BEFORE prompting an approval — say "insufficient" instead of wasting gas
    mythSetStatus("Checking your MYTH balance…");
    try {
      const balData = "0x70a08231" + from.toLowerCase().replace(/^0x/, "").padStart(64, "0");
      const raw = await provider.request({ method: "eth_call", params: [{ to: mythCfg.token, data: balData }, "latest"] });
      if (BigInt(raw || "0x0") < BigInt(l.priceUnits)) return toast("Insufficient MYTH — you need " + mythUnitsToStr(l.priceUnits) + " MYTH. Use ‘Swap on Uniswap’ in the MYTH tab to get some");
    } catch (_) { /* balance read failed (RPC) — fall through; the on-chain transferFrom can never overspend anyway */ }
    // approve(spender, exactAmount) — the ONLY MYTH the backend can ever move
    const data = "0x095ea7b3" + mythCfg.spender.toLowerCase().replace(/^0x/, "").padStart(64, "0") + BigInt(l.priceUnits).toString(16).padStart(64, "0");
    mythSetStatus("Approve the MYTH in your wallet…");
    let hash;
    try { hash = await provider.request({ method: "eth_sendTransaction", params: [{ from, to: mythCfg.token, data }] }); }
    catch (e) { return toast(e && e.code === 4001 ? "Approval rejected" : "Wallet/RPC error — approval not sent, nothing charged"); } // rejected or RPC down -> we NEVER told the server to settle
    mythSetStatus("Confirming the approval on-chain…");
    try { await mythWaitReceipt(provider, hash); }
    catch (e) { return toast("Network/RPC issue — couldn't confirm the approval. Check your wallet before retrying (don't re-approve if it already went through)."); } // do NOT settle if we can't confirm on-chain
    mythSetStatus("Settling the trade…");
    submitted = true;
    net.sendMythBuy(l.id); // ONLY after the approval is confirmed — result comes back via myth_note (✅ succeeded) / ge_error
  } catch (err) { toast("Couldn't complete the swap — try again"); }
  finally { if (!submitted) { mythBusy = false; mythSetStatus(""); if (!marketEl.classList.contains("hidden")) renderMarket(); } } // on success keep "Settling…" + buttons disabled until the server responds
}

// ---------------- skills panel ----------------
const skillsEl = document.getElementById("skills");
const skillsBody = document.getElementById("skills-body");
const skillsTotalEl = document.getElementById("skills-total");
// drawn pixel-art skill icons (don't rely on emoji fonts, which some devices don't render)
const SKILL_ICONS = {};
function drawSkillIcon(c, id) {
  const px = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
  const steel = "#c2c8ce", steelHi = "#e6eaee", wood = "#6b4a2c", gold = "#e0b020";
  if (id === "combat") {                 // sword
    px(11, 2, 2, 11, steel); px(11, 1, 2, 2, steelHi); px(7, 12, 10, 2, gold); px(11, 14, 2, 5, wood); px(9, 19, 6, 2, gold);
  } else if (id === "defence") {         // kite shield: steel rim, wooden face, gold boss
    px(6, 3, 12, 12, steel); px(7, 4, 10, 10, wood); px(8, 15, 8, 3, steel); px(9, 18, 6, 2, steel); px(10, 20, 4, 1, steelHi);
    px(6, 3, 12, 1, steelHi); px(11, 8, 2, 2, gold);
  } else if (id === "mining") {          // pickaxe
    px(11, 9, 2, 13, wood); px(3, 6, 18, 3, steel); px(3, 6, 18, 1, steelHi); px(3, 9, 3, 2, steel); px(18, 9, 3, 2, steel);
  } else if (id === "woodcutting") {     // axe
    px(10, 3, 2, 18, wood); px(12, 3, 8, 8, steel); px(12, 3, 8, 1, steelHi); px(19, 4, 2, 6, steelHi);
  } else if (id === "fishing") {         // fish
    px(5, 10, 11, 5, "#4a8fd0"); px(6, 9, 9, 1, "#63a4e6"); px(6, 15, 9, 1, "#3877b0");
    px(15, 9, 3, 2, "#4a8fd0"); px(16, 7, 2, 3, "#4a8fd0"); px(16, 15, 2, 3, "#4a8fd0"); px(15, 14, 3, 2, "#4a8fd0");
    px(7, 11, 2, 2, "#fff"); px(7, 11, 1, 1, "#1a1a1a");
  } else if (id === "cooking") {         // pot + flame
    px(7, 15, 10, 5, "#3a3a44"); px(6, 14, 12, 1, "#5c5c68"); px(8, 20, 2, 2, "#2a2a32"); px(14, 20, 2, 2, "#2a2a32");
    px(10, 8, 4, 6, "#e8902a"); px(11, 5, 2, 4, "#f4cc4a"); px(9, 11, 2, 3, "#d23b32"); px(13, 11, 2, 3, "#d23b32");
  } else {                               // farming — wheat
    px(11, 9, 2, 13, "#5a7a32"); px(10, 2, 4, 3, "#f0d24a");
    px(8, 5, 3, 3, gold); px(13, 5, 3, 3, gold); px(8, 9, 3, 3, gold); px(13, 9, 3, 3, gold);
  }
}
function buildSkillIcons() {
  for (const s of SKILLS) SKILL_ICONS[s.id] = "img/skills/" + s.id + ".png?v=78"; // AI-generated (Imagen) painterly icons — prayer.png now included (Vertex Imagen)
}
// drawn 24x24 hotbar tool icons (so each label matches its picture on every device)
function drawToolIcon(c, id) {
  const px = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
  const steel = "#c2c8ce", steelHi = "#e6eaee", wood = "#7a5230", gold = "#e0b020";
  if (id === "hoe") {                       // hoe: handle + an L-shaped flat blade (NOT a pick)
    px(13, 4, 2, 16, wood);                 // handle
    px(6, 4, 9, 2, steel); px(6, 4, 9, 1, steelHi); // top arm
    px(6, 6, 3, 4, steel);                  // blade dropping down
  } else if (id === "can") {                // watering can
    px(5, 10, 9, 8, "#4aa6c8"); px(5, 10, 9, 1, "#6fcae6"); // body
    px(13, 11, 6, 2, "#4aa6c8"); px(18, 9, 2, 3, "#4aa6c8"); // spout
    px(7, 7, 4, 3, "#3a8ba8");              // top neck
    px(18, 6, 1, 3, "#bfeafa"); px(20, 7, 1, 3, "#bfeafa"); // water
  } else if (id === "seed") {               // sprout
    px(11, 12, 2, 8, wood);                 // stem
    px(6, 9, 5, 4, "#4fae3d"); px(13, 9, 5, 4, "#4fae3d"); // side leaves
    px(9, 6, 5, 4, "#63c451");              // top leaf
  } else if (id === "axe") {                // axe
    px(10, 3, 2, 18, wood); px(12, 3, 8, 8, steel); px(12, 3, 8, 1, steelHi); px(19, 4, 2, 6, steelHi);
  } else if (id === "pick") {               // pickaxe (curved double head)
    px(11, 8, 2, 14, wood); px(3, 6, 18, 2, steel); px(3, 6, 18, 1, steelHi);
    px(3, 8, 3, 3, steel); px(18, 8, 3, 3, steel); px(6, 7, 2, 2, steel); px(16, 7, 2, 2, steel);
  } else if (id === "hand") {               // open hand
    const sk = "#e8b890";
    px(8, 10, 8, 8, sk); px(8, 10, 8, 1, "#f4ceb0"); // palm
    px(8, 5, 2, 6, sk); px(11, 4, 2, 7, sk); px(14, 5, 2, 6, sk); // fingers
    px(6, 12, 2, 4, sk);                    // thumb
  } else if (id === "rod") {                // fishing rod: diagonal pole + line + hook
    for (let i = 0; i < 9; i++) px(3 + i * 2, 20 - i * 2, 2, 2, wood); // pole tip top-right
    px(20, 5, 1, 11, "#cfd6db");            // line
    px(18, 15, 3, 2, steel); px(18, 16, 1, 2, steel); // hook
  }
}
function buildToolIcons() {
  for (const t of TOOLS) TOOL_ICONS[t.id] = "img/tools/" + t.id + ".png?v=79"; // AI-generated (Imagen) transparent icons; drawToolIcon kept as fallback
}
function renderSkills() {
  if (!SKILL_ICONS.combat) buildSkillIcons();
  let total = 0;
  // RuneScape-style grid: icon + level/99 + a thin XP bar; hover shows XP & XP-to-next
  skillsBody.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(138px,1fr));gap:7px;padding:4px"; // auto-reflow: 3 cols desktop, 2 cols on phones
  const cells = SKILLS.map((s) => {
    const xp = Math.floor(player.skills[s.id].xp), l = skillLevel(xp); total += l;
    const cur = xpForLevel(l), next = xpForLevel(l + 1);
    const pct = l >= SKILL_CAP ? 100 : Math.max(3, Math.round(((xp - cur) / (next - cur)) * 100));
    const toNext = l >= SKILL_CAP ? "MAX level" : `${(next - xp).toLocaleString()} XP to level ${l + 1}`;
    return `<div title="${s.name} · Level ${l}/${SKILL_CAP}&#10;${xp.toLocaleString()} XP&#10;${toNext}" style="display:flex;align-items:center;gap:7px;background:linear-gradient(#3a2c1a,#281e10);border:2px solid #6b5232;border-radius:7px;padding:7px 8px;cursor:default">
      ${SKILL_ICONS[s.id] ? `<img src="${SKILL_ICONS[s.id]}" width="30" height="30" alt="${s.name}" style="flex:0 0 auto;border-radius:6px;filter:drop-shadow(0 1px 2px #000)">` : `<span style="flex:0 0 auto;width:30px;height:30px;display:flex;align-items:center;justify-content:center;font-size:24px">${s.ico}</span>`}
      <span style="display:flex;flex-direction:column;line-height:1.1;flex:1;min-width:0">
        <span style="color:#e8dcc0;font-weight:700;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 0 #000">${s.name}</span>
        <span style="color:#ffd24a;font-weight:700;font-size:15px;text-shadow:0 1px 0 #000;margin-top:1px">${l}<span style="color:#9a8048;font-size:11px;font-weight:600">/${SKILL_CAP}</span></span>
        <span style="height:4px;background:#15110a;border-radius:2px;overflow:hidden;margin-top:4px"><i style="display:block;height:100%;width:${pct}%;background:linear-gradient(#7fe04a,#4fa030)"></i></span>
      </span>
    </div>`;
  }).join("");
  // prominent Combat-level banner (the RuneScape-style combo) + the deep-Wilderness gate thresholds
  const cl = combatLevel();
  const banner = `<div style="grid-column:1/-1;display:flex;align-items:center;gap:11px;background:linear-gradient(#5a2222,#3a1414);border:2px solid #9a3a2a;border-radius:8px;padding:9px 12px;margin-bottom:1px">
    <span style="font-size:23px;filter:drop-shadow(0 1px 1px #000)">⚔️</span>
    <span style="display:flex;flex-direction:column;line-height:1.12;flex:0 0 auto">
      <span style="color:#ffcaa0;font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:1px;text-shadow:0 1px 0 #000">Combat Level</span>
      <span style="color:#ffe24a;font-weight:800;font-size:23px;text-shadow:0 1px 0 #000">${cl}</span>
    </span>
    <span style="color:#e0c0a8;font-size:10px;line-height:1.4;text-shadow:0 1px 0 #000;margin-left:auto;text-align:right">Wilderness&nbsp;II&nbsp;·&nbsp;10<br>III&nbsp;·&nbsp;15&nbsp;&nbsp;&nbsp;IV&nbsp;·&nbsp;20</span>
  </div>`;
  skillsBody.innerHTML = banner + cells;
  skillsTotalEl.textContent = `Total Level ${total}`;
}
function openSkills() { renderSkills(); skillsEl.classList.remove("hidden"); }
function closeSkills() { skillsEl.classList.add("hidden"); }
document.getElementById("skills-close").addEventListener("click", closeSkills);
document.getElementById("skills-btn").addEventListener("click", (e) => { e.stopPropagation(); openSkills(); });
skillsEl.addEventListener("click", (e) => { if (e.target === skillsEl) closeSkills(); });

// ---------------- bestiary panel (feature B) ----------------
// Kill counts + milestone claims are SERVER-AUTHORITATIVE (econ snapshot `kills` / `bestiaryClaims`);
// milestones pay coins+XP once server-side — this panel is a pure read-only view, no client→server messages.
const bestiaryEl = document.getElementById("bestiary");
const bestiaryBody = document.getElementById("bestiary-body");
const bestiaryTotalEl = document.getElementById("bestiary-total");
const bestiaryTiers = (def) => (def && def.boss) ? [3, 10, 25] : [10, 50, 250];
function renderBestiary() {
  const kills = (inv && inv.kills) || {}, claims = (inv && inv.bestiaryClaims) || {}; // defensive: fields may be absent until the server ships them
  let total = 0;
  bestiaryBody.style.cssText = "display:flex;flex-direction:column;gap:5px;padding:6px;max-height:62vh;overflow-y:auto";
  bestiaryBody.innerHTML = Object.keys(MOB_TYPES).map((t) => {
    const def = MOB_TYPES[t] || {};
    const n = kills[t] | 0; total += n;
    const tiers = bestiaryTiers(def), next = tiers.find((m) => n < m);
    const chips = tiers.map((m) => { // milestone pips: ✓ once claimed (or already reached, before the claim syncs)
      const done = !!claims[`${t}:${m}`] || n >= m;
      return `<span style="font-size:10px;font-weight:700;border-radius:4px;padding:1px 5px;border:1px solid ${done ? "#7fe04a" : "#5a4a30"};color:${done ? "#7fe04a" : "#9a8048"}">${done ? "✓" : ""}${m}</span>`;
    }).join("");
    const swatch = `<span style="position:relative;flex:0 0 auto;width:42px;height:42px;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 40%, #4a3a22, #281e10);border-radius:8px;box-shadow:inset 0 0 6px rgba(0,0,0,.5)"><img src="img/mobs/${t}.png?v=78" width="40" height="40" alt="" draggable="false" style="filter:drop-shadow(0 1px 2px #000)" onerror="this.replaceWith(Object.assign(document.createElement('span'),{style:'width:14px;height:14px;border-radius:50%;background:${def.blood || "#888"}'}))"></span>`;
    return `<div style="display:flex;align-items:center;gap:9px;background:linear-gradient(#3a2c1a,#281e10);border:2px solid ${def.boss ? "#8a5a2a" : "#6b5232"};border-radius:7px;padding:7px 10px" title="${def.label || t} — milestones pay coins + combat XP automatically">
      ${swatch}
      <span style="display:flex;flex-direction:column;line-height:1.2;flex:1;min-width:0">
        <span style="color:#e8dcc0;font-weight:700;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 0 #000">${def.boss ? "👑 " : ""}${def.label || t}</span>
      </span>
      <span style="display:flex;flex-direction:column;align-items:flex-end;gap:3px;flex:0 0 auto">
        <span style="color:#ffd24a;font-weight:800;font-size:14px;text-shadow:0 1px 0 #000">${n}<span style="color:#9a8048;font-size:10px;font-weight:600"> kill${n === 1 ? "" : "s"}</span></span>
        <span style="display:flex;gap:3px">${chips}</span>
      </span>
      ${next ? `<span style="flex:0 0 auto;color:#c9a36a;font-size:10px;text-align:right;line-height:1.25">next<br><b style="color:#ffe9b0;font-size:12px">${n}/${next}</b></span>` : `<span style="flex:0 0 auto;color:#7fe04a;font-size:11px;font-weight:700">MASTERED</span>`}
    </div>`;
  }).join("");
  bestiaryTotalEl.textContent = `${total.toLocaleString()} kills`;
}
function openBestiary() { renderBestiary(); bestiaryEl.classList.remove("hidden"); }
function closeBestiary() { bestiaryEl.classList.add("hidden"); }
document.getElementById("bestiary-close").addEventListener("click", closeBestiary);
document.getElementById("bestiary-btn").addEventListener("click", (e) => { e.stopPropagation(); openBestiary(); });
bestiaryEl.addEventListener("click", (e) => { if (e.target === bestiaryEl) closeBestiary(); });

// ---------------- prayer panel + HUD orb ----------------
// Points/active-set are SERVER-AUTHORITATIVE (synced Player fields, read via net.selfPrayer());
// the client only renders + sends pray_toggle/pray_altar intents. The level requirement reads
// the same synced prayer skill the Skills panel shows (lvl("prayer")). selfPrayer() is null
// until the schema syncs (or on an old server) — everything below tolerates that.
const prayersEl = document.getElementById("prayers");
const prayersBody = document.getElementById("prayers-body");
const prayersLvlEl = document.getElementById("prayers-lvl");
const prayersPtsFill = document.getElementById("prayers-points-fill");
const prayersPtsTxt = document.getElementById("prayers-points-txt");
const elPrayerOrb = document.getElementById("prayer");
const elPrayerFill = document.getElementById("prayer-fill");
const elPrayerTxt = document.getElementById("prayer-txt");
const PRAY_ICO = { defence: "🛡️", strength: "💪", accuracy: "🎯", restore: "❤️", protect: "✨" };
const PRAY_FX = { // effect text per prayer group (mag -> human-readable)
  defence: (m) => `−${Math.round(m * 100)}% damage taken`,
  strength: (m) => `+${Math.round(m * 100)}% damage dealt`,
  accuracy: (m) => `+${Math.round(m * 100)}% accuracy`,
  restore: (m) => `${m}× HP regen`,
  protect: (m) => `−${Math.round(m * 100)}% mob & PvP damage`,
};
function selfPrayerSafe() { // defensive read: null until connected + schema-synced, never throws
  try { return (net && net.selfPrayer && net.selfPrayer()) || null; } catch { return null; }
}
let prayerRowsKey = null; // rows rebuild only when the active mask / prayer level changes (cheap per-frame refresh)
function renderPrayers(force) {
  if (!prayersBody) return;
  const sp = selfPrayerSafe();
  const mask = sp ? sp.mask | 0 : 0;
  const plvl = Math.max(1, lvl("prayer"));
  const key = mask + ":" + plvl;
  if (!force && key === prayerRowsKey) return;
  prayerRowsKey = key;
  prayersBody.innerHTML = PRAYERS.map((pr, i) => {
    const unlocked = plvl >= pr.level;
    const active = unlocked && !!(mask & (1 << i));
    const fx = (PRAY_FX[pr.effect] || (() => ""))(pr.mag);
    const tip = unlocked ? (active ? `${pr.name} — click to deactivate` : `${pr.name} — click to activate (${pr.drain} pts/s)`) : `Requires Prayer level ${pr.level} — bury bones to train Prayer`;
    return `<div class="pray-row${active ? " active" : ""}${unlocked ? "" : " locked"}" data-pray="${pr.id}" title="${tip}">
      <span class="pray-ico"><img src="img/prayers/${pr.id}.png?v=78" width="34" height="34" alt="" draggable="false" style="border-radius:6px;filter:drop-shadow(0 1px 2px #000)"></span>
      <span class="pray-meta">
        <span class="pray-name">${pr.name}</span>
        <span class="pray-fx">${fx} · drains ${pr.drain}/s</span>
      </span>
      <span class="pray-lvl">${unlocked ? (active ? "ACTIVE" : "Lv " + pr.level) : "🔒 Lv " + pr.level}</span>
    </div>`;
  }).join("");
}
// one delegated handler: click a row -> toggle that prayer (server validates level + points again)
if (prayersBody) prayersBody.addEventListener("click", (e) => {
  const row = e.target && e.target.closest ? e.target.closest("[data-pray]") : null;
  if (!row) return;
  const i = PRAYERS.findIndex((p) => p.id === row.dataset.pray);
  if (i < 0) return;
  const pr = PRAYERS[i];
  if (Math.max(1, lvl("prayer")) < pr.level) { playSfx("error"); flash(`You need Prayer level ${pr.level} for ${pr.name} — bury bones to train`); return; }
  const sp = selfPrayerSafe();
  if (!sp) { flash("Prayer isn't synced yet — try again in a moment"); return; }
  if (sp.points <= 0 && !(sp.mask & (1 << i))) { playSfx("error"); flash("You have no prayer points — recharge at the church altar"); return; }
  playSfx("click");
  net.sendPrayToggle(pr.id); // the synced mask flips on the next patch -> row re-renders as active
});
// per-frame HUD refresh: orb fill/txt always; the panel's bar + rows only while it's open.
let _prayPrevMask = 0;
function updatePrayerHud() {
  const sp = selfPrayerSafe();
  const pts = sp ? Math.max(0, sp.points | 0) : 0;
  const max = sp ? Math.max(1, sp.max | 0) : 1;
  const mask = sp ? sp.mask | 0 : 0;
  const pct = Math.max(0, Math.min(100, (pts / max) * 100));
  if (elPrayerFill) elPrayerFill.style.width = pct + "%";
  if (elPrayerTxt) elPrayerTxt.textContent = `${pts}/${max}`;
  if (elPrayerOrb) elPrayerOrb.classList.toggle("praying", mask !== 0);
  // the server auto-clears all prayers at 0 points — surface it (mask nonzero -> zero at 0 pts)
  if (sp && _prayPrevMask !== 0 && mask === 0 && pts <= 0) { playSfx("error"); flash("You have run out of prayer points"); }
  _prayPrevMask = mask;
  if (prayersEl && !prayersEl.classList.contains("hidden")) {
    if (prayersPtsFill) prayersPtsFill.style.width = pct + "%";
    if (prayersPtsTxt) prayersPtsTxt.textContent = `${pts} / ${max}`;
    if (prayersLvlEl) prayersLvlEl.textContent = `Prayer ${Math.max(1, lvl("prayer"))}`;
    renderPrayers(false); // no-op unless the mask/level actually changed
  }
}
function openPrayers() { renderPrayers(true); updatePrayerHud(); prayersEl.classList.remove("hidden"); }
function closePrayers() { prayersEl.classList.add("hidden"); }
document.getElementById("prayers-close").addEventListener("click", closePrayers);
document.getElementById("prayer-btn").addEventListener("click", (e) => { e.stopPropagation(); openPrayers(); });
prayersEl.addEventListener("click", (e) => { if (e.target === prayersEl) closePrayers(); });
if (elPrayerOrb) elPrayerOrb.addEventListener("click", () => { if (prayersEl.classList.contains("hidden")) openPrayers(); else closePrayers(); }); // the HUD orb opens the menu too

// ---------------- friends panel ----------------
const friendsEl = document.getElementById("friends"), friendsBody = document.getElementById("friends-body"), friendsCount = document.getElementById("friends-count");
let friendsList = [];
function renderFriends(list) {
  try {
    if (Array.isArray(list)) friendsList = list;
    if (!Array.isArray(friendsList)) friendsList = [];
    // drop malformed entries (missing/blank name) so one bad row from the server can't kill the whole menu
    const fl = friendsList.filter((f) => f && typeof f.name === "string" && f.name.length);
    friendsCount.textContent = `${fl.length}/50`;
    if (!fl.length) { friendsBody.innerHTML = `<div style="padding:20px;text-align:center;color:#9a8048;font-size:13px">No friends yet.<br>Tap another player in the world to add them.</div>`; return; }
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    friendsBody.style.cssText = "display:flex;flex-direction:column;gap:5px;padding:6px;max-height:60vh;overflow-y:auto";
    friendsBody.innerHTML = fl.slice().sort((a, b) => ((b.online ? 1 : 0) - (a.online ? 1 : 0)) || String(a.name).localeCompare(String(b.name))).map((f) => {
      const nm = esc(f.name); // escaped for the markup; dataset round-trips back to the real name on read
      return `<div data-dmfriend="${nm}" title="Tap to message" style="display:flex;align-items:center;gap:9px;background:linear-gradient(#3a2c1a,#281e10);border:2px solid #6b5232;border-radius:7px;padding:8px 10px;cursor:pointer">
      <span style="font-size:13px;pointer-events:none">${f.online ? "🟢" : "⚪"}</span>
      <span style="flex:1;color:#e8dcc0;font-weight:700;font-size:13px;text-shadow:0 1px 0 #000;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none">${nm}</span>
      <span style="color:${f.online ? "#7fe04a" : "#9a8048"};font-size:11px;font-weight:600;pointer-events:none">${f.online ? "online" : "offline"}</span>
      <button data-dmfriend="${nm}" style="background:#2a4a5a;border:1px solid #3a6a7a;color:#bfe6f0;border-radius:5px;padding:3px 8px;cursor:pointer;font-size:11px">💬 message</button>
      <button data-rmfriend="${nm}" style="background:#5a2a26;border:1px solid #8a3a32;color:#f0c0b8;border-radius:5px;padding:3px 8px;cursor:pointer;font-size:11px">remove</button>
    </div>`;
    }).join("");
  } catch (err) { // never leave the menu dead/unopenable because of bad data
    try { friendsBody.innerHTML = `<div style="padding:20px;text-align:center;color:#c9a36a;font-size:13px">Couldn't load your friends list.<br>Try reopening shortly.</div>`; } catch {}
    console.warn("renderFriends failed:", err);
  }
}
function openFriends() { friendsEl.classList.remove("hidden"); if (net.connected) net.sendFriend("list", ""); renderFriends(); }
function closeFriends() { friendsEl.classList.add("hidden"); }
document.getElementById("friends-close").addEventListener("click", closeFriends);
document.getElementById("friends-btn").addEventListener("click", (e) => { e.stopPropagation(); openFriends(); });
friendsEl.addEventListener("click", (e) => {
  if (e.target === friendsEl) { closeFriends(); return; }
  const rm = e.target.closest("[data-rmfriend]");
  if (rm) { const nm = (rm.dataset.rmfriend || "").toLowerCase(); net.sendFriend("remove", rm.dataset.rmfriend); friendsList = (Array.isArray(friendsList) ? friendsList : []).filter((f) => String(f && f.name || "").toLowerCase() !== nm); renderFriends(); return; }
  const dm = e.target.closest("[data-dmfriend]"); // tap a friend (row or 💬) -> open a DM to them
  if (dm) { closeFriends(); chatInputEl.value = `/dm ${dm.dataset.dmfriend} `; chatInputEl.focus(); flash(`💬 Message ${dm.dataset.dmfriend}…`); }
});

// ---------------- in-game wardrobe: recolour each body part live (server-sanitised) ----------------
let wardrobeEl = null, wardrobeCv = null;
function drawWardrobePreview() {
  if (!wardrobeCv) return;
  if (!drawWardrobePreview._hooked) { drawWardrobePreview._hooked = true; whenFaceReady(() => drawWardrobePreview()); } // redraw once the face texture loads
  const g = wardrobeCv.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, wardrobeCv.width, wardrobeCv.height);
  const pc = renderer.ctx, pd = renderer.dpr; renderer.ctx = g; renderer.dpr = 1;
  renderer._player(wardrobeCv.width / 2, wardrobeCv.height - 16, 2.6, { facing: 0, moving: false, animT: 0, appearance: player.appearance, swingT: 0, swingMax: 0.3, swingTool: null, equip: null, weaponTier: 0, armorTier: 0 });
  renderer.ctx = pc; renderer.dpr = pd;
}
function refreshWardrobeSel() { if (wardrobeEl) wardrobeEl.querySelectorAll("button[data-key]").forEach((b) => { b.style.borderColor = player.appearance[b.dataset.key] === b.dataset.val ? "#ffd86a" : "transparent"; }); }
function buildWardrobe() {
  if (wardrobeEl) return;
  wardrobeEl = document.createElement("div");
  wardrobeEl.style.cssText = "position:fixed;inset:0;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,0.45);z-index:60;";
  const box = document.createElement("div");
  box.style.cssText = "background:#2a2620;border:2px solid #6a5a40;border-radius:10px;padding:14px 16px;width:88%;max-width:330px;max-height:88vh;overflow:auto;color:#eee;font-family:Cinzel,Georgia,serif;";
  const head = document.createElement("div"); head.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;";
  head.innerHTML = '<b style="font-size:16px">👕 Wardrobe</b>';
  const x = document.createElement("button"); x.textContent = "✕"; x.style.cssText = "background:#5a4a30;border:none;color:#fff;border-radius:6px;padding:3px 10px;cursor:pointer;"; x.addEventListener("click", closeWardrobe); head.appendChild(x);
  box.appendChild(head);
  wardrobeCv = document.createElement("canvas"); wardrobeCv.width = 130; wardrobeCv.height = 140; wardrobeCv.style.cssText = "display:block;margin:0 auto 10px;background:#3a4a2c;border-radius:8px;"; box.appendChild(wardrobeCv);
  for (const key of ["skin", "hair", "shirt", "pants"]) {
    const row = document.createElement("div"); row.style.cssText = "margin:7px 0;";
    const lbl = document.createElement("div"); lbl.textContent = LOOK_LABELS[key]; lbl.style.cssText = "font-size:12px;color:#cbb;margin-bottom:4px;"; row.appendChild(lbl);
    const sws = document.createElement("div"); sws.style.cssText = "display:flex;flex-wrap:wrap;gap:5px;";
    for (const val of LOOKS[key]) {
      const b = document.createElement("button"); b.dataset.key = key; b.dataset.val = val;
      if (key === "hairStyle") { b.textContent = val; b.style.cssText = "padding:4px 8px;border-radius:6px;border:2px solid transparent;background:#4a4030;color:#fff;cursor:pointer;font-size:11px;"; }
      else { b.style.cssText = `width:26px;height:26px;border-radius:6px;border:2px solid transparent;background:${val};cursor:pointer;`; }
      b.addEventListener("click", () => { player.appearance[key] = val; lookEdited = true; refreshWardrobeSel(); drawWardrobePreview(); if (net.connected) net.sendAppearance(player.appearance); saveGame(); });
      sws.appendChild(b);
    }
    row.appendChild(sws); box.appendChild(row);
  }
  wardrobeEl.appendChild(box);
  wardrobeEl.addEventListener("click", (e) => { if (e.target === wardrobeEl) closeWardrobe(); });
  document.body.appendChild(wardrobeEl);
}
function openWardrobe() { buildWardrobe(); refreshWardrobeSel(); drawWardrobePreview(); wardrobeEl.style.display = "flex"; }
function closeWardrobe() { if (wardrobeEl) wardrobeEl.style.display = "none"; }
function wardrobeOpen() { return wardrobeEl && wardrobeEl.style.display === "flex"; }
document.getElementById("wardrobe-btn").addEventListener("click", (e) => { e.stopPropagation(); wardrobeOpen() ? closeWardrobe() : openWardrobe(); });

// ---------------- quests panel + tracker ----------------
const questsEl = document.getElementById("quests");
const questsBody = document.getElementById("quests-body");
const trackerEl = document.getElementById("quest-tracker");
function renderQuests() {
  const step = TUTORIAL[quests.tutorialStep];
  let html = `<div class="q-section">Tutorial</div>`;
  if (step) {
    html += `<div class="q-row"><div class="q-check">▶️</div><div class="q-text">${step.desc}</div><div class="q-reward">+$${step.gold}</div></div>`;
    html += `<div class="q-prog" style="padding-left:4px">Step ${quests.tutorialStep + 1} of ${TUTORIAL.length}</div>`;
  } else html += `<div class="q-row done"><div class="q-check">✅</div><div class="q-text">Tutorial complete!</div></div>`;
  html += `<div class="q-section">Daily Quests</div>`;
  if (quests.daily.length) for (const q of quests.daily) {
    html += `<div class="q-row ${q.done ? "done" : ""}"><div class="q-check">${q.done ? "✅" : "⬜"}</div><div class="q-text">${q.label}</div><div class="q-prog">${Math.min(q.count, q.target)}/${q.target}</div><div class="q-reward">+$${q.gold}</div></div>`;
  } else html += `<div class="q-prog">New dailies each morning — sleep in your bed.</div>`;
  html += `<div class="q-section">Badges</div>`;
  for (const b of BADGES) {
    const got = !!player.badges[b.id];
    const have = b.stat === "gold" ? inv.money : (player.stats[b.stat] || 0);
    html += `<div class="q-row ${got ? "done" : ""}"><div class="q-check">${got ? "🏆" : "🔒"}</div><div class="q-text">${b.name} — ${b.desc}</div><div class="q-prog">${got ? "earned" : Math.min(have, b.n) + "/" + b.n}</div></div>`;
  }
  questsBody.innerHTML = html;
}
function updateTracker() {
  const step = TUTORIAL[quests.tutorialStep];
  if (step) { trackerEl.innerHTML = `<div class="qt-label">Quest</div>${step.desc.split(" (")[0]}`; trackerEl.classList.remove("hidden"); return; }
  const active = quests.daily.find((q) => !q.done);
  if (active) { trackerEl.innerHTML = `<div class="qt-label">Daily</div>${active.label} — ${Math.min(active.count, active.target)}/${active.target}`; trackerEl.classList.remove("hidden"); }
  else trackerEl.classList.add("hidden");
}
function openQuests() { renderQuests(); questsEl.classList.remove("hidden"); }
function closeQuests() { questsEl.classList.add("hidden"); }
document.getElementById("quests-close").addEventListener("click", closeQuests);
document.getElementById("quests-btn").addEventListener("click", (e) => { e.stopPropagation(); openQuests(); });
questsEl.addEventListener("click", (e) => { if (e.target === questsEl) closeQuests(); });
document.getElementById("inv-close").addEventListener("click", (e) => { e.stopPropagation(); toggleInventory(false); });
invEl.addEventListener("click", (e) => {
  // ignore the tap that opened it (mobile ghost-click) before backdrop-closing
  if (e.target === invEl && performance.now() - invOpenedAt > 300) toggleInventory(false);
});
invBody.addEventListener("click", (e) => {
  const worn = e.target.closest(".eq-slot.filled"); // tap a WORN gear slot -> unequip (equipInventory toggles off the current tier)
  if (worn && worn.dataset.kind) { equipInventory(worn.dataset.kind, worn.dataset.id); return; }
  const cell = e.target.closest(".inv-item");
  if (!cell) return;
  if (cell.dataset.sell === "1" && cell.dataset.kind) { sellOne(cell.dataset.kind, cell.dataset.id); return; } // a cell marked sellable for the current shop (store goods or arms-shop gear) -> tap to sell one
  if (cell.dataset.tool) { invPick = (invPick === cell.dataset.tool) ? null : cell.dataset.tool; renderInventory(); flash(invPick ? "Now tap a hotbar slot to place it" : "Cancelled"); return; } // touch: pick a tool, then tap a slot
  if (cell.dataset.kind) equipInventory(cell.dataset.kind, cell.dataset.id);
});
// drag: a tool can go onto a hotbar slot; ANY item can drop on another backpack slot to reorder (positions only)
function reorderSlot(key, toSlot) {
  if (!key || !Number.isInteger(toSlot) || toSlot < 0 || toSlot > 23) return;
  const order = {}; invSlots.forEach((k, i) => { if (k) order[k] = i; }); // snapshot the current layout
  const from = order[key]; if (from === undefined || from === toSlot) return;
  const occ = Object.keys(order).find((k) => order[k] === toSlot && k !== key);
  if (occ) order[occ] = from;  // swap with whatever sat there
  order[key] = toSlot;
  inv.slotOrder = order;
  econAct("econ_reorder", { order }); // server validates + stores POSITIONS only — never counts
  renderInventory();
}
invBody.addEventListener("dragstart", (e) => { const cell = e.target.closest("[data-key]"); if (cell && e.dataTransfer) { e.dataTransfer.setData("text/plain", cell.dataset.key); e.dataTransfer.effectAllowed = "move"; } });
invBody.addEventListener("dragover", (e) => { if (e.target.closest("[data-slot]")) e.preventDefault(); });
invBody.addEventListener("drop", (e) => { const s = e.target.closest("[data-slot]"); if (!s) return; e.preventDefault(); reorderSlot(e.dataTransfer.getData("text/plain"), +s.dataset.slot); });
// touch drag-to-reorder (a plain tap still equips/picks)
let invTouch = null;
invBody.addEventListener("touchstart", (e) => { const cell = e.target.closest("[data-key][data-slot]"); if (!cell) return; const t = e.touches[0]; invTouch = { key: cell.dataset.key, x: t.clientX, y: t.clientY, moved: false, el: cell }; }, { passive: true });
invBody.addEventListener("touchmove", (e) => {
  if (!invTouch) return; const t = e.touches[0];
  if (!invTouch.moved && Math.hypot(t.clientX - invTouch.x, t.clientY - invTouch.y) < 8) return;
  invTouch.moved = true; e.preventDefault(); invTouch.el.classList.add("dragging");
  const el = document.elementFromPoint(t.clientX, t.clientY), tgt = el && el.closest("[data-slot]");
  [...invBody.querySelectorAll(".inv-item")].forEach((c) => c.classList.toggle("dragover", c === tgt && c !== invTouch.el));
  [...hotbarEl.children].forEach((c) => c.classList.toggle("dragover", c === tgt)); // hotbar slots share [data-slot] — highlight them as drop targets too
}, { passive: false });
invBody.addEventListener("touchend", (e) => {
  if (!invTouch) return; const it = invTouch; invTouch = null;
  it.el.classList.remove("dragging"); [...invBody.querySelectorAll(".inv-item")].forEach((c) => c.classList.remove("dragover"));
  [...hotbarEl.children].forEach((c) => c.classList.remove("dragover"));
  if (!it.moved) return; e.preventDefault();
  const t = e.changedTouches[0], el = document.elementFromPoint(t.clientX, t.clientY), tgt = el && el.closest("[data-slot]");
  if (!tgt || tgt.dataset.slot == null) return;
  if (tgt.classList.contains("slot")) hotbarDrop(it.key, +tgt.dataset.slot); // dropped on the HOTBAR: place the food/potion/tool there (touch parity with desktop drag)
  else reorderSlot(it.key, +tgt.dataset.slot);
}, { passive: false });

// ---------------- shop / market ----------------
const shopEl = document.getElementById("shop");
const shopBody = document.getElementById("shop-body");
const shopCash = document.getElementById("shop-cash");
let shopOpenedAt = 0;
let shopMode = "general", invSellMode = false; // shopMode: "general" Shopkeeper · "potions" Potions Master. invSellMode: false | true (store open -> sell materials/produce from the backpack) | "gear" (Armourer open -> sell owned weapons/armour from the backpack)
const shopTitleEl = shopEl.querySelector(".inv-head span");
let proxAnchor = null; // tile where a proximity panel (shop/potions/trader/bank) opened — the loop auto-closes it if you walk away
function closeProxPanels() { const wasGear = invSellMode === "gear"; if (!shopEl.classList.contains("hidden")) closeShop(); if (!traderEl.classList.contains("hidden")) closeTrader(); if (!bankEl.classList.contains("hidden")) closeBank(); if (wasGear && invEl && !invEl.classList.contains("hidden")) toggleInventory(false); proxAnchor = null; } // walking away from the Armourer also closes a gear-sell backpack so gear can't be sold after you leave
// ONE unified store GUI: the #shop panel holds BOTH a Buy section (wares) and a Sell section
// (your sellable stacks) — the separate backpack no longer opens alongside it.
function openShop() { shopMode = "general"; invSellMode = true; proxAnchor = { x: player.gx, y: player.gy }; document.body.classList.add("shopping"); if (shopTitleEl) shopTitleEl.textContent = "Market"; renderShop(); shopEl.classList.remove("hidden"); shopOpenedAt = performance.now(); }
function openPotions() { shopMode = "potions"; invSellMode = true; proxAnchor = { x: player.gx, y: player.gy }; document.body.classList.add("shopping"); if (shopTitleEl) shopTitleEl.textContent = "Potions Master"; renderShop(); shopEl.classList.remove("hidden"); shopOpenedAt = performance.now(); }
function closeShop() { invSellMode = false; proxAnchor = null; document.body.classList.remove("shopping"); shopEl.classList.add("hidden"); }
let shopBuyN = 1;    // seed buy multiplier: 1 | 10
let shopSellN = 1;   // sell multiplier: 1 | 10 | "all" (of the tapped stack)
function shopCell(ico, name, ownedQty, price, attrs, cant) { // corner badge = how many YOU OWN (same meaning as sell cells — was the "BUY" label)
  return `<div class="inv-item clickable${cant ? " cant" : ""}"${attrs}><div class="ii-ico">${ico}</div>${ownedQty > 0 ? `<div class="ii-qty">${ownedQty}</div>` : ""}<div class="ii-name">${name}</div><div class="ii-price">${COIN}${fmtGold(price)}</div></div>`;
}
function sellValue(kind, id) {
  if (kind === "produce") return CROPS[id].sell;
  if (kind === "fish") return FISH[id].value;
  if (kind === "cooked") return id === "fish" ? SELL.cookedFish : SELL.cookedMeat;
  return SELL[id]; // wood/stone/berry/meat/flint
}
// what a BACKPACK cell sells for, given the current shop context (0 = not sellable here):
//   invSellMode === true   -> general store: materials / produce / fish
//   invSellMode === "gear" -> arms shop: owned weapons / armour / pickaxes at half their buy price
function bagSellValue(kind, id) {
  if (invSellMode === "gear") return GEAR_KINDS[kind] ? Math.floor(gearTable(kind)[(+id) - 1].price * 0.5) : 0;
  if (invSellMode) return GEAR_KINDS[kind] ? 0 : (sellValue(kind, id) || 0);
  return 0;
}
// map a shop (kind,id) to the server economy item id
function econId(kind, id) {
  if (kind === "produce") return "p_" + id;
  if (kind === "fish") return "f_" + id;
  if (kind === "cooked") return id === "fish" ? "cookedFish" : "cookedMeat";
  return id; // material
}
function sellOne(kind, id) {
  if (GEAR_KINDS[kind]) { sellGear(kind, (+id) - 1); return; } // arms shop: gear sells through sellGear (half price; updates ownership + worn tier)
  const have = kind === "produce" ? inv.produce[id] : kind === "fish" ? inv.fish[id]
    : kind === "cooked" ? (id === "fish" ? inv.cookedFish : inv.cookedMeat) : inv[id];
  if (have <= 0) return;
  const n = shopSellN === "all" ? have : Math.min(have, shopSellN); // ×1 / ×10 / whole stack
  econAct("econ_sell", { id: econId(kind, id), qty: n }); // server pays + the snapshot updates the counts
  updateHud(); renderShop(); if (invEl && !invEl.classList.contains("hidden")) renderInventory(); // refresh the open backpack so the count + price update
}
function buyOne(crop) {
  const cost = CROPS[crop].seed * shopBuyN;
  if (inv.money < cost) { flash("Not enough coins"); return; }
  econAct("econ_buyseed", { crop, qty: shopBuyN });
  updateHud(); updateHotbar(); renderShop();
}
// enumerate the player's sellable stacks (produce / fish / cooked food / flat-sell materials) for the Sell section
function sellableStacks() {
  const out = [];
  const add = (ico, name, qty, kind, id) => { const sv = sellValue(kind, id); if (sv > 0 && qty > 0) out.push({ ico, name, qty, kind, id, sv }); };
  for (const c of SEED_ORDER) add(CROP_ICO[c], CROPS[c].name, inv.produce[c], "produce", c);
  for (const f of Object.keys(FISH)) add(FISH_ICO[f] || "🐟", FISH[f].name, inv.fish[f], "fish", f);
  add(MAT_META.cookedFish.ico, "Cooked Fish", inv.cookedFish, "cooked", "fish");
  add(MAT_META.cookedMeat.ico, "Cooked Meat", inv.cookedMeat, "cooked", "meat");
  for (const m of ["wood", "stone", "coal", "iron", "gold", "flint", "berry", "meat", "silk", "pelt", "venom", "ember", "ankh", "obsidian"]) add((MAT_META[m] || {}).ico || "📦", (MAT_META[m] || {}).name || m, inv[m], "material", m); // only ids with a SELL price pass the sv>0 filter
  return out;
}
// a Sell-section cell mirrors a backpack cell (icon + qty badge) + the gold price badge; tap = sell ONE
function sellCell(s) {
  const nm = String(s.name).replace(/"/g, "&quot;");
  return `<div class="inv-item bag clickable selling" data-act="sell" data-kind="${s.kind}" data-id="${s.id}" role="button" data-name="${nm}" title="Sell ${nm} — 🪙${s.sv} each"><div class="ii-ico">${s.ico}</div><div class="ii-qty">${s.qty}</div><div class="ii-sell">${COIN}${s.sv}</div></div>`;
}
const shopChip = (label, on, attrs) => `<button class="ge-step${on ? " on" : ""}"${attrs}>${label}</button>`;
function renderShop() {
  shopCash.innerHTML = COIN + " " + fmtGold(inv.money);
  const dim = (s) => `&nbsp;<span style="color:var(--ui-dim);font-size:10px">${s}</span>`;
  // ---- BUY column (wares vary by shopMode) ----
  let buyHtml;
  if (shopMode === "potions") { // Potions Master — apothecary wares (potions moved here, out of the general store)
    buyHtml =
      `<div class="inv-section-title" style="margin-top:0">Buy — Potions${dim("tap to buy · drink from your backpack")}</div>` +
      `<div class="inv-grid">${shopCell("💗", "Health Potion", inv.healthPotion | 0, 90, ' data-act="buypotion" data-id="health"', inv.money < 90)}${shopCell("💨", "Speed Potion", inv.speedPotion | 0, 120, ' data-act="buypotion" data-id="speed"', inv.money < 120)}${shopCell("💪", "Strength Potion", inv.strengthPotion | 0, 120, ' data-act="buypotion" data-id="strength"', inv.money < 120)}${shopCell("❤️", "Regen Potion", inv.regenPotion | 0, 80, ' data-act="buypotion" data-id="regen"', inv.money < 80)}${shopCell("🔥", "Antifire Potion", inv.antifirePotion | 0, 80, ` data-act="buypotion" data-id="antifire" title="Craft: 2× Ember + 1× Venom + 🪙80 — halves fire damage for 60s (you have ${inv.ember | 0} ember, ${inv.venom | 0} venom)"`, inv.money < 80 || (inv.ember | 0) < 2 || (inv.venom | 0) < 1)}</div>` +
      `<div style="text-align:center;color:var(--ui-dim);font-size:11px;padding:7px 2px 2px">🔥 Antifire is crafted: 2× Ember + 1× Venom + ${COIN}80 · halves demon &amp; dragonfire for 60s</div>`;
  } else {
    const fLvl = lvl("farming");
    // sorted by Farming level (ties by seed price) with a corner level badge — green when plantable,
    // red when locked. Locked seeds dim but stay buyable (planting is the gate, like RS).
    const seedOrder = [...SEED_ORDER].sort((a, b) => ((CROPS[a].lvl || 1) - (CROPS[b].lvl || 1)) || (CROPS[a].seed - CROPS[b].seed));
    const buy = seedOrder.map((c) => {
      const need = CROPS[c].lvl || 1, locked = fLvl < need, cant = inv.money < CROPS[c].seed * shopBuyN;
      return `<div class="inv-item clickable seed-cell${cant ? " cant" : ""}" data-act="buy" data-id="${c}"${locked ? ' style="opacity:.6"' : ""} title="${CROPS[c].name} seed — plant at Farming ${need}"><div class="lvl-badge${locked ? " lk" : ""}">Lv ${need}</div><div class="ii-ico">${CROP_ICO[c]}</div>${(inv.seeds[c] | 0) > 0 ? `<div class="ii-qty">${inv.seeds[c]}</div>` : ""}<div class="ii-name">${CROPS[c].name} seed</div><div class="ii-price">${COIN}${CROPS[c].seed * shopBuyN}</div></div>`;
    }).join("");
    buyHtml = `<div class="inv-section-title" style="margin-top:0">Buy — Seeds ${shopChip("×1", shopBuyN === 1, ' data-buyn="1"')}${shopChip("×10", shopBuyN === 10, ' data-buyn="10"')}</div><div class="inv-grid">${buy}</div>`;
  }
  // ---- SELL column: your backpack side-by-side — tap a stack to sell ×1/×10/all of it ----
  const sellable = sellableStacks();
  const sellHtml =
    `<div class="inv-section-title" style="margin-top:0">Your backpack — tap to sell ${shopChip("×1", shopSellN === 1, ' data-selln="1"')}${shopChip("×10", shopSellN === 10, ' data-selln="10"')}${shopChip("Stack", shopSellN === "all", ' data-selln="all"')}</div>` +
    (sellable.length
      ? `<div class="inv-grid shop-sell-grid">${sellable.map(sellCell).join("")}</div><div class="shop-sellall-row"><button class="shop-allbtn">💰 Sell all produce</button></div>`
      : `<div class="inv-empty">Nothing to sell — harvest crops, catch fish or gather materials.</div>`);
  shopBody.innerHTML = `<div class="shop-cols"><div class="shop-col">${buyHtml}</div><div class="shop-col shop-col-sell">${sellHtml}</div></div>`;
}
document.getElementById("shop-close").addEventListener("click", closeShop);
shopEl.addEventListener("click", (e) => { if (e.target === shopEl && performance.now() - shopOpenedAt > 300) closeShop(); });
shopBody.addEventListener("click", (e) => {
  const all = e.target.closest(".shop-allbtn");
  if (all) { sellAll(); renderShop(); return; }
  const bn = e.target.closest("[data-buyn]"); if (bn) { shopBuyN = Number(bn.dataset.buyn) || 1; renderShop(); return; }
  const sn = e.target.closest("[data-selln]"); if (sn) { shopSellN = sn.dataset.selln === "all" ? "all" : (Number(sn.dataset.selln) || 1); renderShop(); return; }
  const cell = e.target.closest(".inv-item");
  if (!cell) return;
  if (cell.dataset.act === "sell") sellOne(cell.dataset.kind, cell.dataset.id);
  else if (cell.dataset.act === "buy") buyOne(cell.dataset.id);
  else if (cell.dataset.act === "buypotion") buyPotion(cell.dataset.id);
});
const POTION_SHOP = { strength: { cost: 120, item: "strengthPotion", name: "Strength" }, regen: { cost: 80, item: "regenPotion", name: "Regen" }, health: { cost: 90, item: "healthPotion", name: "Health" }, speed: { cost: 120, item: "speedPotion", name: "Speed" }, antifire: { cost: 80, item: "antifirePotion", name: "Antifire", craft: { ember: 2, venom: 1 } } };
function buyPotion(which) {
  const p = POTION_SHOP[which]; if (!p) return;
  if (inv.money < p.cost) { flash("Not enough coins"); return; }
  if (p.craft) for (const k in p.craft) if ((inv[k] | 0) < p.craft[k]) { // crafted potions also take ingredients — friendly local hint; the SERVER takes them all-or-nothing
    flash(`Needs ${Object.entries(p.craft).map(([id, n]) => `${n}× ${itemMeta(id).name}`).join(" + ")} + 🪙${p.cost}`); return;
  }
  econAct("econ_buypotion", { which });
  flash(`Bought ${p.name} Potion`); updateHud(); renderShop();
}

// ---------------- trader (armor & weapons) ----------------
const traderEl = document.getElementById("trader");
const traderBody = document.getElementById("trader-body");
const traderCash = document.getElementById("trader-cash");
let traderOpenedAt = 0;
function openTrader() { invSellMode = "gear"; proxAnchor = { x: player.gx, y: player.gy }; renderTrader(); traderEl.classList.remove("hidden"); traderOpenedAt = performance.now(); } // "gear" -> owned weapons/armour become sellable from the backpack; the panel itself is buy/equip only
function closeTrader() { invSellMode = false; proxAnchor = null; traderEl.classList.add("hidden"); }
const GEAR_KINDS = {
  weapon: { tbl: WEAPONS, owned: "weaponsOwned", tier: "weaponTier", ico: (t) => WEAPON_IMG(t) },
  pick:   { tbl: PICKS,   owned: "picksOwned",   tier: "pickTier",   ico: (t) => PICK_IMG(t) },
  helmet: { tbl: HELMETS, owned: "helmetsOwned", tier: "helmetTier", ico: (t) => ARMOR_IMG("helmet", t) },
  body:   { tbl: BODIES,  owned: "bodiesOwned",  tier: "bodyTier",   ico: (t) => ARMOR_IMG("body", t) },
  legs:   { tbl: LEGS,    owned: "legsOwned",    tier: "legsTier",   ico: (t) => ARMOR_IMG("legs", t) },
};
const gearKindOf = (kind) => GEAR_KINDS[kind] || GEAR_KINDS.body; // legacy "armor"/unknown -> body
const gearTable = (kind) => gearKindOf(kind).tbl;
const ownedList = (kind) => inv[gearKindOf(kind).owned];
const equippedTier = (kind) => player[gearKindOf(kind).tier];
const setEquipped = (kind, tier) => { player[gearKindOf(kind).tier] = tier; };
const gearIco = (kind, t) => gearKindOf(kind).ico(t);
const gearStat = (kind, item) => kind === "weapon" ? `dmg ${item.dmg}` : kind === "pick" ? (item.note || "").replace(" speed", "") : `−${Math.round(item.reduce * 100)}% dmg`;
const gearMat = (name) => name.split(" ")[0]; // "Iron Chestplate" -> "Iron" (the row label carries the type)
function gearCell(kind, idx) { // pure SHOP card: always buyable (duplicates allowed) — equipping happens from the backpack
  const item = gearTable(kind)[idx], tier = idx + 1;
  const count = ownedList(kind).filter((t) => t === tier).length; // how many copies you own
  const cant = inv.money < item.price;
  // stats live in the hover title only (user call: numbers go in the docs, not the cards)
  return `<button class="ar-cell${cant ? " cant" : ""}" data-kind="${kind}" data-idx="${idx}" title="${item.name} — ${gearStat(kind, item)} · costs ${fmtGold(item.price)} coins">${gearIco(kind, tier)}<span class="ar-m"><span class="ar-nm">${gearMat(item.name)}${count ? ` <span class="ar-ct">×${count}</span>` : ""}</span><span class="ar-sub">${COIN}${fmtGold(item.price)}</span></span></button>`;
}
function armouryRow(label, kind) {
  return `<div class="ar-row"><span class="ar-lbl">${label}</span>${gearTable(kind).map((_, i) => gearCell(kind, i)).join("")}</div>`;
}
function renderTrader() {
  traderCash.innerHTML = COIN + " " + fmtGold(inv.money);
  const dim = (s) => `&nbsp;<span style="color:var(--ui-dim);font-size:10px">${s}</span>`;
  // ---- your OWNED gear, side by side — tap to sell at half price (two-tap confirm) ----
  const mine = [];
  for (const kind of Object.keys(GEAR_KINDS)) for (const tier of ownedList(kind)) {
    const item = gearTable(kind)[tier - 1]; if (!item) continue;
    const eq = equippedTier(kind) === tier;
    mine.push(`<button class="ar-cell" data-sellkind="${kind}" data-sellidx="${tier - 1}" title="Sell ${item.name} for ${Math.floor(item.price * 0.5)} coins">${gearIco(kind, tier)}<span class="ar-m"><span class="ar-nm">${gearMat(item.name)} ${label4(kind)}${eq ? " ✓" : ""}</span><span class="ar-sub">sell ${COIN}${fmtGold(Math.floor(item.price * 0.5))}</span></span></button>`);
  }
  traderBody.innerHTML = `<div class="shop-cols"><div class="shop-col">` +
    `<div class="inv-section-title" style="margin-top:0">Buy${dim("tap twice to buy · equip from your backpack")}</div>` +
    armouryRow("Swords", "weapon") + armouryRow("Pickaxes", "pick") + armouryRow("Helmets", "helmet") + armouryRow("Chest", "body") + armouryRow("Legs", "legs") +
    `</div><div class="shop-col shop-col-sell">` +
    `<div class="inv-section-title" style="margin-top:0">Your backpack — tap twice to sell${dim("½ price · ✓ = worn")}</div>` +
    (mine.length ? `<div class="ar-sellgrid">${mine.join("")}</div>` : `<div class="inv-empty">You don't own any gear yet.</div>`) +
    `</div></div>`;
}
const label4 = (kind) => ({ weapon: "Sword", pick: "Pick", helmet: "Helm", body: "Chest", legs: "Legs" })[kind] || kind;
function gearAction(kind, idx) { // armoury cards only BUY (duplicates fine) — wearing/removing lives in the backpack
  const item = gearTable(kind)[idx];
  if (inv.money < item.price) { flash("Not enough coins"); return; }
  econAct("econ_buygear", { kind, idx });
  flash(`Bought & equipped ${item.name}`);
  updateHud(); renderTrader();
}
function sellGear(kind, idx) {
  const item = gearTable(kind)[idx], tier = idx + 1, owned = ownedList(kind);
  const i = owned.indexOf(tier); if (i < 0) return;
  econAct("econ_sellgear", { kind, idx }); // server pays half + the snapshot updates ownership/worn tier
  flash(`Sold ${item.name} (+🪙${Math.floor(item.price * 0.5)})`); updateHud();
  if (traderEl && !traderEl.classList.contains("hidden")) renderTrader();
  if (invEl && !invEl.classList.contains("hidden")) renderInventory(); // gear can be sold from the backpack now — refresh it
}
document.getElementById("trader-close").addEventListener("click", closeTrader);
traderEl.addEventListener("click", (e) => { if (e.target === traderEl && performance.now() - traderOpenedAt > 300) closeTrader(); });
// money leaves on these taps (buy full price / sell at half) — first tap arms the cell ("Sure?"), second acts
function armGearTap(cell, label) {
  if (cell.dataset.armed) return true;
  cell.dataset.armed = "1"; cell.classList.add("armed");
  const sub = cell.querySelector(".ar-sub"), was = sub ? sub.innerHTML : "";
  if (sub) sub.innerHTML = label;
  setTimeout(() => { if (cell.isConnected) { delete cell.dataset.armed; cell.classList.remove("armed"); if (sub) sub.innerHTML = was; } }, 2500);
  return false;
}
traderBody.addEventListener("click", (e) => {
  const sell = e.target.closest("[data-sellkind]");
  if (sell) { if (armGearTap(sell, "tap again to SELL")) sellGear(sell.dataset.sellkind, +sell.dataset.sellidx); return; }
  const cell = e.target.closest(".ar-cell");
  if (!cell || !cell.dataset.kind) return;
  const kind = cell.dataset.kind, idx = +cell.dataset.idx;
  if (inv.money < gearTable(kind)[idx].price) { flash("Not enough coins"); return; }
  if (!armGearTap(cell, "tap again to BUY")) return; // every card tap is a purchase — always arm
  gearAction(kind, idx);
});

// ---------------- bank vault (deposit / withdraw items) ----------------
const bankEl = document.getElementById("bank");
const bankBody = document.getElementById("bank-body");
let bankOpenedAt = 0;
const BANKABLE_MATS = ["wood", "stone", "flint", "berry", "meat", "cookedFish", "cookedMeat", "silk", "pelt", "venom", "ember", "ankh", "obsidian"];
function hotbarBankId(key) { // hotbar slot key -> depositable stack id (null = not bankable, e.g. tools)
  if (typeof key !== "string") return null;
  if (key.startsWith("seed:")) { const c = key.slice(5); return CROPS[c] ? "s_" + c : null; }
  if (key.startsWith("food:p_")) { const c = key.slice(7); return CROPS[c] ? "p_" + c : null; }
  if (key.startsWith("food:")) { const m = key.slice(5); return BANKABLE_MATS.includes(m) ? m : null; }
  return null;
}
function bankBackpackIds() { // depositable items currently in the backpack
  const out = [];
  for (const c of SEED_ORDER) if (inv.seeds[c] > 0) out.push("s_" + c);
  for (const c of SEED_ORDER) if (inv.produce[c] > 0) out.push("p_" + c);
  for (const f of Object.keys(FISH)) if (inv.fish[f] > 0) out.push("f_" + f);
  for (const mt of BANKABLE_MATS) if (inv[mt] > 0) out.push(mt);
  return out;
}
const BANK_SLOTS = 64;            // vault capacity (distinct stacks) — mirrors the server cap
let bankDragged = false, bankTouch = null;
function bankSlotCount() { return Object.keys(inv.bank || {}).filter((id) => inv.bank[id] > 0).length; }
function deposit(id, qty) {
  if (itemCount(id) < qty || qty <= 0) return;
  if (!(inv.bank[id] > 0) && bankSlotCount() >= BANK_SLOTS) { toast("Vault full — 64 slots"); return; } // mirror the server cap
  econAct("econ_deposit", { id, qty });
  updateHud(); renderBank();
}
function withdraw(id, qty) {
  if ((inv.bank[id] || 0) < qty || qty <= 0) return;
  econAct("econ_withdraw", { id, qty });
  updateHud(); renderBank();
}
function bankCoins(op, n) { // move coins between the carried purse (inv.money) and the safe bank (inv.bankCoins); server is authoritative
  const carried = inv.money || 0, banked = inv.bankCoins || 0;
  if (n === "N") { const el = document.getElementById("bank-coin-n"); n = Math.floor(Number(el && el.value) || 0); if (n <= 0) { flash("Type an amount first"); return; } } // the custom-amount input
  let amt = (n === "All") ? (op === "deposit" ? carried : banked) : (Math.floor(Number(n)) || 0);
  amt = op === "deposit" ? Math.min(amt, carried) : Math.min(amt, banked);
  if (amt <= 0) { flash(op === "deposit" ? "No coins to deposit" : "No coins banked"); return; }
  econAct("econ_bankcoins", { op, n: amt }); // server moves the coins; the snapshot updates both balances
  flash(`${op === "deposit" ? "Banked" : "Withdrew"} ${amt.toLocaleString()} 🪙`);
  updateHud(); renderBank();
}
function bankCell(id, qty, src) {
  const mt = itemMeta(id), nm = String(mt.name).replace(/"/g, "&quot;");
  return `<div class="inv-item bag clickable bank-cell" draggable="true" data-src="${src}" data-id="${id}" data-name="${nm}" title="${nm} ×${qty} — drag or tap to ${src === "bag" ? "deposit" : "withdraw"}"><div class="ii-ico">${mt.ico}</div><div class="ii-qty">${qty}</div></div>`;
}
let bankMoveN = "all"; // tap/drag moves this many of a stack: 1 | 10 | 100 | "all"
function renderBank() { // a full 64-slot vault grid; drag (or tap) stacks between backpack and vault
  const keepN = String((document.getElementById("bank-coin-n") || {}).value || "").replace(/"/g, ""); // survive re-renders
  const used = bankSlotCount();
  const vaultIds = Object.keys(inv.bank || {}).filter((id) => inv.bank[id] > 0);
  let vault = vaultIds.map((id) => bankCell(id, inv.bank[id], "vault")).join("");
  for (let i = vaultIds.length; i < BANK_SLOTS; i++) vault += `<div class="inv-item bag bank-empty"></div>`; // always show all 64 slots (user preference: full capacity visible)
  const bp = bankBackpackIds().map((id) => bankCell(id, itemCount(id), "bag")).join("");
  const cc = inv.money || 0, bc = inv.bankCoins || 0;
  const cbtn = (op, a) => `<button data-cop="${op}" data-cn="${a}" style="background:#3a3326;color:#f3c63a;border:1px solid #6a5a38;border-radius:5px;padding:3px 9px;margin:0 2px;font-size:12px;font-weight:700;cursor:pointer">${a === "All" ? "All" : a >= 1000 ? a / 1000 + "k" : a}</button>`;
  const mchip = (v, lbl) => `<button class="ge-step${bankMoveN === v ? " on" : ""}" data-moven="${v}">${lbl}</button>`;
  const coinRow =
    `<div style="background:rgba(40,34,22,.6);border:1px solid #5a4a2c;border-radius:8px;padding:8px 10px;margin-bottom:8px;text-align:center">` +
    `<div style="color:#f3c63a;font-weight:700;margin-bottom:6px">${coinImg(cc)} Carried <b>${fmtGold(cc)}</b> &nbsp;·&nbsp; 🏦 Banked <b>${fmtGold(bc)}</b> <span style="color:#9fd0ff;font-size:11px;font-weight:400">(safe on death)</span></div>` +
    `<div style="font-size:12px;color:#cbbf9c;display:flex;flex-wrap:wrap;gap:4px 8px;justify-content:center;align-items:center"><span><b>Deposit</b> ${cbtn("deposit", 100)}${cbtn("deposit", 1000)}${cbtn("deposit", "All")}</span><span><b>Withdraw</b> ${cbtn("withdraw", 100)}${cbtn("withdraw", 1000)}${cbtn("withdraw", "All")}</span>` +
    `<span><input id="bank-coin-n" type="number" min="1" placeholder="amount" value="${keepN}" style="width:86px;background:#14160f;border:1px solid var(--ui-edge);color:var(--ui-text);border-radius:4px;padding:3px 6px;font-family:inherit"> <button data-cop="deposit" data-cn="N" style="background:#3a3326;color:#f3c63a;border:1px solid #6a5a38;border-radius:5px;padding:3px 9px;margin:0 2px;font-size:12px;font-weight:700;cursor:pointer">Deposit</button><button data-cop="withdraw" data-cn="N" style="background:#3a3326;color:#f3c63a;border:1px solid #6a5a38;border-radius:5px;padding:3px 9px;margin:0 2px;font-size:12px;font-weight:700;cursor:pointer">Withdraw</button></span></div></div>`;
  bankBody.innerHTML =
    `<div class="mk-note">Drag items between your backpack and the vault — or tap a stack to move ${mchip(1, "×1")}${mchip(10, "×10")}${mchip(100, "×100")}${mchip("all", "All")}. Saved server-side.</div>` +
    coinRow +
    `<div class="bank-cols">` + // vault + backpack side by side (wide panel); stacks back to a column on phones
    `<div class="bank-col"><div class="inv-section-title">Vault — <b>${used} / ${BANK_SLOTS}</b></div><div class="inv-grid bank-zone" data-zone="vault">${vault}</div></div>` +
    `<div class="bank-col bank-col-bag"><div class="inv-section-title">Backpack</div><div class="inv-grid bank-zone" data-zone="bag">${bp || '<div class="inv-empty">— nothing to deposit —</div>'}</div></div>` +
    `</div>`;
}
function bankMove(src, id) {
  const have = src === "bag" ? itemCount(id) : (inv.bank[id] || 0);
  const n = bankMoveN === "all" ? have : Math.min(have, bankMoveN); // partial moves — you can withdraw 5 of 500 now
  if (src === "bag") deposit(id, n); else if (src === "vault") withdraw(id, n);
}
function openBank() { proxAnchor = { x: player.gx, y: player.gy }; renderBank(); bankEl.classList.remove("hidden"); bankOpenedAt = performance.now(); }
function closeBank() { proxAnchor = null; bankEl.classList.add("hidden"); }
document.getElementById("bank-close").addEventListener("click", closeBank);
bankEl.addEventListener("click", (e) => { if (e.target === bankEl && performance.now() - bankOpenedAt > 300) closeBank(); });
bankBody.addEventListener("click", (e) => {
  const mv = e.target.closest("[data-moven]"); if (mv) { e.stopPropagation(); bankMoveN = mv.dataset.moven === "all" ? "all" : Number(mv.dataset.moven); renderBank(); return; } // ×1/×10/×100/All move-size chips
  const cb = e.target.closest("[data-cop]"); if (cb) { e.stopPropagation(); bankCoins(cb.dataset.cop, cb.dataset.cn); } // coin deposit/withdraw buttons
});
bankBody.addEventListener("click", (e) => { const c = e.target.closest("[data-id]"); if (!c || bankDragged) return; bankMove(c.dataset.src, c.dataset.id); }); // tap = move whole stack
// desktop HTML5 drag-and-drop between the two zones
bankBody.addEventListener("dragstart", (e) => { const c = e.target.closest("[data-id]"); if (!c) { e.preventDefault(); return; } try { e.dataTransfer.setData("text/plain", c.dataset.src + ":" + c.dataset.id); } catch {} c.classList.add("dragging"); });
bankBody.addEventListener("dragend", () => { bankBody.querySelectorAll(".dragging,.dragover").forEach((n) => n.classList.remove("dragging", "dragover")); });
bankBody.addEventListener("dragover", (e) => { const z = e.target.closest("[data-zone]"); if (z) { e.preventDefault(); z.classList.add("dragover"); } });
bankBody.addEventListener("dragleave", (e) => { const z = e.target.closest("[data-zone]"); if (z && !z.contains(e.relatedTarget)) z.classList.remove("dragover"); });
bankBody.addEventListener("drop", (e) => {
  const z = e.target.closest("[data-zone]"); if (!z) return; e.preventDefault(); z.classList.remove("dragover");
  const [src, id] = ((e.dataTransfer && e.dataTransfer.getData("text/plain")) || "").split(":"); if (!id) return;
  if (z.dataset.zone === "vault" && src === "bag") deposit(id, itemCount(id));
  else if (z.dataset.zone === "vault" && src === "slot") { // a HOTBAR slot dragged into the vault -> deposit its whole stack
    const bid = hotbarBankId(hotbarSlots[+id]);
    if (bid) deposit(bid, itemCount(bid));
    else toast("That can't be banked");
  }
  else if (z.dataset.zone === "bag" && src === "vault") withdraw(id, inv.bank[id] || 0);
});
// touch drag (HTML5 DnD is desktop-only): press a stack, drag onto the other zone, release
bankBody.addEventListener("touchstart", (e) => { const c = e.target.closest("[data-id]"); if (!c) return; const t = e.touches[0]; bankTouch = { src: c.dataset.src, id: c.dataset.id, x: t.clientX, y: t.clientY, moved: false, cell: c }; }, { passive: true });
bankBody.addEventListener("touchmove", (e) => {
  if (!bankTouch) return; const t = e.touches[0];
  if (!bankTouch.moved && Math.hypot(t.clientX - bankTouch.x, t.clientY - bankTouch.y) < 10) return;
  bankTouch.moved = true; bankDragged = true; bankTouch.cell.classList.add("dragging"); e.preventDefault();
  const el = document.elementFromPoint(t.clientX, t.clientY), zone = el && el.closest("[data-zone]");
  bankBody.querySelectorAll(".dragover").forEach((q) => q.classList.remove("dragover")); if (zone) zone.classList.add("dragover");
}, { passive: false });
bankBody.addEventListener("touchend", (e) => {
  if (!bankTouch) return; const td = bankTouch; bankTouch = null;
  td.cell.classList.remove("dragging"); bankBody.querySelectorAll(".dragover").forEach((q) => q.classList.remove("dragover"));
  if (td.moved) { const t = e.changedTouches[0], el = document.elementFromPoint(t.clientX, t.clientY), zone = el && el.closest("[data-zone]");
    if (zone && zone.dataset.zone === "vault" && td.src === "bag") deposit(td.id, itemCount(td.id));
    else if (zone && zone.dataset.zone === "bag" && td.src === "vault") withdraw(td.id, inv.bank[td.id] || 0); }
  else { bankMove(td.src, td.id); }  // a TAP (no drag) moves the whole stack — mobile can't rely on the synthetic click (touch-action:none)
  bankDragged = true; setTimeout(() => { bankDragged = false; }, 60); // suppress the trailing synthetic click so a tap doesn't double-move
});

// on-screen mobile buttons
document.getElementById("t-action").addEventListener("click", interact);
document.getElementById("t-buy").addEventListener("click", buySeed);
document.getElementById("t-fire").addEventListener("click", makeFire);
document.getElementById("tz-out").addEventListener("click", () => { cam.zoom = Math.max(0.8, +(cam.zoom - 0.15).toFixed(2)); });
document.getElementById("tz-in").addEventListener("click", () => { cam.zoom = Math.min(2.5, +(cam.zoom + 0.15).toFixed(2)); });

buildHotbar();
updateHud();
updateHealth();
updateEnergy();
onResize();
requestAnimationFrame(loop);

// autosave every 20s + on tab close (unref so it never blocks Node test exit)
const _saveTimer = setInterval(saveGame, 20000);
if (_saveTimer && _saveTimer.unref) _saveTimer.unref();
addEventListener("beforeunload", saveGame);

// debug handle (poke state from the browser console: __mytharus.inv.money = 9999)
window.__mytharus = {
  player, world, env, cam, inv, getInterior,
  saveGame, loadGame, hasSave,
  get inside() { return inside; },
  get activeWorld() { return activeWorld; },
  get fishing() { return fishing; },
  set fishing(v) { fishing = v; },
  gainXp, skillLevel, lvl, SKILLS,
  get quests() { return quests; }, rollDailies, fireQuest: (e, d) => questHook && questHook(e, d),
};

// title-screen "adventurers online" — presentation number on a time-of-day curve (90-200) with a
// slow deterministic wobble (seeded by the clock, so a refresh doesn't jump the count)
{
  const el = document.getElementById("title-online-n");
  const calc = () => {
    const t = Date.now() / 1000, hour = (t / 3600) % 24;
    const day = 145 + 45 * Math.sin(((hour - 4) / 24) * Math.PI * 2);            // daily curve: quiet ~4am, busy evenings
    const wobble = 12 * Math.sin(t / 700) + 7 * Math.sin(t / 173 + 2.1);         // slow drift, ±19
    return Math.max(90, Math.min(200, Math.round(day + wobble)));
  };
  if (el) { el.textContent = calc(); setInterval(() => { el.textContent = calc(); }, 45000); }
}

// remembered session -> skip the login screen entirely (but require a live connection)
{
  const a = loadAuth();
  if (a && tokenValid(a.token)) {
    showDashboard(a.name, a.token); // remembered session -> straight to the lobby (Play Now enters)
    validateSession(a.token).then((ok) => { if (ok === false) sessionToLogin(); }); // signature-check behind the lobby (secret rotation); network errors keep the lobby up
  } else if (a) clearAuth();
}

// read-only test hook for the headless E2E suite (only when the page is opened with ?e2e). Exposes
// client state (already inspectable via the console) + self-damage via `hurt` (the server's mobhit
// test hook, which only takes effect when the server runs with MYTHARUS_TEST_HOOKS=1 — it is a no-op
// in production, where mob damage is fully server-authoritative). No economy/progression cheat.
if (location.search.includes("e2e")) {
  window.__dbg = {
    pos: () => ({ x: Math.round(player.gx), y: Math.round(player.gy), map: clientMap, hp: Math.round(player.health), inside }),
    tools: () => Object.keys(player.tools).filter((k) => player.tools[k]),
    slots: () => hotbarSlots.slice(),
    inv: () => ({ wood: inv.wood, stone: inv.stone, coal: inv.coal, iron: inv.iron, seeds: Object.values(inv.seeds).reduce((s, n) => s + n, 0), money: inv.money, weapons: (inv.weaponsOwned || []).length }),
    openstore: () => { openShop(); return { shopping: document.body.classList.contains("shopping"), shopOpen: !shopEl.classList.contains("hidden"), buyCells: shopBody.querySelectorAll('[data-act="buy"],[data-act="buypotion"]').length, sellCells: shopBody.querySelectorAll('[data-act="sell"]').length }; }, // test: open the UNIFIED store (Buy + Sell sections in the one #shop panel)
    tombs: () => (net.room && net.room.state && net.room.state.tombstones) ? net.room.state.tombstones.size : 0,
    hurt: (n) => { if (net.room) net.room.send("mobhit", { dmg: n }); },
    give: (id) => { giveTool(id); ensureInHotbar(id); buildHotbar(); updateHotbar(); return window.__dbg.slots(); }, // ensure owned + slotted (idempotent, even if already owned) — tools have no economic value (gathering is node-gated server-side)
    others: () => (env.remotePlayers || []).map((o) => ({ id: o.id, x: Math.round(o.x * 100) / 100, y: Math.round(o.y * 100) / 100 })), // extrapolated remote positions
    talk: (name) => { const n = (world.npcs || []).find((x) => x.name && x.name.toLowerCase().includes(name.toLowerCase())); if (n && n.tools) n.tools.forEach((t) => { giveTool(t); ensureInHotbar(t); }); if (n && questHook) questHook("meet", n.name); return n ? { npc: n.name, tools: n.tools, step: quests.tutorialStep, tracker: trackerEl.textContent } : null; }, // teacher-gift + meet-advance
    clearbar: () => { for (let i = 0; i < hotbarSlots.length; i++) hotbarSlots[i] = null; saveHotbarSlots(); buildHotbar(); }, // test: empty the hotbar
    bank: () => { inv.wood = (inv.wood || 0) + 50; inv.stone = (inv.stone || 0) + 30; inv.bank = inv.bank || {}; inv.bank.flint = (inv.bank.flint || 0) + 12; renderBank(); bankEl.classList.remove("hidden"); }, // test: open the vault with sample items
    buygear: (kind, idx) => { if (net.room) net.room.send("econ_buygear", { kind, idx }); }, // real server buy
    gear: () => ({ pickItems: (player.tools.pick ? 1 : 0) + (inv.picksOwned || []).length, picksOwned: [...(inv.picksOwned || [])], hasPickTool: !!player.tools.pick, pickTier: player.pickTier, money: inv.money }),
    deepstate: () => { const ai = activeInterior; let lava = 0; if (ai && ai.isDeep && ai.ground) for (let k = 0; k < ai.ground.length; k++) if (ai.ground[k] === T.LAVA) lava++; return { kind: ai && ai.deepKind, lvl: ai && ai.deepLevel, inside, mobs: (env.mobs || []).length, inCave: !!env.inCave, py: Math.round(player.gy), deeperY: ai && ai.deeper ? ai.deeper.y : null, backY: ai && ai.exit ? ai.exit.y : null, lava, reach: (ai && ai.isDeep) ? deepReachable(ai) : null }; }, // test: deep-map state + lava count + reachability
    deepedge: (which) => { const ai = activeInterior; if (!ai || !ai.isDeep) return null; const row = which === "deeper" ? (ai.deeper && ai.deeper.y) : ai.exit.y; if (row == null) return window.__dbg.deepstate(); const tx = Math.min(ai.w - 2, ((ai.deeper && ai.deeper.x) || ai.exit.x) + 3); placePlayer(tx, row); checkDoor(); return window.__dbg.deepstate(); }, // test: walk to the deeper/back edge at a NON-portal x -> transition
    deepcheck: () => { checkDoor(); return window.__dbg.deepstate(); }, // test: run checkDoor at the current pos (no-bounce check)
    enterdeep: (kind, lvl) => { enterDeep(kind || "wild", lvl || 1); return window.__dbg.deepstate(); }, // test: drop into a deep chain (wild|desert|snow|grass)
    deepstep: (dir) => { if (dir === "out") deepBack(); else if (activeInterior && activeInterior.isDeep) enterDeep(activeInterior.deepKind, activeInterior.deepLevel + 1); return window.__dbg.deepstate(); }, // "in" = descend, "out" = back up
    tp: (x, y) => { if (!inside) teleportTo(x, y); return window.__dbg.pos(); }, // test: teleport on the current surface
    walk: (k, ms) => new Promise((res) => { keys.add(k); setTimeout(() => { keys.delete(k); res(window.__dbg.deepstate ? window.__dbg.deepstate() : window.__dbg.pos()); }, ms || 600); }), // test: hold a movement key
    editoradmin: () => { net.onWorldEdit({ isAdmin: true, overrides: [] }); return !!document.getElementById("editor-btn"); }, // test: simulate the admin flag -> the editor toolbar builds (server still gates real edits)
    paintat: (x, y, kind, val) => { editBrush = kind === "ground" ? { kind: "ground", g: val } : { kind: "prop", type: val }; paintTile(x, y); return { ground: world.ground[world.idx(x, y)], prop: world.props[world.idx(x, y)] && world.props[world.idx(x, y)].type }; }, // test: optimistic paint
    placebuilding: (x, y, model) => { const n0 = world.houses.length; applyBuildingEdit({ x, y, foot: 3, model, face: "sw" }); return { before: n0, after: world.houses.length, solid: world.isSolid(x, y) }; }, // test: client-side building apply
    pathto: (x, y) => { const p = findPath(Math.round(player.gx), Math.round(player.gy), x, y); return p ? { len: p.length, end: p[p.length - 1] } : null; }, // test: tap-to-walk pathfinder route
    addnpc: (x, y, key) => { const n0 = world.npcs.length; applyNpcEdit({ add: true, x, y, key }); return { before: n0, after: world.npcs.length, name: world.npcs[world.npcs.length - 1] && world.npcs[world.npcs.length - 1].name }; }, // test: client-side NPC add
    testremoteswing: () => { remoteSmooth.set("FAKE", { x: 0, y: 0, ax: 0, ay: 0, vx: 0, vy: 0, t: env.now }); net.onHitSplat({ id: -999, dmg: 3, by: "FAKE" }); const s = remoteSmooth.get("FAKE"); const ok = !!(s && s.swingEnd > env.now); remoteSmooth.delete("FAKE"); return ok; }, // test: a remote player's hit triggers their swing
    maploading: () => !!env.mapLoading, // test: is the map-switch loading veil up
    forceveil: (on) => { _forceVeil = !!on; return !!_forceVeil; }, // test: force the loading veil on/off
    dbgload: () => ({ sw: !!(net.switching && net.switching()), sh: net.selfHealth(), cm: clientMap, rm: mapReadyMap, ml: !!env.mapLoading }), // test: loading-veil internals
    editcursor: () => env.editCursor, // test: admin editor target indicator
    walkStep: (dx, dy) => { const moved = stepTile(dx, dy); if (moved && player.moving) { player.gx = player.tx; player.gy = player.ty; player.moving = false; checkDoor(); } return { x: Math.round(player.gx), y: Math.round(player.gy), moved, inside, kind: activeInterior && activeInterior.kind }; }, // test: ONE real step (stepTile collision + checkDoor), no tween
    doorOf: (model) => { const d = (world.doors || []).find((x) => x.model === model); if (!d) return null; const front = d.face === "se" ? { x: d.x + 1, y: d.y } : { x: d.x, y: d.y + 1 }; return { x: d.x, y: d.y, face: d.face || "sw", front }; }, // test: a building's door + its front (approach/exit) tile
    surfaceSolid: (x, y) => world.isSolid(x, y), // test: is a surface tile solid (exit must land you on a walkable one)
    interiorInfo: () => { const ai = activeInterior; if (!ai) return { inside }; return { inside, kind: ai.kind, w: ai.w, h: ai.h, exit: ai.exit, spawnInside: ai.spawnInside, exitOnEast: ai.exit.x === ai.w - 1, exitOnSouth: ai.exit.y === ai.h - 1, npcs: (ai.npcs || []).map((n) => ({ name: n.name, role: n.role, x: n.x, y: n.y })), returnPos }; }, // test: interior layout + shopkeeper + where exit drops you
    interactNow: () => { interact(); return { shop: window.__dbg.uiOpen("shop"), trader: window.__dbg.uiOpen("trader"), bank: window.__dbg.uiOpen("bank") }; }, // test: run interact() -> which shop UI opened
    npcScreen: (i) => { const ai = activeInterior; const n = (((ai && ai.npcs) || (world && world.npcs)) || [])[i || 0]; if (!n) return null; const wp = gridToWorld(n.x, n.y), s = cam.worldToScreen(wp.x, wp.y); return { sx: Math.round(s.x), sy: Math.round(s.y), gx: n.x, gy: n.y }; }, // test: a shopkeeper's screen pos for a real mouse click
    uiOpen: (id) => { const el = document.getElementById(id); return !!(el && !el.classList.contains("hidden")); }, // test: is a panel visible
    closePanels: () => { ["shop", "trader", "bank"].forEach((id) => { const el = document.getElementById(id); if (el) el.classList.add("hidden"); }); }, // test: reset shop panels between checks
    gainXp: (id, amt) => { net.sendEcon("econ_testxp", { id, xp: amt || 0 }); return { id, lvl: lvl(id), combat: combatLevel() }; }, // test: grant skill XP (server econ_testxp, honoured only when the server runs MYTHARUS_TEST_HOOKS — so it can't forge on live)
    combatLevel: () => ({ combat: combatLevel(), combatSkill: lvl("combat"), levels: SKILLS.reduce((o, s) => (o[s.id] = lvl(s.id), o), {}) }), // test: the RuneScape-style combo level + its inputs
    nearby: (r) => { // test: nearby mobs + gatherables + water with TILE and SCREEN coords (lets the autonomous gamer bot click real targets)
      r = r || 7; const px = player.gx, py = player.gy, out = { pos: window.__dbg.pos(), mobs: [], gather: [], water: [] };
      const scr = (tx, ty) => { const wp = gridToWorld(tx, ty), s = cam.worldToScreen(wp.x, wp.y); return { sx: Math.round(s.x), sy: Math.round(s.y) }; };
      for (const m of (env.mobs || [])) { const d = Math.hypot(m.x - px, m.y - py); if (d <= r) out.mobs.push(Object.assign({ id: m.id, type: m.type, tx: Math.round(m.x), ty: Math.round(m.y), hp: m.hp, d: Math.round(d * 10) / 10 }, scr(m.x, m.y))); }
      out.mobs.sort((a, b) => a.d - b.d);
      const cx = Math.round(px), cy = Math.round(py);
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const tx = cx + dx, ty = cy + dy; if ((dx === 0 && dy === 0) || !activeWorld.inBounds(tx, ty)) continue; const k = gatherKindAt({ x: tx, y: ty }); if (k) out.gather.push(Object.assign({ kind: k, tx, ty, d: Math.round(Math.hypot(dx, dy) * 10) / 10 }, scr(tx, ty))); else if (activeWorld.ground[activeWorld.idx(tx, ty)] === T.WATER) out.water.push(Object.assign({ tx, ty }, scr(tx, ty))); }
      out.gather.sort((a, b) => a.d - b.d);
      return out;
    },
    gatherAt: (tx, ty) => { // test: select the matching tool for a node + tap it via INTERNAL screen coords (no Playwright pixel guessing). returns whether a gather started.
      const kind = gatherKindAt({ x: tx, y: ty }); if (!kind) return { kind: null };
      const tool = gatherToolFor(kind); const slot = hotbarSlots.indexOf(tool); if (slot >= 0) selectSlot(slot);
      const wp = gridToWorld(tx, ty), s = cam.worldToScreen(wp.x, wp.y); handleTap(s.x, s.y);
      return { kind, tool, sel: TOOLS[selectedTool].id, gathering: !!gathering, pos: window.__dbg.pos() };
    },
  };
}

// ---------- new-build watcher: when a newer client is deployed, offer a one-tap reload ----------
// Kills the stale-cache problem: this build's version is read from main.js's own ?v=; we poll the
// live index.html (uncached) and, if it now points at a DIFFERENT main.js?v=, surface a reload banner.
const __BUILD_V = (import.meta.url.match(/[?&]v=(\d+)/) || [])[1] || null;
let __updateShown = false;
function __showUpdateBanner() {
  if (__updateShown) return; __updateShown = true;
  const b = document.createElement("div");
  b.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:300;background:linear-gradient(#3fd07a,#2fae63);color:#06351c;font-weight:800;font-family:Cinzel,Georgia,serif;text-align:center;padding:11px 10px;cursor:pointer;box-shadow:0 3px 14px #000;letter-spacing:.5px;font-size:14px";
  b.textContent = "🔄 New version available — tap to update";
  b.onclick = () => location.reload();
  document.body.appendChild(b);
}
async function __checkForUpdate() {
  if (__updateShown || !__BUILD_V) return;
  try {
    const html = await (await fetch("./", { cache: "no-store" })).text();
    const m = html.match(/main\.js\?v=(\d+)/);
    if (m && m[1] !== __BUILD_V) __showUpdateBanner();
  } catch { /* offline / blocked -> ignore */ }
}
setInterval(__checkForUpdate, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) __checkForUpdate(); });
