// Mytharus multiplayer server — Colyseus authoritative room.
// Players send their position; the server holds the shared state and broadcasts
// deltas to everyone. World-state sync (tiles/crops) will layer on top of this.
import { Server, Room } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { Schema, MapSchema, defineTypes, filterChildren } from "@colyseus/schema";
import { createAuthServer } from "./auth.js";
import { CROPS, FISH, inPvpZone, World, mapBounds, mapIdAt, pieceBiome, LAVA_DEPTH, isCrossCell, T, makeCaveWorld, makeVolcanoWorld, makeDeepMap, CHURCH_ALTAR } from "../js/world.js";
import * as store from "./store.js";
import { verify, sign } from "./token.js";
import { sanitizeLook, DEFAULT_LOOK } from "../js/looks.js";
import { createMarket, serialize as serializeMarket, viewListings, listItem, cancelListing, buyListing } from "./market.js";
import * as ge from "./exchange.js";
import * as myth from "./myth.js";          // on-chain bond<->MYTH settlement (DISABLED until MYTH_* env is set)
import * as mythbond from "./mythbond.js";  // bond<->MYTH marketplace (listings ride in the shared exchange blob)
import { MOB_TYPES, BIOME_SPAWN } from "../js/mobtypes.js";
import { PRAYERS } from "../js/prayers.js"; // shared prayer data — bit i of Player.prayers = PRAYERS[i]
import * as econ from "./economy.js";
import { MAP_BAKED } from "./mapdata.js"; // the committed custom map (DB-reset-proof base; live DB edits layer on top)
import { BALANCE, mobKillXp, maxHit as balanceMaxHit, maxHpFor, hitChance, playerAtkRoll, playerDefRoll, mobAtkRoll, mobDefRoll } from "./balance.js"; // central tunables: mob XP, max-hit, food heals + the 2026-07-10 accuracy/defence/HP rework

const FIRE_FLINT = 1, FIRE_WOOD = 3; // campfire cost (mirrors client FIRE_COST)
// buildable structures: cost to place, refund on pick-up (mirrors client)
const BUILD_COST = { fire: { flint: 1, wood: 3 }, shack: { wood: 50, stone: 20 } };
const BUILD_REFUND = { fire: { wood: 1 }, shack: { wood: 25, stone: 10 } };

const WEAPON_DMG = [16, 28, 44];      // by weaponTier 1..3 (legacy; superseded by maxHitFor)
const maxHitFor = balanceMaxHit; // max-hit table sourced from server/balance.js (BALANCE.maxHit: weaponBase + fistsBase + levelBonus)
const ARMOR_REDUCE = [0.2, 0.4, 0.6]; // by armorTier 1..3
// HP an eaten food restores, SERVER-side (mirrors BALANCE.foodHeal + the client's eat()). Health is
// server-authoritative in combat, so eating must actually heal `p.health` — otherwise a player who
// eats to survive still "dies at full health" because only the server's number counts.
function foodHealFor(id) {
  const fh = BALANCE.foodHeal;
  if (id === "cookedFish") return fh.cookedFish;
  if (id === "cookedMeat") return fh.cookedMeat;
  if (id === "berry") return fh.berry;
  if (id.startsWith("p_")) return fh.produce; // any harvested produce
  return 0;
}

// mobs whose damage the Antifire potion halves (feature D) — the fire-breathing/burning roster
const FIRE_MOBS = new Set(["demon", "dragon", "imp", "obsidian"]);
// Elite variants (feature A): chance a non-boss, non-passive spawn rolls elite (hp x2.5, dmg x1.5,
// XP x3, drops rolled x2). MYTHARUS_ELITE_RATE overrides for tests (=1 forces every eligible spawn).
const ELITE_RATE_ENV = process.env.MYTHARUS_ELITE_RATE !== undefined ? Number(process.env.MYTHARUS_ELITE_RATE) : null;
const ELITE_RATE = 0.05; // elite spawn roll

const WORLD_SEED = 1337;
// Test-only server hooks (e.g. the `mobhit` self-damage hook used to force a death in the suite).
// OFF in production: mob damage is fully server-authoritative (see updateMobs -> "mobattack"), so a
// client must NEVER be able to report its own damage — that let a tampered client force its own death
// on demand anywhere (incl. safe zones) to dump its whole inventory into a lootable tombstone.
const TEST_HOOKS = process.env.MYTHARUS_TEST_HOOKS === "1";
const RECON_GRACE = Math.max(1, Number(process.env.MYTHARUS_RECON_GRACE) || 40); // reconnection grace (s); tests set it low
const MOB_ENTRY_GRACE = Number(process.env.MYTHARUS_MOB_GRACE) || 2500; // ms a player is shielded from mob aggro right after joining / switching maps (tests set it low)
const WORLD = new World(108, 108, WORLD_SEED); // authoritative world (collision); shared by all maps
const CAVE_WORLD = makeCaveWorld();          // the standalone underground mine (its own room/world)
const VOLCANO_WORLD = makeVolcanoWorld();    // the standalone volcano north of the Wilderness (its own room/world)

// ---- admin map editing: sparse TILE OVERRIDES applied on top of the generated surface WORLD, persisted
// in store's `world` table (mutations JSON). Inert unless MYTHARUS_ADMINS lists an account (server-side gate). ----
const WORLD_ID = String(process.env.MYTHARUS_WORLD_ID || "1");
const JOINING = new Set(); // account keys with an authed join mid-flight (synchronous guard — closes the two-tabs-same-instant race across await points) // RS-style worlds: same accounts everywhere, separate rooms/market/GE per world
const ADMINS = new Set((process.env.MYTHARUS_ADMINS || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean));
// admin Bond mint (the supply lever) — env-tunable caps; per-call + per-rolling-window
const BOND_MINT_MAX_PER_CALL = Math.max(1, Math.floor(Number(process.env.MYTHARUS_BOND_MINT_MAX) || 100000));
const BOND_MINT_CAP = Math.max(1, Math.floor(Number(process.env.MYTHARUS_BOND_MINT_CAP) || 1000000));
const BOND_MINT_WINDOW_MS = 24 * 3600_000; // per-day cap window
const PAINT_PROPS = new Set(["tree", "rock", "bush", "cactus", "stump", "fence", "mushroom", "deadtree", "deadbush", "plant"]); // props an admin may place
let TILE_OVERRIDES = []; // [{x,y,g?,p?}]  g=ground tile id · p={type,variant} (or null to clear the prop)
let BUILD_OVERRIDES = []; // [{x,y,foot,model,face}] admin-placed buildings (Stage 2)
// Admin-editable map-connection graph. Each entry: { a, aSide, b, bSide, start, length } where
// side is N|S|E|W. Seeded from the current plus-shaped cross-cell adjacency (full shared edge).
// AUTHORING ONLY for now (the panel visualises + persists these); live movement still uses the
// built-in edge crossing until stage 2 wires this graph in. Persisted in the world mutations blob.
const SURFACE_MAPS = ["1_0", "0_1", "1_1", "2_1", "1_2"]; // the plus of cross cells
function seedConnections() {
  const c = [];
  const link = (a, aSide, b, bSide) => c.push({ a, aSide, b, bSide, start: 0, length: 36 });
  link("1_1", "N", "1_0", "S"); // town <-> Wilderness (north)
  link("1_1", "S", "1_2", "N"); // town <-> Dunes (south)
  link("1_1", "W", "0_1", "E"); // town <-> Snow (west)
  link("1_1", "E", "2_1", "W"); // town <-> Grass (east)
  return c;
}
let MAP_CONN = seedConnections();
let REMOVED = []; // [{t:"bld"|"npc", x, y}] admin-deleted CORE buildings / NPCs (re-applied at boot)
let NPC_ADDED = []; // [{x,y,key}] admin-placed NPCs from NPC_ROSTER
let INT_EDITS = []; // admin furniture edits inside building interiors: [{kind,x,y,p:{type,variant}|null,_t}] — template-level (all buildings of a kind share one 9x7 interior layout)
const INT_KINDS = new Set(["house", "bank", "store", "armory", "apothecary", "church"]);
const FURNITURE = new Set(["table", "barrel", "crate", "shelf", "lamp", "painting", "armchair", "rug", "plant", "stove", "cauldron", "anvil", "forge", "rack", "counter", "altar"]); // placeable indoors (no walls/windows — they define the room shell)
const BUILD_FOOT = { cottage: 3, cabin: 3, bank: 4, store: 3, armory: 3, townhouse: 3, hut: 3, church: 5, apothecary: 3, lodge: 3 }; // valid models -> footprint
function applyOverride(o) {
  if (!WORLD.inBounds(o.x, o.y)) return false;
  const i = WORLD.idx(o.x, o.y);
  if (o.g != null) WORLD.ground[i] = o.g | 0;
  if (o.p !== undefined) WORLD.props[i] = (o.p && o.p.type) ? { type: o.p.type, variant: (o.p.variant | 0), hp: 3 } : null;
  return true;
}
// All worlds share ONE `world` row (same seed, same DB), so an edit made on any world must
// (a) union with the DB copy before saving — never last-writer-wins — and (b) reach the other
// worlds' memory. persistOverrides does (a); the sync poll below does (b).
let persistChain = Promise.resolve(); // serialises read-merge-write so two quick edits can't interleave
let lastLocalEditAt = 0;              // sync poll suppresses "vanished from DB" removals near a local edit (our save may not have landed yet)
// World-edit VERSION: bumped on every map change (local admin edit or cross-world merge). Clients
// echo the version they already hold in join options (wev); a matching version skips the ~22 KB
// overrides payload on map switches — the single biggest chunk of the between-maps load screen.
let WORLD_EDIT_V = Date.now(); // boot-unique base (not 1): a client from a PREVIOUS server boot must never version-match different edits and keep a stale map
function persistOverrides() {
  WORLD_EDIT_V++;
  lastLocalEditAt = Date.now();
  const pendingConn = MAP_CONN; // capture the just-edited map-link graph NOW: the pre-save merge below
                                // reloads the DB and (mergeMutations line ~148) reverts MAP_CONN to the
                                // stale DB copy, which was silently dropping map-link edits before the save.
  persistChain = persistChain.then(async () => {
    try { const w = await store.loadWorld(WORLD_SEED); const ev = mergeMutations(w && w.mutations, { live: true, shrink: true }); for (const r of ROOMS) if (r.world === WORLD) for (const [t, o] of ev) r.broadcast(t, o); } catch {} // shrink here too: NEVER save a stale copy that resurrects a building removed on the other world
    MAP_CONN = pendingConn; // connections have no last-write-wins merge; keep OUR fresh edit so it persists
    await store.saveWorld(WORLD_SEED, { tiles: TILE_OVERRIDES, buildings: BUILD_OVERRIDES, removed: REMOVED, npcs: NPC_ADDED, connections: MAP_CONN, interiors: INT_EDITS }, 1);
  }).catch(() => {});
}
// Build the worldedit join payload. If the client already holds the current edit version (wev
// echoed back in its join options), the heavy arrays (~22 KB of tile/building overrides) are
// OMITTED — the client re-uses its cached copy and only gets the light per-room bits (admin
// flag, connections, live depleted nodes). This is the map-switch load-screen fast path.
function worldEditPayload(room, isAdmin, wev) {
  const depleted = [...room.depletedAt].filter(([, u]) => u > Date.now()).map(([k, u]) => { const c = k.split(","), gx = +c[0], gy = +c[1], pr = room.world.props[room.world.idx(gx, gy)]; return { x: gx, y: gy, type: pr ? pr.type : "tree", remainMs: u - Date.now() }; });
  const base = { isAdmin, v: WORLD_EDIT_V, connections: MAP_CONN, depleted };
  if ((Number(wev) || 0) === WORLD_EDIT_V) return base; // client cache is current -> skip the heavy payload
  return { ...base, overrides: TILE_OVERRIDES, buildings: BUILD_OVERRIDES, removed: REMOVED, npcs: NPC_ADDED, interiors: INT_EDITS };
}
// Fold a DB mutations blob into the override arrays. live=true also mutates WORLD and returns
// [msgType, payload] events to broadcast (same messages the clients already handle for admin
// paints). shrink=true additionally drops admin-placed buildings/NPCs that another world
// un-placed (they exist locally but are gone from the DB copy).
function mergeMutations(mut, { live = false, shrink = false } = {}) {
  const ev = [];
  const dbTiles = Array.isArray(mut) ? mut : (mut && Array.isArray(mut.tiles) ? mut.tiles : []);
  for (const o of dbTiles) {
    const ex = TILE_OVERRIDES.find((t) => t.x === o.x && t.y === o.y);
    if (ex) {
      if (!((o._t || 0) > (ex._t || 0))) continue; // last-write-wins: a stale DB copy must NEVER revert a fresher local paint (repainting an existing cell self-reverted via its own persist's pre-save merge)
      const gDiff = o.g !== undefined && ex.g !== o.g;
      const pDiff = o.p !== undefined && JSON.stringify(ex.p ?? null) !== JSON.stringify(o.p ?? null);
      Object.assign(ex, o);
      if (live && (gDiff || pDiff)) { applyOverride(ex); ev.push(["tileedit", ex]); }
    } else {
      const t = { ...o };
      TILE_OVERRIDES.push(t);
      if (live) { applyOverride(t); ev.push(["tileedit", t]); }
    }
  }
  if (mut && !Array.isArray(mut)) {
    if (Array.isArray(mut.connections)) MAP_CONN = mut.connections; // restore the admin-defined map graph
    // tombstones merge FIRST so the building/npc add-branches below can respect them
    for (const r of (mut.removed || [])) {
      const ex = REMOVED.find((x) => x.t === r.t && x.x === r.x && x.y === r.y);
      if (ex) { if ((r.at || 0) > (ex.at || 0)) ex.at = r.at; continue; } // keep the NEWEST tombstone time
      REMOVED.push({ ...r });
      if (live) {
        if (r.t === "npc" || r.t === "anpc") { WORLD.removeNpc(r.x, r.y); ev.push(["npcedit", { remove: true, x: r.x, y: r.y }]); }
        else { WORLD.removeBuilding(r.x, r.y); ev.push(["buildingedit", { remove: true, x: r.x, y: r.y }]); }
        if (r.t === "abld") BUILD_OVERRIDES = BUILD_OVERRIDES.filter((b) => !(b.x === r.x && b.y === r.y && !(b._at > (r.at || 0))));
        if (r.t === "anpc") NPC_ADDED = NPC_ADDED.filter((n) => !(n.x === r.x && n.y === r.y && !(n._at > (r.at || 0))));
      }
    }
    for (const b0 of (mut.buildings || [])) if (!BUILD_OVERRIDES.some((x) => x.x === b0.x && x.y === b0.y)) {
      if (!((b0._at || 0) > tombAt("abld", b0.x, b0.y))) continue; // tombstoned: this copy was REMOVED after it was placed — never resurrect it
      const b = normBld(b0);
      BUILD_OVERRIDES.push({ ...b });
      if (live && !WORLD.houses.some((h) => h.x === b.x && h.y === b.y)) { WORLD.addBuilding(b); ev.push(["buildingedit", b]); } // houses guard: never stack a duplicate at the same anchor
    }
    for (const n of (mut.npcs || [])) if (!NPC_ADDED.some((x) => x.x === n.x && x.y === n.y)) {
      if (!((n._at || 0) > tombAt("anpc", n.x, n.y))) continue; // tombstoned admin NPC stays removed
      NPC_ADDED.push({ ...n });
      if (live) { WORLD.addNpc(n.x, n.y, n.key); ev.push(["npcedit", { add: true, x: n.x, y: n.y, key: n.key }]); }
    }
    const staleCut = Date.now() - 60000; // entries placed locally in the last 60s are protected (their save may still be in flight)
    if (shrink && Array.isArray(mut.buildings)) for (const b of [...BUILD_OVERRIDES]) if (!mut.buildings.some((x) => x.x === b.x && x.y === b.y) && !(b._at > staleCut)) {
      BUILD_OVERRIDES = BUILD_OVERRIDES.filter((x) => x !== b);
      WORLD.removeBuilding(b.x, b.y); ev.push(["buildingedit", { remove: true, x: b.x, y: b.y }]);
    }
    if (shrink && Array.isArray(mut.npcs)) for (const n of [...NPC_ADDED]) if (!mut.npcs.some((x) => x.x === n.x && x.y === n.y) && !(n._at > staleCut)) {
      NPC_ADDED = NPC_ADDED.filter((x) => x !== n);
      WORLD.removeNpc(n.x, n.y); ev.push(["npcedit", { remove: true, x: n.x, y: n.y }]);
    }
    for (const o of (mut.interiors || [])) { // furniture edits: last-write-wins per (kind, tile)
      const ex = INT_EDITS.find((t) => t.kind === o.kind && t.x === o.x && t.y === o.y);
      if (ex) {
        if (!((o._t || 0) > (ex._t || 0))) continue;
        const changed = JSON.stringify(ex.p ?? null) !== JSON.stringify(o.p ?? null);
        Object.assign(ex, o);
        if (live && changed) ev.push(["interioredit", { kind: ex.kind, x: ex.x, y: ex.y, p: ex.p }]);
      } else {
        INT_EDITS.push({ ...o });
        if (live) ev.push(["interioredit", { kind: o.kind, x: o.x, y: o.y, p: o.p }]);
      }
    }
    reconcileNpcs(); // removals authoritative over stale same-tile additions
  }
  return ev;
}
// the BAKED map (mapdata.js, committed) is the PERMANENT base — applied even if the DB is empty/wiped.
// Live DB edits then merge ON TOP (winning per cell), so a DB reset can never lose the custom map.
const BAKED = (process.env.MYTHARUS_DB || "").startsWith("/tmp/") ? { tiles: [], buildings: [], removed: [], npcs: [] } : MAP_BAKED; // tests (/tmp DB) skip the baked custom map so override-count assertions stay valid
TILE_OVERRIDES = BAKED.tiles.map((o) => ({ ...o }));
BUILD_OVERRIDES = BAKED.buildings.map((o) => ({ ...o }));
REMOVED = BAKED.removed.map((o) => ({ ...o }));
NPC_ADDED = BAKED.npcs.map((o) => ({ ...o }));
function reconcileNpcs() { // removals win over same-tile additions (heals stale add+remove conflicts); anpc tombstones respect a NEWER re-placement
  NPC_ADDED = NPC_ADDED.filter((n) => !REMOVED.some((r) => (r.t === "npc" || (r.t === "anpc" && !(n._at > (r.at || 0)))) && r.x === n.x && r.y === n.y));
}
// Tombstones for ADMIN-placed buildings/NPCs (t:"abld"/"anpc" with a timestamp). Removing an
// admin building used to be encoded only as ABSENCE from the arrays — so the removal's own
// persistOverrides pre-save merge saw the building still in the DB copy and re-added it (the
// server log showed the same apothecary "removed" 12 times). A tombstone survives every merge;
// re-placing at the same spot later wins because the new entry's _at is newer than the tombstone.
const tombAt = (t, x, y) => { const r = REMOVED.find((k) => k.t === t && k.x === x && k.y === y); return r ? (r.at || 0) : -1; };
const setTomb = (t, x, y) => { const r = REMOVED.find((k) => k.t === t && k.x === x && k.y === y); if (r) r.at = Date.now(); else REMOVED.push({ t, x, y, at: Date.now() }); };
const normBld = (b) => ({ ...b, foot: BUILD_FOOT[b.model] || b.foot || 3 }); // footprint follows the MODEL — stored entries keep whatever foot was current when placed (a moved temple carried foot=4 after the 5x5 redesign)
function applyWorldOverrides() {
  reconcileNpcs(); // a baked add+remove at the same tile must resolve to REMOVED (was re-adding Doran in the Wilderness)
  BUILD_OVERRIDES = BUILD_OVERRIDES.map(normBld).filter((b, i, a) => a.findIndex((o) => o.x === b.x && o.y === b.y) === i); // normalise + dedupe by anchor
  for (const b of BUILD_OVERRIDES) WORLD.addBuilding(b);
  for (const r of REMOVED) {
    if (r.t === "npc") WORLD.removeNpc(r.x, r.y);
    else if (r.t === "anpc") { if (!NPC_ADDED.some((n) => n.x === r.x && n.y === r.y && n._at > (r.at || 0))) WORLD.removeNpc(r.x, r.y); }
    else if (r.t === "abld") { if (!BUILD_OVERRIDES.some((b) => b.x === r.x && b.y === r.y && b._at > (r.at || 0))) WORLD.removeBuilding(r.x, r.y); }
    else WORLD.removeBuilding(r.x, r.y);
  } // re-apply deletions (core unconditional; admin tombstones lose to a NEWER re-placement)
  for (const n of NPC_ADDED) WORLD.addNpc(n.x, n.y, n.key); // re-place admin NPCs
  for (const o of TILE_OVERRIDES) applyOverride(o); // tile paints LAST so they win over building aprons / door-path dirt
  console.log(`world: baked ${BAKED.tiles.length} tiles + DB-merged -> ${TILE_OVERRIDES.length}t/${BUILD_OVERRIDES.length}b/${REMOVED.length}r/${NPC_ADDED.length}n`);
}
store.loadWorld(WORLD_SEED).then((w) => { // merge live DB edits ON TOP of the baked base (DB wins per cell); dedup keeps it idempotent
  mergeMutations(w && w.mutations); // not live: applyWorldOverrides below applies everything in the right order
  applyWorldOverrides();
}).catch(() => applyWorldOverrides()); // DB unavailable -> still apply the baked custom map
// Cross-world map sync: poll the shared world row so an edit made on ANY world reaches this one
// live (memory + WORLD + connected clients) — without it each world only reads edits at boot and
// the maps drift apart. shrink is suppressed near a local edit: our own save may not have landed,
// and a just-placed building missing from the DB copy must not be read as "removed elsewhere".
const MAP_SYNC_MS = process.env.MYTHARUS_MAP_SYNC_MS !== undefined ? Number(process.env.MYTHARUS_MAP_SYNC_MS) : 15000;
if (MAP_SYNC_MS > 0) setInterval(async () => {
  try {
    const w = await store.loadWorld(WORLD_SEED);
    const ev = mergeMutations(w && w.mutations, { live: true, shrink: Date.now() - lastLocalEditAt > 3 * MAP_SYNC_MS });
    if (ev.length) { WORLD_EDIT_V++; for (const r of ROOMS) if (r.world === WORLD) for (const [t, o] of ev) r.broadcast(t, o); } // bump so clients that missed the broadcasts refetch on their next switch
  } catch {}
}, MAP_SYNC_MS).unref();
const SPAWN = WORLD.spawn;  // same gen as the client -> matching porch spawn
const PVP_DMG = 16;        // damage per landed PvP hit
const PVP_COOLDOWN = 0.45; // seconds between hits
// Server-authoritative minimum interval between successful resource gathers (wood/stone/
// ore/berry/fish). The server — not the client's animation — is the authority on how fast
// resources can be collected, so a modified/bot client that skips the chop animation still
// can't gather faster than this. Anti-bot-farm floor; the cooldown only starts on a SUCCESS,
// so wasted clicks at a depleted node don't lock a real player out.
const GATHER_COOLDOWN_MS = 1000; // max 1 gather/sec per player

// ---- process-wide shared state across all map rooms (one Node process) ----
// The world is sharded into separate rooms for optimisation, but the economy is GLOBAL:
// the marketplace and the "who's online" registry live at module scope so a trade or
// coin credit works no matter which map the buyer/seller is on.
const MARKET = createMarket(await store.loadMarket()); // top-level await: store API is async (DB-swap-ready)
const ONLINE = new Map();   // acctKey -> { p, acct, client } for every authed player, any map
const ROOMS = new Set();    // all live MytharusRoom instances (to broadcast market updates)
const persistMarketG = () => { store.saveMarket(serializeMarket(MARKET)).catch(() => {}); }; // fire-and-forget (debounced)
const broadcastMarketG = () => { const m = { listings: viewListings(MARKET) }; for (const r of ROOMS) r.broadcast("market", m); };
// coalesce the DB write + global broadcast so a market-spam flood can't hammer SQLite or
// fan out to every client per message (DoS amplification). At most ~4 syncs/sec.
let marketSyncTimer = null;
function scheduleMarketSync() {
  if (marketSyncTimer) return;
  marketSyncTimer = setTimeout(() => { marketSyncTimer = null; persistMarketG(); broadcastMarketG(); }, 250);
  if (marketSyncTimer.unref) marketSyncTimer.unref();
}
// ---- Grand Exchange: global order-matching book (replaces the direct-listing marketplace) ----
// ONE exchange across ALL worlds (RS-style global GE): the old per-world books are folded into
// the shared row at boot, every mutation goes through store.withExchange (row-locked read-modify-
// write against the SHARED row), and the in-memory EXCHANGE is just a view cache refreshed from
// the DB — so an offer placed on World 1 is visible and matchable on World 2 within seconds.
try { const foldedN = await store.migrateExchangeToGlobal(); if (foldedN > 0) console.log(`GE: folded ${foldedN} per-world orders into the global book`); } catch (e) { console.log("GE global-merge skipped:", e.message); }
const EXCHANGE = ge.createExchange(await store.loadExchange());
const migratedN = ge.migrateMarket(EXCHANGE, MARKET, Date.now()); // one-time: fold old listings into GE sell offers
if (migratedN > 0) { store.saveExchange(ge.serialize(EXCHANGE)).catch(() => {}); store.saveMarket(serializeMarket(MARKET)).catch(() => {}); }
const adoptExchange = (fresh) => { EXCHANGE.orders = fresh.orders; EXCHANGE.boxes = fresh.boxes; EXCHANGE.trades = fresh.trades; EXCHANGE.guide = fresh.guide; EXCHANGE.buys = fresh.buys; EXCHANGE.nextId = fresh.nextId; EXCHANGE.migrated = fresh.migrated; EXCHANGE.mythbook = fresh.mythbook; }; // keep the EXCHANGE reference stable (handlers/views hold it)
let exViewAt = Date.now();
const refreshExchangeView = async () => { // views re-load the shared row on a short TTL so other worlds' orders show up
  if (Date.now() - exViewAt < 3000) return;
  exViewAt = Date.now();
  try { adoptExchange(ge.createExchange(await store.loadExchange())); } catch { /* keep the cached view */ }
};
// Transactional GE mutation: op(x) runs on a FRESH exchange built from the row-locked DB copy;
// commitAcct (optional) is awaited AFTER a successful op but BEFORE the row commits, preserving
// the escrow-durable-before-order crash ordering that the old sequential persists provided.
const runOnExchange = (op, commitAcct) => store.withExchange(async (data) => {
  const x = ge.createExchange(data);
  const result = op(x);
  if (result && result.error) return { data, result };  // failed op -> leave the row untouched
  if (commitAcct) await commitAcct();
  adoptExchange(x); exViewAt = Date.now();
  return { data: ge.serialize(x), result };
});
const persistExchangeG = () => { store.saveExchange(ge.serialize(EXCHANGE)).catch(() => {}); };
let geSyncTimer = null;
function scheduleExchangeSync() { // coalesce DB writes (anti-DoS); at most ~4/sec
  if (geSyncTimer) return;
  geSyncTimer = setTimeout(() => { geSyncTimer = null; persistExchangeG(); }, 250);
  if (geSyncTimer.unref) geSyncTimer.unref();
}
// Immediate, AWAITED persistence for escrow-bearing ops. SECURITY: the debounced schedulers persist
// the order/listing (~250ms) while the account debit rides the ~1.5s dirty-flush. A hard crash in
// that gap leaves the escrow RECORD durable but not the matching debit — so a later cancel/collect
// refunds value that was never actually spent (a dupe/mint). The escrow handlers use these to force
// a durable write in the SAFE order so no crash window can dupe (worst case is a rare, self-only loss).
const persistMarketNow = () => store.saveMarket(serializeMarket(MARKET));
const persistExchangeNow = () => store.saveExchange(ge.serialize(EXCHANGE));
// ---- MYTH settlement reconciliation (audit C1/C2): resolve any bond⇄MYTH reservation whose on-chain
// settle was in flight when a process died. For each "settling" reservation: if its seller-leg tx confirmed
// -> deliver the bond to the buyer's collection box; if the buyer's allowance is still fully untouched ->
// release; else leave it (fail-closed, manual review). Runs at boot + on an interval; a no-op unless MYTH is
// enabled. Also prunes old settled records. Never re-sells a settling listing, so no double-sell/double-pay.
let mythSettleChain = Promise.resolve();      // serialise on-chain settles on THIS node so concurrent buys don't collide on the spender nonce (audit NEW-H1)
const MYTH_RECONCILE_GRACE_MS = 15 * 60_000;  // don't allowance-release a reservation newer than this — never race a live settle (audit NEW-C2)
async function reconcileMyth() {
  if (!myth.mythEnabled()) return;
  let pending = [];
  try { await refreshExchangeView(); pending = mythbond.settlingReservations(EXCHANGE.mythbook); } catch { return; }
  for (const s of pending) {
    try {
      let ok = null; // true=deliver, false=release, null=leave for a later pass
      if (s.sellerTx) { const t = await myth.txSucceeded(s.sellerTx); ok = t.found ? t.success : null; }
      else if (Date.now() - (s.at || 0) > MYTH_RECONCILE_GRACE_MS) { const a = await myth.allowanceOf(s.buyer).catch(() => null); ok = (a != null && a >= BigInt(s.priceUnits)) ? false : null; } // only past the grace window — never race a live settle (audit NEW-C2)
      if (ok === null) continue;
      await runOnExchange((x) => { const f = mythbond.finalizeFill(x.mythbook, s.buyer, s.listingId, s.tradeId, ok, Date.now()); if (f.deliver) ge.addBoxItem(x, f.buyer, "bond", f.qty); return f; });
      console.log(`MYTH reconcile: trade ${s.tradeId} -> ${ok ? "delivered" : "released"}`);
    } catch (e) { console.log("MYTH reconcile error:", e && e.message); }
  }
  try { await runOnExchange((x) => ({ pruned: mythbond.pruneSettled(x.mythbook, Date.now()) })); } catch {}
}
if (myth.mythEnabled()) { reconcileMyth().catch(() => {}); const _mythTimer = setInterval(() => reconcileMyth().catch(() => {}), 5 * 60_000); if (_mythTimer.unref) _mythTimer.unref(); }
// SECURITY: serialize Bond mints process-wide so the per-window cap's read-check-mint-log can't
// interleave (concurrent mints all read the same pre-mint SUM and each pass the cap = TOCTOU bypass).
let bondMintChain = Promise.resolve();
// notify any ONLINE counterparties that their collection box changed (badge/refresh), without
// a cross-account write — the proceeds already live in EXCHANGE.boxes, claimed via ge_collect.
function notifyBoxes(keys) {
  for (const key of keys || []) { const e = ONLINE.get(key); if (e && e.client) try { e.client.send("ge_box", ge.viewMine(EXCHANGE, key)); } catch {} }
}
// credit a Bond to a target account wherever it is (online any map, or offline) — used by the admin mint
async function giveBondG(key, qty) {
  const e = ONLINE.get(key);
  if (e) { econ.give(e.acct, "bond", qty); e.acct.inv.items.bond = e.acct.inv.items.bond | 0; await persistAcct(key, e.acct); try { e.client.send("econ", econ.snapshot(e.acct)); } catch {} return; }
  await withAccountLock(key, async () => {
    const a = econ.ensureEcon(await store.getAccount(key));
    econ.give(a, "bond", qty);
    await store.saveAccount(key, a.coins, a.inv);
  });
}
// is (x,y) at the water's edge? (fishing must happen beside real water/dock tiles)
function nearWater(room, x, y) {
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const tx = x + dx, ty = y + dy;
    if (room.world.inBounds(tx, ty)) { const t = room.world.ground[room.world.idx(tx, ty)]; if (t === T.WATER || t === T.DOCK) return true; }
  }
  return false;
}

// Serialise read-modify-write per account KEY. The store API is async (so the DB backend can
// later become a networked DB for multi-server), and async opens a race: two operations that
// both read -> mutate -> write the same account could interleave and lose an update (e.g. two
// sales crediting the same OFFLINE seller -> one credit vanishes; or a double-spend). This
// per-key promise chain forces those sequences to run one-at-a-time. The tail never rejects, so
// one failing op can't deadlock the key. (Online accounts mutate a single shared in-memory
// object instead — see loadAccount — so they don't need this.)
const acctChain = new Map(); // key -> tail promise of the lock chain
function withAccountLock(key, fn) {
  const prev = acctChain.get(key) || Promise.resolve();
  const run = prev.then(() => fn());
  const tail = run.then(() => {}, () => {});
  acctChain.set(key, tail);
  tail.then(() => { if (acctChain.get(key) === tail) acctChain.delete(key); });
  return run;
}
// persist an account's CURRENT state, serialised per key so writes can't reorder under async
// (the online account is a shared in-memory object = the source of truth; the DB is write-behind)
function persistAcct(key, acct) { if (acct && acct._seized) return Promise.resolve(); return withAccountLock(key, () => store.saveAccount(key, acct.coins, acct.inv)); } // _seized: another world took this account's seat after we stalled — our copy is stale, never write it
// DEBOUNCED account persistence: hot econ actions mark the account dirty; a timer flushes the
// batch every ~1.5s instead of a full-inv DB write PER action. The in-memory account stays the
// source of truth + the client snapshot is immediate, so only the DISK write is deferred (worst
// case on a hard crash = ~1.5s of an online player's progress). Cuts writes ~10-50x for active players.
// Leave / map-switch / shutdown still persist IMMEDIATELY so a departing player is never lost.
const dirtyAccts = new Map(); // key -> acct pending a flush
function markAcctDirty(key, acct) { if (key && acct) dirtyAccts.set(key, acct); }
const acctFlushTimer = setInterval(() => {
  if (!dirtyAccts.size) return;
  const batch = [...dirtyAccts]; dirtyAccts.clear();
  for (const [k, a] of batch) persistAcct(k, a).catch(() => {});
}, 1500);
if (acctFlushTimer.unref) acctFlushTimer.unref();
// cross-world session heartbeat — online accounts stay fresh in world_sessions (45s TTL)
const worldSessTimer = setInterval(async () => {
  const keys = [...ONLINE.keys()];
  if (!keys.length) return;
  try {
    const seized = await store.heartbeatWorldSessions(keys, WORLD_ID); // names another world took (only after we stalled past the TTL)
    for (const k of seized || []) {
      const e = ONLINE.get(k); if (!e) continue;
      if (e.acct) e.acct._seized = true;   // poison: persistAcct becomes a no-op for this copy
      dirtyAccts.delete(k);
      ONLINE.delete(k);
      try { e.client._evicted = true; e.client.leave(4001); } catch { /* already gone */ } // 4001 = evicted by a newer login (client stops cleanly)
      console.warn(`! seat for ${k} seized by another world — local session evicted, stale copy poisoned`);
    }
  } catch { /* transient DB error — next tick retries */ }
}, 5000);
if (worldSessTimer.unref) worldSessTimer.unref();

// credit a seller's coins wherever they are (online on any map, or offline in the DB)
async function creditSellerG(key, amount) {
  const e = ONLINE.get(key);
  if (e) { e.acct.coins += amount; e.p.coins = e.acct.coins; await persistAcct(key, e.acct); e.client.send("econ", econ.snapshot(e.acct)); return; }
  // live on ANOTHER world? a direct DB write would be clobbered by that world's write-behind —
  // queue it instead; the owning world drains the queue into the live account within ~5s
  try {
    const seat = await store.getWorldSession(key);
    if (seat && seat.world !== WORLD_ID && Date.now() - seat.seen < 45000) { await store.queueCredit(key, amount); return; }
  } catch { /* fall through to the direct write */ }
  await withAccountLock(key, async () => { // offline: locked read-modify-write so concurrent credits can't lose one
    const a = econ.ensureEcon(await store.getAccount(key));
    await store.saveAccount(key, Math.max(0, Math.floor(a.coins + amount)), a.inv); // full shape, no 32-bit |0 truncation
  });
}
// drain cross-world credit queues for OUR online players (sales made to them from other worlds)
const creditDrainTimer = setInterval(async () => {
  const keys = [...ONLINE.keys()];
  if (!keys.length) return;
  try {
    const rows = await store.drainCredits(keys);
    for (const r of rows) {
      const e = ONLINE.get(r.name);
      if (e && !e.acct._seized) { e.acct.coins += r.coins; e.p.coins = e.acct.coins; persistAcct(r.name, e.acct).catch(() => {}); try { e.client.send("econ", econ.snapshot(e.acct)); } catch {} }
      else await store.queueCredit(r.name, r.coins); // left between drain and apply -> put it back
    }
  } catch { /* next tick */ }
}, 5000);
if (creditDrainTimer.unref) creditDrainTimer.unref();
// world 1 also sweeps credits whose payee has NO live seat anywhere (queued, then they logged off)
if (WORLD_ID === "1") {
  const staleSweep = setInterval(async () => {
    try {
      const rows = await store.takeStaleCredits(10 * 60000, 45000);
      for (const r of rows) await withAccountLock(r.name, async () => {
        const a = econ.ensureEcon(await store.getAccount(r.name));
        await store.saveAccount(r.name, Math.max(0, Math.floor(a.coins + r.coins)), a.inv);
      });
    } catch { /* next sweep */ }
  }, 10 * 60000);
  if (staleSweep.unref) staleSweep.unref();
}

// load (or first-time provision) an account, normalised to the full server-authoritative
// economy shape (coins + per-item inventory). Preserves any saved look.
// SHARED per account key + refcounted: two simultaneous sessions of the same account get
// the SAME `acct` object, so they can't dupe items by mutating independent copies. Under async
// loads the in-flight LOADING PROMISE is cached synchronously, so two concurrent joins of the
// same account await the one object (a second join can't slip in a duplicate before the first
// finishes loading). The account is persisted + evicted only when the last session releases it.
const ACCTS = new Map(); // key -> { acct, refs, loading }
async function loadAccount(name) {
  const cached = ACCTS.get(name);
  if (cached) { cached.refs++; return cached.loading ? await cached.loading : cached.acct; }
  const entry = { acct: null, refs: 1, loading: null };
  ACCTS.set(name, entry); // reserve the slot SYNCHRONOUSLY (before any await) so a concurrent join shares it
  entry.loading = (async () => {
    const a = econ.ensureEcon(await store.getAccount(name));
    await store.saveAccount(a.name, a.coins, a.inv);
    entry.acct = a; entry.loading = null;
    return a;
  })();
  return await entry.loading;
}
async function releaseAccount(name) {
  const c = ACCTS.get(name);
  if (!c) return;
  if (--c.refs <= 0) { const a = c.acct; ACCTS.delete(name); dirtyAccts.delete(name); if (a) await persistAcct(name, a); } // immediate flush on release; drop the pending dirty
}
// read-only Combat level for the deep-Wilderness gate — the SERVER's authoritative skills, never a
// client claim. Uses the live shared account if loaded, else the persisted row (kept current by the
// write-behind on every XP grant). No refcount, so it can't leak a load.
async function peekCombatLevel(name) {
  const c = ACCTS.get(name);
  if (c) { const a = c.loading ? await c.loading : c.acct; return a ? econ.combatLevel(a) : 1; }
  return econ.combatLevel(econ.ensureEcon(await store.getAccount(name)));
}

// ---- schema (non-decorator API, since this is plain JS) ----
class Player extends Schema {}
defineTypes(Player, {
  x: "number",       // ANCHOR position (where this player was at time `mt`) — NOT updated per tick
  y: "number",
  vx: "number",      // velocity (tiles/sec) for dead-reckoning — clients + server extrapolate from (x,y,mt)
  vy: "number",
  mt: "number",      // server time (ms) the anchor/velocity were last set (a new move-intent)
  facing: "uint8",
  moving: "boolean",
  name: "string",
  equip: "string",   // tool/item shown in hand
  inside: "boolean", // indoors vs outdoors (so we only draw co-located players)
  coins: "number",   // server-authoritative Mytharus Coins balance
  health: "number",  // server-authoritative health (for PvP)
  maxHealth: "number", // scaling Hitpoints (2026-07-10): 20 at combat L1, +2/level (216 at L99)
  weaponTier: "uint8", // equipped gear (cosmetic sync so others see it)
  armorTier: "uint8", helmetTier: "uint8", bodyTier: "uint8", legsTier: "uint8", // armor split into 3 slots
  combatLevel: "uint8", // server-computed Combat level (econ.combatLevel) — shown next to the overhead name
  prayerPoints: "uint16", // Prayer POINTS left (drainable resource; floats server-side, floored on the wire)
  prayerMax: "uint16",    // max points = the account's Prayer skill level (min 1) — for the client bar
  prayers: "uint8",       // bitmask of ACTIVE prayers (bit i = PRAYERS[i] in js/prayers.js) — server-authoritative
  look: "string",      // JSON of the sanitized character appearance (cosmetic sync)
  connected: "boolean", // false during a reconnection grace window
});

// authoritative shared mob (position/HP owned by the server, synced to all clients)
class Mob extends Schema {}
defineTypes(Mob, {
  type: "string",
  ax: "number",   // dead-reckoning ANCHOR (synced). m.x/m.y stay PLAIN server-side as the live AI position.
  ay: "number",
  vx: "number",   // velocity (tiles/sec) — clients extrapolate ax + v*elapsed between updates
  vy: "number",
  facing: "uint8",
  hp: "number",
  maxHp: "number",
  moving: "boolean",
  elite: "boolean", // Elite variant (feature A): server-rolled at spawn; client renders gold rim + "Elite ..." label
});

// a death-drop left in a dangerous realm; the actual items live server-side (this.tombLoot)
class Tombstone extends Schema {}
defineTypes(Tombstone, { x: "number", y: "number", owner: "string", count: "uint16" });

class State extends Schema {
  constructor() {
    super();
    this.players = new MapSchema();
    this.mobs = new MapSchema();
    this.tombstones = new MapSchema();
  }
}
defineTypes(State, { players: { map: Player }, mobs: { map: Mob }, tombstones: { map: Tombstone } });
// ---- INTEREST MANAGEMENT: each client only receives players/mobs within VIEW_RADIUS tiles of its
// own player (RS-style: never sync what you can't see). Colyseus encodes per-client when filters are
// present; an idle player near nothing costs ~zero bytes, and 100 players on the surface costs each
// phone what ~8 did unfiltered. Entities entering the radius ADD, leaving it REMOVE — the client's
// state maps just look smaller; no client code changes. Stationary players are re-evaluated via the
// 1s mt heartbeat in onCreate (schema filters only re-run for entries that CHANGED — without the
// heartbeat, someone standing still would stay invisible as you walked up to them).
const VIEW_RADIUS = Math.max(8, Number(process.env.MYTHARUS_VIEW_RADIUS) || 26);
filterChildren(function (client, key, value, root) {
  if (key === client.sessionId) return true;             // always sync your own entity
  const me = root.players.get(client.sessionId);
  if (!me) return true;                                   // half-initialised client: hide nothing
  return Math.abs(value.x - me.x) <= VIEW_RADIUS && Math.abs(value.y - me.y) <= VIEW_RADIUS;
})(State.prototype, "players");
filterChildren(function (client, key, value, root) {
  const me = root.players.get(client.sessionId);
  if (!me) return true;
  // HYSTERESIS: enter the view at VIEW_RADIUS, leave at +8 — without it, mobs wandering across the
  // boundary flap ADD/REMOVE and each re-ADD ships the full entity (measured: churn cost MORE than
  // the culling saved). __vis is server-only per-viewer memory on the mob (not a schema field).
  const vis = value.__vis || (value.__vis = {});
  const d = Math.max(Math.abs(value.ax - me.x), Math.abs(value.ay - me.y)); // mobs sync ax/ay anchors
  const now = d <= (vis[client.sessionId] ? VIEW_RADIUS + 8 : VIEW_RADIUS);
  vis[client.sessionId] = now;
  return now;
})(State.prototype, "mobs");
// (tombstones stay unfiltered: rare, tiny, and you want to run TO one from across the map)

// Dead-reckoning: a player's LIVE position is extrapolated from their movement intent
// (anchor x/y + velocity vx/vy + anchor time mt). Stopped players sit at the anchor. The
// extrapolation is capped so a stale/laggy/tampered client can't drift away unbounded — and since
// players are stationary while gathering/attacking (moving=false → exact anchor), proximity gates
// stay tight. Use this EVERYWHERE server logic needs a player's current position.
const livePos = (p) => {
  if (!p.moving || (!p.vx && !p.vy)) return p; // return p so callers can read .x/.y uniformly
  // Cap extrapolation tight: at ±9 tiles/s the old 1.5s cap projected a phantom up to 13.5 tiles past
  // the honest anchor — a PvP reach/blink + loot/gather-at-range exploit on every livePos proximity
  // gate. 0.25s bounds it to ~2.25 tiles (≈ the interaction range), so a silent client collapses onto
  // its anchor almost immediately instead of sliding ahead.
  const el = Math.min(0.25, (Date.now() - (p.mt || 0)) / 1000);
  return { x: p.x + p.vx * el, y: p.y + p.vy * el };
};
// line-of-sight: false if a SOLID world tile sits on the straight line between (ax,ay) and (bx,by).
// Used so NEITHER players nor mobs can attack THROUGH a rock/tree/wall — a barrier is cover for both.
const losClear = (world, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, steps = Math.ceil(Math.hypot(dx, dy) * 2);
  const sx = Math.round(ax), sy = Math.round(ay), ex = Math.round(bx), ey = Math.round(by);
  for (let i = 1; i < steps; i++) {
    const t = i / steps, tx = Math.round(ax + dx * t), ty = Math.round(ay + dy * t);
    if ((tx !== sx || ty !== sy) && (tx !== ex || ty !== ey) && world.isSolid(tx, ty)) return false;
  }
  return true;
};
// ---- Prayer effects: sum the magnitudes of a player's ACTIVE prayers (Player.prayers bitmask over
// js/prayers.js) matching `effect`. Zero once the points run dry (the drain clock also clears the
// mask — this is belt-and-braces so an effect can never outlive the points).
const prayerBoost = (p, effect) => {
  if (!p.prayers || !(p.prayerPoints > 0)) return 0;
  let s = 0;
  for (let i = 0; i < PRAYERS.length; i++) if ((p.prayers & (1 << i)) && PRAYERS[i].effect === effect) s += PRAYERS[i].mag;
  return s;
};
// damage-TAKEN reduction from PROTECT prayers only, capped 60%. "defence"-effect prayers now boost the
// defence ROLL instead (OSRS: defence prayers raise your defence level; protect prayers reduce damage).
const prayerReduce = (p) => Math.min(0.6, prayerBoost(p, "protect"));

// ---- room ----
class MytharusRoom extends Room {
  onCreate(options = {}) {
    this.maxClients = 200;
    this.setState(new State());
    this.setPatchRate(50); // 20 Hz state patches
    this.world = WORLD;    // shared authoritative world (collision)
    // this room owns one 40x40 quadrant of the world (sharding for optimisation).
    // REJECT any map that isn't a real cross cell: filterBy(["map"]) keys rooms on the raw
    // string, so accepting arbitrary maps lets an unauthenticated client spin up unlimited
    // rooms (each with its own sim loop) -> DoS. Throwing here bounds rooms to the 5 cells.
    const map = options.map || "1_1";
    if (map === "surface") {                     // EXPERIMENT: the whole overworld cross as ONE room —
      this.mapId = "surface"; this.world = WORLD; // arm crossings need no rejoin (no load screen). Legacy
      this.bx0 = 0; this.by0 = 0; this.bx1 = WORLD.w; this.by1 = WORLD.h; // per-cell rooms below still work (tests/old clients).
    } else if (map === "cave") {                       // the standalone mine: its own world, not a cross cell
      this.mapId = "cave"; this.world = CAVE_WORLD;
      this.bx0 = 0; this.by0 = 0; this.bx1 = CAVE_WORLD.w; this.by1 = CAVE_WORLD.h;
    } else if (map === "volcano") {              // the standalone volcano: its own world, not a cross cell
      this.mapId = "volcano"; this.world = VOLCANO_WORLD;
      this.bx0 = 0; this.by0 = 0; this.bx1 = VOLCANO_WORLD.w; this.by1 = VOLCANO_WORLD.h;
    } else if (/^(wild|desert|snow|grass)[123]$/.test(map)) { // deeper chained maps off the Wilderness (N) / Dunes (S) / Frostpeak (W) / Greenwood (E) — own worlds, bounded set so no DoS
      this.mapId = map; this.world = makeDeepMap(map.replace(/[123]$/, ""), +map.slice(-1));
      this.bx0 = 0; this.by0 = 0; this.bx1 = this.world.w; this.by1 = this.world.h;
    } else {
      const [mc, mr] = String(map).split("_").map(Number);
      // Validate the RAW string, not just the coerced (c,r): filterBy(["map"]) keys rooms on the raw
      // string, but Number() collapses many strings ("1_01"," 1_1","1_1.0","1__1","+1_1"...) onto the
      // same valid cell — each distinct raw string would spawn its OWN persistent room -> room-flood DoS.
      if (!Number.isInteger(mc) || !Number.isInteger(mr) || !isCrossCell(mc, mr) || map !== mc + "_" + mr) throw new Error("invalid map"); // integers rule out "1_1.5" (+ infinite decimals); canonical-string rules out "1_01"/" 1_1"
      this.mapId = map;
      const b = mapBounds(this.mapId);
      this.bx0 = b.x0; this.by0 = b.y0; this.bx1 = b.x1; this.by1 = b.y1;
    }
    // Only a VALID map reaches here (invalid maps threw above and dispose normally). Keep this room
    // + its mobs/tombstones alive when empty so mobs FREEZE in place (updateMobs no-ops with no
    // players) and RESUME on the next join, instead of disposing + respawning a fresh batch.
    // (Set AFTER validation: an autoDispose=false room left behind by a thrown onCreate hangs shutdown.)
    this.autoDispose = false;
    ROOMS.add(this);
    this.mobAI = new Map(); // mob id -> server-only AI state {wt,wd,at}
    this.mobSeq = 1;
    // interest-management heartbeat: touch STATIONARY players' mt once a second so the view filter
    // re-evaluates them for approaching viewers (filters only re-run on changed entries). mt is the
    // dead-reckoning anchor TIME — with vx/vy = 0 the client's extrapolation is unaffected; moving
    // players are skipped (their own move updates re-trigger the filter, and re-anchoring a mover
    // mid-flight would make them rubber-band).
    this.clock.setInterval(() => { const t = Date.now(); this.state.players.forEach((p) => { if (!p.moving && !p.vx && !p.vy) p.mt = t; }); }, 1000);
    this.accts = new Map(); // sessionId -> authoritative account {name, coins, inv} (authed only)
    this.acctKeys = new Map(); // sessionId -> authed account key (lowercased), authed only
    // apply-after-economy-change: mirror coins + equipped gear to the schema (so other
    // clients see them), persist the account, and push the snapshot back to the owner
    this.afterEcon = (client, p, acct) => {
      p.coins = acct.coins;
      p.weaponTier = acct.inv.weaponTier | 0;
      p.helmetTier = acct.inv.helmetTier | 0; p.bodyTier = acct.inv.bodyTier | 0; p.legsTier = acct.inv.legsTier | 0;
      p.combatLevel = Math.min(255, econ.combatLevel(acct)); // re-derive after any XP grant (covers grantXp "combat")
      p.maxHealth = maxHpFor(econ.skillLvl(acct, "combat")); if (p.health > p.maxHealth) p.health = p.maxHealth; // Hitpoints scale with the Combat skill — a level-up grows the pool live
      p.prayerMax = Math.max(1, Math.min(65535, econ.skillLvl(acct, "prayer"))); // Prayer level == max points (min 1); re-derived after any XP grant (covers bone burials levelling it live)
      if (p.prayerPoints > p.prayerMax) p.prayerPoints = p.prayerMax; // never carry more points than the (possibly re-derived) max
      markAcctDirty(acct.name, acct); // debounced flush (~1.5s); in-memory acct is the truth + the snapshot is immediate
      client.send("econ", econ.snapshot(acct));
    };
    this.msgWin = new Map(); // per-client message-rate window (anti-flood)
    this.lastMove = new Map(); // sessionId -> {x,y,t} for anti-teleport speed clamping
    this.dmTimes = new Map();  // sessionId -> last DM ts (anti-spam)
    this._flood = (client) => {
      const now = Date.now();
      const r = this.msgWin.get(client.sessionId);
      if (!r || now - r.t > 1000) { this.msgWin.set(client.sessionId, { t: now, n: 1 }); return false; }
      return ++r.n > 60; // >60 msgs/sec from one client -> drop the excess
    };

    // ---- tombstones / death-drops ----
    this.tombLoot = new Map(); // tombId -> { loot:{id:qty}, owner, at }
    this.tombSeq = 1;
    // drop ~half of each carried stack into a tombstone at the death spot (dangerous realms only)
    this.dropTombstone = (p, client) => {
      const acct = this.accts.get(client.sessionId);
      if (!acct) return;
      econ.ensureEcon(acct);
      const inv = acct.inv, loot = {};
      let total = 0;
      const drain = (obj, prefix) => {
        for (const k in obj) {
          if (k === "__init") continue;
          if (prefix === "" && k === "bond") continue; // Bond is death-safe (like banked coins) — never dropped into the tomb / lootable by a killer
          const drop = obj[k] || 0; // drop the WHOLE stack on death (recoverable from the tombstone)
          if (drop > 0 && econ.take(acct, prefix + k, drop)) { loot[prefix + k] = drop; total += drop; }
        }
      };
      drain(inv.items, ""); drain(inv.produce, "p_"); drain(inv.fish, "f_"); drain(inv.seeds, "s_"); // seeds drop too (everything goes)
      const eq = econ.stripEquipment(acct); for (const k in eq) { loot[k] = 1; total++; } // armour/weapons/picks/tools drop too
      const droppedCoins = Math.floor(acct.coins) || 0; if (droppedCoins > 0) { acct.coins = 0; total += 1; } // CARRIED coins drop whole into the tomb (banked coins stay safe); this only runs in dangerous realms (no `|0`: don't wrap huge balances)
      if (total <= 0) return;
      const id = String(this.tombSeq++);
      const ownerKey = this.acctKeys.get(client.sessionId) || p.name; // grace check by ACCOUNT, not spoofable display name
      const tomb = new Tombstone();
      const lp = livePos(p); tomb.x = Math.round(lp.x); tomb.y = Math.round(lp.y); tomb.owner = p.name; tomb.count = Math.min(65535, total);
      this.state.tombstones.set(id, tomb);
      this.tombLoot.set(id, { loot, owner: ownerKey, at: Date.now(), coins: droppedCoins });
      const pl = this.state.players.get(client.sessionId);
      if (pl) this.afterEcon(client, pl, acct); // push the reduced inventory to the victim
    };
    this.onMessage("loottomb", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const id = m && String(m.id);
      const tomb = id && this.state.tombstones.get(id);
      const data = id && this.tombLoot.get(id);
      if (!p || !tomb || !data) return;
      const lp = livePos(p); if (Math.hypot(lp.x - tomb.x, lp.y - tomb.y) > 2.2) return;          // must be adjacent
      // anyone adjacent may loot a tombstone immediately — incl. the killer in PvP (was: owner-only by account for the first 60s)
      const acct = this.accts.get(client.sessionId);
      if (acct) { for (const k in data.loot) { if (econ.isEquipKey(k)) econ.restoreEquipment(acct, k); else econ.give(acct, k, data.loot[k]); } if (data.coins > 0) { econ.ensureEcon(acct); acct.coins += data.coins; data.coins = 0; } this.afterEcon(client, p, acct); } // give the dropped coins back (tomb is deleted next, so no double-credit)
      this.state.tombstones.delete(id); this.tombLoot.delete(id);
    });
    // expire tombstones after 5 minutes (loot lost) — enough time to run back from the respawn point
    this.clock.setInterval(() => {
      const now = Date.now();
      for (const [id, d] of this.tombLoot) if (now - d.at > 300000) { this.tombLoot.delete(id); this.state.tombstones.delete(id); }
    }, 5000);

    // leaderboard: richest accounts (server owns coins)
    this.onMessage("leaderboard", async (client) => {
      if (this._flood(client)) return;
      let rows = [];
      try { rows = (await store.topAccounts(10)).map((r) => ({ name: r.name, coins: Number(r.coins) || 0 })); } catch { rows = []; }
      client.send("leaderboard", { rows });
    });

    // casino spinner — one free spin per 12h (server owns the cooldown + the prize)
    this.onMessage("spin", (client) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const acct = this.accts.get(client.sessionId);
      if (!p || !acct) { client.send("spin", { ok: false, msg: "Sign in to spin" }); return; }
      const sp = this.world.spinner;
      if (!sp || Math.hypot(livePos(p).x - sp.x, livePos(p).y - sp.y) > 2.5) { client.send("spin", { ok: false, msg: "Stand by the wheel" }); return; }
      econ.ensureEcon(acct);
      const now = Date.now(), COOLDOWN = 12 * 3600 * 1000, last = acct.inv.lastSpin || 0;
      if (now - last < COOLDOWN) { client.send("spin", { ok: false, msg: `Free spin in ~${Math.ceil((COOLDOWN - (now - last)) / 3600000)}h` }); return; }
      const table = [{ g: 50, w: 40 }, { g: 100, w: 30 }, { g: 250, w: 18 }, { g: 500, w: 9 }, { g: 1500, w: 3 }];
      const tot = table.reduce((s, t) => s + t.w, 0); let roll = Math.random() * tot, prize = table[0];
      for (const t of table) { if ((roll -= t.w) < 0) { prize = t; break; } }
      acct.coins += prize.g; acct.inv.lastSpin = now;
      this.afterEcon(client, p, acct);
      client.send("spin", { ok: true, prize: prize.g });
    });

    // ---- social: who's online (any realm), friends, direct messages ----
    this.onMessage("online", (client) => {
      if (this._flood(client)) return;
      const names = []; ONLINE.forEach((e) => { if (e.p && e.p.name) names.push(e.p.name); });
      client.send("online", { names });
    });
    this.onMessage("friend", (client, m) => {
      if (this._flood(client)) return;
      const acct = this.accts.get(client.sessionId); if (!acct) { client.send("friends", { list: [] }); return; }
      acct.inv.friends = Array.isArray(acct.inv.friends) ? acct.inv.friends : [];
      const op = String((m && m.op) || ""), name = String((m && m.name) || "").trim().replace(/[^a-zA-Z0-9_]/g, "").slice(0, 24); // SECURITY: friend names are usernames — strip anything that could be HTML (defense in depth)
      if (op === "add" && name && acct.inv.friends.length < 50 && !acct.inv.friends.some((f) => f.toLowerCase() === name.toLowerCase())) acct.inv.friends.push(name);
      else if (op === "remove" && name) acct.inv.friends = acct.inv.friends.filter((f) => f.toLowerCase() !== name.toLowerCase());
      markAcctDirty(acct.name, acct); // debounced flush (~1.5s)
      client.send("friends", { list: acct.inv.friends.map((f) => ({ name: f, online: ONLINE.has(f.toLowerCase()) })) });
    });
    this.onMessage("dm", (client, m) => {
      if (this._flood(client)) return;
      const now = Date.now();
      if (now - (this.dmTimes.get(client.sessionId) || 0) < 800) return; // ~1 DM / 0.8s, anti-spam
      this.dmTimes.set(client.sessionId, now);
      const from = this.state.players.get(client.sessionId); if (!from) return;
      const to = String((m && m.to) || "").trim(), text = String((m && m.text) || "").replace(/[<>]/g, "").slice(0, 200); // SECURITY: strip tag delimiters server-side (defense in depth; client also escapes)
      if (!to || !text) return;
      const e = ONLINE.get(to.toLowerCase());
      if (e && e.client && e.client !== client) { e.client.send("dm", { from: from.name, text }); client.send("dm", { to, text, self: true }); }
      else client.send("dm", { error: `${to} isn't online` });
    });

    // ---- server-authoritative health / PvP ----
    this.respawn = (p, client, by) => {
      // Death drops your carried items ONLY in a genuinely dangerous realm — the Deep Wilderness, the
      // volcano, or a PvP zone (mirrors the attackPlayer gate). On the safe/normal surface you keep
      // everything: otherwise dying to a wolf on a non-PvP grass/snow/desert arm lets any adjacent
      // player full-loot the tombstone — an untaxed cross-account transfer rail + grief vector.
      const lp = livePos(p);
      const dangerous = this.world.isDeep || this.mapId === "volcano" || inPvpZone(Math.round(lp.x), Math.round(lp.y));
      if (client && dangerous) this.dropTombstone(p, client);
      // Respawn to a valid in-room point: instanced danger maps (deep/volcano/cave) have a safe
      // entrance pocket — the surface SPAWN (54,50) is OUT OF BOUNDS there (they're 30-40 tiles wide),
      // which parks a bot client where no mob can reach it. Overworld -> the town porch as before.
      const sf = this.world.safe;
      const rx = sf ? Math.round((sf.x0 + sf.x1) / 2) : SPAWN.x, ry = sf ? Math.round((sf.y0 + sf.y1) / 2) : SPAWN.y;
      p.health = p.maxHealth || maxHpFor(1); p.x = rx; p.y = ry; p.inside = false; p.vx = 0; p.vy = 0; p.moving = false; p.mt = Date.now(); // stop dead-reckoning at the spawn (full scaled-HP pool)
      { const acct = this.accts.get(client && client.sessionId); if (acct) p.prayerMax = Math.max(1, Math.min(65535, econ.skillLvl(acct, "prayer"))); }
      p.prayerPoints = p.prayerMax; p.prayers = 0; // death restores prayer points to full and turns off active prayers
      if (client) { this.lastMove.set(client.sessionId, { x: p.x, y: p.y, t: Date.now() }); client.send("died", { by: by || "" }); } // reset anti-teleport tracker
    };
    // PvE mob damage is SERVER-AUTHORITATIVE — the mob AI in updateMobs() rolls the hit, applies
    // armour and subtracts health, then broadcasts "mobattack". The client never reports its own
    // damage. `mobhit` remains ONLY as a test hook (force a death in the suite) and is registered
    // solely when MYTHARUS_TEST_HOOKS=1, so it is unreachable in production.
    if (TEST_HOOKS) this.onMessage("mobhit", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      if (!p || !m) return;
      const dmg = Math.max(0, Math.min(40, Number(m.dmg) || 0));
      p.health = Math.max(0, p.health - dmg); p._combatAt = Date.now();
      if (p.health <= 0) this.respawn(p, client, "");
    });
    // test hooks (MYTHARUS_TEST_HOOKS=1 only — unreachable in production): pin a mob's hp so the suite
    // can force a boss kill without 100 swings, and place a specific mob on a specific tile so the
    // ranged/boss behaviours can be asserted deterministically.
    if (TEST_HOOKS) this.onMessage("mobsethp", (client, m) => {
      const mob = m && this.state.mobs.get(String(m.id));
      if (mob) mob.hp = Math.max(1, Math.min(mob.maxHp, Number(m.hp) || 1));
    });
    if (TEST_HOOKS) this.onMessage("testspawnmob", (client, m) => {
      if (m && MOB_TYPES[String(m.type)]) this.spawnServerMob(String(m.type), m.y | 0, m.y | 0, m.x | 0, m.x | 0);
    });
    // PvE: attack a shared mob. Server validates range + decides damage from the
    // player's equipped weapon; on kill it removes the mob, schedules a respawn, and
    // tells the killer what dropped (loot still applied client-side until inventory
    // is server-owned — see the migration plan).
    this.onMessage("attackmob", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const key = m && String(m.id);
      const mob = key && this.state.mobs.get(key);
      if (!p || !mob || (p.inside && !(this.mapId === "volcano" || (this.world && this.world.isDeep)))) return; // "inside" houses are safe; volcano + deep maps are combat arenas
      const atkNow = Date.now(); if (p._atkAt && atkNow - p._atkAt < 450) return; p._atkAt = atkNow; // per-swing cooldown (client swings ~every 600ms; mirrors PVP_COOLDOWN — was only the 60/s flood cap)
      // 2.75 (was 2.0): a FLEEING mob keeps moving at full speed between the client's swing decision and
      // this check (state-sync latency + the 0.5 knockback per hit), so chase-swings the player clearly
      // landed were silently rejected — "damage doesn't hit them while they run". LOS still blocks walls.
      const lp = livePos(p); if (Math.hypot(lp.x - mob.x, lp.y - mob.y) > 2.75) return; // must be adjacent (with flee/latency grace)
      if (!losClear(this.world, lp.x, lp.y, mob.x, mob.y)) return; // can't reach THROUGH a rock/tree (cover cuts both ways now)
      const myAcct = this.accts.get(client.sessionId); const cLvl = myAcct ? econ.skillLvl(myAcct, "combat") : 1;
      const maxHit = maxHitFor(cLvl, p.weaponTier); // weapon base + combat-skill-level bonus
      // OSRS-style accuracy: your attack roll (combat level + weapon, boosted by Clarity) vs the mob's
      // defence roll (derived from its HP). A miss deals 0 — training combat now improves CONSISTENCY, not just the ceiling.
      const mdef = MOB_TYPES[mob.type] || MOB_TYPES.wolf;
      const hitP = hitChance(playerAtkRoll(cLvl, p.weaponTier, prayerBoost(p, "accuracy")), mobDefRoll(mdef.hp));
      let dealt = 0;
      if (Math.random() < hitP) {
        dealt = Math.floor(Math.random() * (maxHit + 1)); // on a HIT: uniform 0..maxHit damage roll (RS)
        if (p.strengthUntil > atkNow && dealt > 0) dealt = Math.round(dealt * 1.25); // Strength potion: +25% damage while active
        const strB = prayerBoost(p, "strength"); if (strB > 0 && dealt > 0) dealt = Math.round(dealt * (1 + strB)); // strength prayers: +5/10% damage dealt
      }
      mob.hp = Math.max(0, mob.hp - dealt); p._combatAt = Date.now(); // attacker is now "in combat" (anti-log)
      this.broadcast("hitsplat", { id: key, dmg: dealt, by: client.sessionId }); // everyone sees the damage on the mob (0 = miss) + triggers the attacker's swing
      if (dealt > 0) { // knockback away from the attacker (respecting collisions) — a MISS doesn't shove the mob
        const kx = mob.x - lp.x, ky = mob.y - lp.y, kl = Math.hypot(kx, ky) || 1;
        const nx = mob.x + (kx / kl) * 0.5, ny = mob.y + (ky / kl) * 0.5;
        const ob = (xx, yy) => this.world.onBuilding && this.world.onBuilding(xx, yy); // knockback must respect building footprints too, else a hit can shove a mob onto a house roof (mirrors the wander/chase collision below)
        if (!this.world.isSolid(Math.round(nx), Math.round(mob.y)) && !ob(Math.round(nx), Math.round(mob.y))) mob.x = nx;
        if (!this.world.isSolid(Math.round(mob.x), Math.round(ny)) && !ob(Math.round(mob.x), Math.round(ny))) mob.y = ny;
      }
      if (mob.hp <= 0) {
        const def = MOB_TYPES[mob.type] || MOB_TYPES.wolf;
        const type = mob.type;
        const wasElite = !!mob.elite; // capture BEFORE the delete (feature A: XP x3, drops rolled x2)
        const ai = this.mobAI.get(key); // server-only AI entry: noRespawn (summons), owner
        this.state.mobs.delete(key);
        this.mobAI.delete(key);
        const acct = this.accts.get(client.sessionId);
        const meatN = def.meat > 0 ? (Math.random() < 0.3 ? 2 : 1) : 0; // 1-2 meat per kill (70/30)
        const drops = []; // per-mob loot table (server-rolled: js/mobtypes.js drops[{id,n:[min,max],p}])
        // elites roll the whole table TWICE; a Blood Moon kill is guaranteed one EXTRA roll of it
        const dropRolls = wasElite ? 2 : 1;
        if (Array.isArray(def.drops)) for (let roll = 0; roll < dropRolls; roll++) for (const d of def.drops) {
          if (!d || !Array.isArray(d.n) || Math.random() >= d.p) continue;
          const n = (d.n[0] | 0) + Math.floor(Math.random() * ((d.n[1] | 0) - (d.n[0] | 0) + 1));
          if (n > 0) drops.push({ id: String(d.id), n });
        }
        if (acct) { // server-authoritative loot + Combat XP (scales with the mob's HP, like the client used to)
          if (meatN) econ.give(acct, "meat", meatN);
          econ.give(acct, "bones", 1); // every kill drops a Bone (bury it for Prayer XP)
          for (const d of drops) econ.give(acct, d.id, d.n); // rolled loot-table drops
          let xp = mobKillXp(type, def.hp); // XP per kill from server/balance.js (xpPerHp rate, or a per-mob override)
          if (wasElite) xp *= 3;                       // Elite variant: x3 Combat XP
          econ.grantXp(acct, "combat", xp);
          // Bestiary (feature B): count the kill; newly crossed milestones pay coins+XP exactly once
          const best = econ.bestiaryKill(acct, type, !!def.boss);
          if (best && best.paid.length) client.send("bestiary", { type, count: best.count, paid: best.paid });
          if (!acct.inv.mount && Math.random() < 0.025) { // rare mount tame — SERVER-rolled (was a client roll, spoofable) + persisted on the account
            acct.inv.mount = ["horse", "stag", "boar"][Math.floor(Math.random() * 3)];
            client.send("mount_note", { mount: acct.inv.mount });
          }
          this.afterEcon(client, p, acct); // snapshot carries the loot + new Combat XP + kill counters + mount
        }
        client.send("mobkill", { type, elite: wasElite, meat: meatN, bones: 1, drops });
        // keep the population stable (bosses respawn on their own slow clock) — but NEVER respawn a
        // necromancer's summon (an extra, not part of the base table)
        const hb = ai && ai.hb; // respawn INSIDE the dead mob's home arm on the surface room
        if (!(ai && ai.noRespawn)) this.clock.setTimeout(() => this.spawnServerMob(type, hb ? hb.y0 + 1 : null, hb ? hb.y1 - 1 : null, hb ? hb.x0 + 1 : null, hb ? hb.x1 - 1 : null), def.respawnMs || 8000);
      }
    });
    // PvP: server validates the hit (both in a zone, in range, off cooldown)
    this.onMessage("attackPlayer", (client, m) => {
      if (this._flood(client)) return;
      const a = this.state.players.get(client.sessionId);
      const t = m && this.state.players.get(String(m.target || ""));
      if (!a || !t || t === a) return;
      if (!t.connected) return; // SECURITY: don't let a disconnected player (in reconnection grace) be finished off while frozen
      const now = Date.now();
      if (a._pvpAt && now - a._pvpAt < PVP_COOLDOWN * 1000) return;
      const la = livePos(a), lt = livePos(t);
      const deepWildPvp = this.world.isDeep && this.world.deepKind === "wild"; // the whole Deep Wilderness chain (Wilderness 2-4) is PvP
      if (!deepWildPvp && (!inPvpZone(Math.round(la.x), Math.round(la.y)) || !inPvpZone(Math.round(lt.x), Math.round(lt.y)))) return;
      if (this.world.inSafe && (this.world.inSafe(Math.round(la.x), Math.round(la.y)) || this.world.inSafe(Math.round(lt.x), Math.round(lt.y)))) return; // SECURITY: the safe entrance pocket (mobs respect it) is PvP-safe too
      if (Math.hypot(la.x - lt.x, la.y - lt.y) > 2.0) return;
      a._pvpAt = now;
      const aA = this.accts.get(client.sessionId), tA = this.accts.get(String(m.target || ""));
      // OSRS-style accuracy (2026-07-10): attacker's attack roll vs the defender's defence roll
      // (Defence skill + armour + defence prayers). A miss = a block -> trains the defender's Defence.
      const aLvl = aA ? econ.skillLvl(aA, "combat") : 1;
      const hitP = hitChance(
        playerAtkRoll(aLvl, a.weaponTier, prayerBoost(a, "accuracy")),
        playerDefRoll(tA ? econ.skillLvl(tA, "defence") : 1, tA ? econ.armorReduce(tA.inv) : 0, prayerBoost(t, "defence")),
      );
      let pdmg = 0;
      if (Math.random() < hitP) {
        pdmg = Math.floor(Math.random() * (maxHitFor(aLvl, a.weaponTier) + 1)); // attacker: weapon base + combat level
        if (a.strengthUntil > now && pdmg > 0) pdmg = Math.round(pdmg * 1.25); // strength potion applies in PvP too
        const tPray = prayerReduce(t); if (tPray > 0) pdmg = Math.round(pdmg * (1 - tPray)); // defender's protect prayers (capped 60%)
      } else if (tA && ((t._atkAt && now - t._atkAt < BALANCE.defence.inCombatMs) || (t._pvpAt && now - t._pvpAt < BALANCE.defence.inCombatMs))) {
        // blocked while fighting back -> Defence XP for the defender (same in-combat gate as PvE)
        const xp = Math.min(BALANCE.defence.xpCap, Math.round(BALANCE.defence.xpPerBlock * maxHitFor(aLvl, a.weaponTier)) + 1);
        const lv = econ.grantXp(tA, "defence", xp);
        const tc = this.clients.find((c) => c.sessionId === m.target);
        if (lv && tc) this.afterEcon(tc, t, tA);
      }
      t.health = Math.max(0, t.health - pdmg); t._combatAt = Date.now(); a._combatAt = Date.now(); // both fighters in combat
      const tClient = this.clients.find((c) => c.sessionId === m.target);
      this.broadcast("pvpsplat", { target: String(m.target), dmg: pdmg, by: a.name }); // everyone (incl. the attacker) sees the damage number over the target
      if (t.health <= 0) this.respawn(t, tClient, a.name);
      else if (tClient) tClient.send("pvphit", { by: a.name, dmg: pdmg });
    });

    // ---- server-authoritative inventory & economy intents ----
    // Every value-bearing action is an intent the browser SENDS; the server validates
    // + mutates the authoritative account via economy.js, then pushes back the snapshot.
    // Item amounts are server-decided (clamped) so a tampered client can't inject items.
    this.onEcon = (handler) => (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const acct = this.accts.get(client.sessionId);
      if (!p || !acct) return; // guests have no economy
      if (handler(p, acct, m || {}) !== false) this.afterEcon(client, p, acct);
    };
    // Bank actions (deposit/withdraw/move-coins) are human clicks, not a hot loop — cap them TIGHTER
    // than the 60/s econ flood (5/sec) so a script can't machine-gun the bank. Keyed per ACCOUNT (survives reconnects).
    this.bankWin = new Map(); // acct.name -> { t, n }
    this._bankFlood = (acct) => {
      const now = Date.now();
      const r = this.bankWin.get(acct.name);
      if (!r || now - r.t > 1000) { this.bankWin.set(acct.name, { t: now, n: 1 }); return false; }
      return ++r.n > 5; // >5 bank actions/sec -> silently drop the excess
    };
    this.onBank = (handler) => this.onEcon((p, a, m) => this._bankFlood(a) ? false : handler(p, a, m));
    // item SOURCES — server decides the amount (client only names the kind). Until the
    // world is server-owned (phase 3 can verify a real tree/crop/fish exists), these are
    // additionally cooldown-limited so they can't be spammed to mint items.
    this.srcAt = new Map();
    this.srcCd = new Map();  // acct -> ms the LAST gather/fish action must "cost" before the next (per-resource: ore/fish take longer — OSRS-style throughput)
    this.cookAt = new Map(); // acct -> last cook ts (cooking now has an action time; was an unlimited XP faucet)
    // gather/fish cooldown keyed by ACCOUNT (not sessionId) so a reconnect — which mints a fresh
    // sessionId — can't reset it and out-run GATHER_COOLDOWN_MS; guests fall back to their session.
    const srcKey = (client) => this.acctKeys.get(client.sessionId) || client.sessionId;
    this.depletedAt = new Map(); // "x,y" -> regrowAt ms (world-owned resource nodes)
    this.clock.setInterval(() => { const now = Date.now(); for (const [k, t] of this.depletedAt) if (now > t) this.depletedAt.delete(k); }, 30000);
    this.onSource = (handler) => (client, m) => {
      if (this._flood(client)) return;
      const now = Date.now(), last = this.srcAt.get(srcKey(client)) || 0;
      if (now - last < GATHER_COOLDOWN_MS) return; // server-side gather cap
      const p = this.state.players.get(client.sessionId), acct = this.accts.get(client.sessionId);
      if (!p || !acct) return;
      if (handler(p, acct, m || {}) !== false) { this.srcAt.set(srcKey(client), now); this.afterEcon(client, p, acct); }
    };
    // econ_gather is WORLD-VERIFIED: the server confirms a real, non-depleted node (tree/
    // rock/bush) sits next to the player, grants a SERVER-decided yield, and depletes it
    // (regrows on a timer) — so gathering can't be spammed or conjured from thin air.
    const NODE_REGROW = { tree: 280000, rock: 240000, bush: 150000 };
    const cdOf = (r) => (BALANCE.gather && BALANCE.gather.cooldownMs && BALANCE.gather.cooldownMs[r]) || GATHER_COOLDOWN_MS; // per-resource action time (ore/fish take longer)
    const gatherNode = (p, m, wantType) => {                          // returns the node prop, or null
      const x = Math.round(Number(m && m.x)), y = Math.round(Number(m && m.y));
      if (!Number.isFinite(x) || !Number.isFinite(y) || !this.world.inBounds(x, y)) return null;
      if (Math.hypot(livePos(p).x - x, livePos(p).y - y) > 1.9) return null;            // must be beside the node
      const prop = this.world.props[this.world.idx(x, y)];
      if (!prop || prop.type !== wantType) return null;              // a real node of the right type
      const key = x + "," + y, now = Date.now(), until = this.depletedAt.get(key);
      if (until && now < until) return null;                         // still depleted
      this.depletedAt.set(key, now + (NODE_REGROW[wantType] || 240000));
      return prop;
    };
    this.onMessage("econ_gather", (client, m) => {
      if (this._flood(client)) return;
      const now = Date.now();
      if (now - (this.srcAt.get(srcKey(client)) || 0) < (this.srcCd.get(srcKey(client)) || GATHER_COOLDOWN_MS)) return; // per-resource action time (last resource sets how long until the next)
      const p = this.state.players.get(client.sessionId), acct = this.accts.get(client.sessionId);
      if (!p || !acct) return;
      m = m || {};
      const kind = String(m.kind || "");
      let got = null, node;
      const y12 = () => (Math.random() < 0.3 ? 2 : 1); // each resource yields 1 (70%) or 2 (30%)
      if (kind === "wood" && gatherNode(p, m, "tree")) { const n = y12(); econ.give(acct, "wood", n); econ.grantXp(acct, "woodcutting", 12); got = { wood: n }; }
      else if (kind === "stone" && (node = gatherNode(p, m, "rock"))) {
        const ore = node.ore, n = y12(); // distinct ore types in the mine; surface rocks have none -> plain stone (XP mirrors the client MINING_XP)
        if (ore === "coal") { econ.give(acct, "coal", n); econ.grantXp(acct, "mining", 25); got = { coal: n }; }
        else if (ore === "iron") { econ.give(acct, "iron", n); econ.grantXp(acct, "mining", 18); got = { iron: n }; }
        else if (ore === "gold") { econ.give(acct, "gold", n); econ.grantXp(acct, "mining", 32); got = { gold: n }; }
        else { econ.give(acct, "stone", n); econ.grantXp(acct, "mining", 9); got = { stone: n }; if (Math.random() < 0.15) { econ.give(acct, "flint", 1); got.flint = 1; } } // rare flint so fires stay craftable
      } else if (kind === "berry" && gatherNode(p, m, "bush")) { econ.gather(acct, "berry"); econ.grantXp(acct, "farming", 4); got = { berry: 1 }; }
      if (!got) return;                                              // no valid node -> mint nothing
      const res = got.coal != null ? "coal" : got.iron != null ? "iron" : got.gold != null ? "gold" : got.wood != null ? "wood" : got.berry != null ? "berry" : "stone";
      this.srcAt.set(srcKey(client), now);
      this.srcCd.set(srcKey(client), cdOf(res));                     // higher-tier ore -> longer until the next gather (OSRS-style)
      this.afterEcon(client, p, acct);
      client.send("gathered", { x: Math.round(Number(m.x)), y: Math.round(Number(m.y)), items: got });
      const _pt = kind === "wood" ? "tree" : kind === "stone" ? "rock" : "bush"; // tell everyone ELSE the node just got depleted (the chopper already shows it locally)
      this.broadcast("propgather", { x: Math.round(Number(m.x)), y: Math.round(Number(m.y)), type: _pt, regrowMs: NODE_REGROW[_pt] || 240000 }, { except: client });
    });

    // mirror the gather SWING to everyone else so chopping/mining is visible (like combat's hitsplat)
    this.onMessage("gatherswing", (client, m) => {
      if (this._flood(client)) return;
      const tool = String((m && m.tool) || "");
      if (tool !== "axe" && tool !== "pick" && tool !== "hand") return;
      this.broadcast("swing", { by: client.sessionId, tool }, { except: client });
    });
    // FARMING is server-owned: planting records a crop on the account with a ripen time,
    // and harvest only pays out for a REAL, RIPE crop the player actually planted — so
    // harvest can't be spammed to mint produce. (GROW_UNIT shrinks under a test flag.)
    const GROW_UNIT = process.env.MYTHARUS_FAST_GROW ? 500 : 300000; // ms per stage-day (~5min live; test flag = 500ms so the wall-clock ripen has margin against parallel-suite message latency)
    const cropKey = (p, m) => {
      const x = Math.round(Number(m && m.x)), y = Math.round(Number(m && m.y));
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.hypot(livePos(p).x - x, livePos(p).y - y) > 1.9) return null;
      return x + "," + y;
    };
    this.onMessage("econ_harvest", this.onEcon((p, a, m) => {
      const crop = String((m && m.crop) || ""); const key = cropKey(p, m);
      if (!CROPS[crop] || !key) return false;
      a.inv.crops = a.inv.crops || {};
      const c = a.inv.crops[key];
      if (!c || c.crop !== crop || Date.now() < c.ripeAt) return false; // must be a real, ripe crop you planted
      delete a.inv.crops[key];
      if (a.inv.tilled) delete a.inv.tilled[key]; // soil reverts to dirt after harvest
      const ok = econ.harvest(a, crop); if (ok) econ.grantXp(a, "farming", 8 + Math.floor((CROPS[crop].lvl || 1) / 2)); return ok; // harvest XP scales with the crop tier (RS-style)
    }));
    this.onMessage("econ_fish", (client, m) => {
      if (this._flood(client)) return;
      const now = Date.now();
      if (now - (this.srcAt.get(srcKey(client)) || 0) < (this.srcCd.get(srcKey(client)) || GATHER_COOLDOWN_MS)) return; // shared gather/fish action time
      const p = this.state.players.get(client.sessionId), acct = this.accts.get(client.sessionId);
      if (!p || !acct) return;
      if (!nearWater(this, Math.round(livePos(p).x), Math.round(livePos(p).y))) return; // must be at the water's edge
      const fish = econ.catchFish(acct); // SERVER rolls the species (client's m.fish is ignored — anti-faucet)
      if (!fish) return;
      econ.grantXp(acct, "fishing", 10 + ((FISH[fish] || {}).value || 0)); // fishing XP scales with the server-decided catch
      this.srcAt.set(srcKey(client), now);
      this.srcCd.set(srcKey(client), cdOf("fish"));                  // fishing action time (throughput brake)
      this.afterEcon(client, p, acct);
    });
    // SINKS / transforms
    this.onMessage("econ_plant", this.onEcon((p, a, m) => {
      const crop = String((m && m.crop) || ""); const key = cropKey(p, m);
      if (!CROPS[crop] || !key) return false;
      if (econ.skillLvl(a, "farming") < (CROPS[crop].lvl || 1)) return false; // RS-style: each seed needs a Farming level (client pre-checks for the friendly message; this is the authority)
      a.inv.crops = a.inv.crops || {};
      if (a.inv.crops[key]) return false;               // a crop already grows here
      if (!(a.inv.tilled || {})[key]) return false;     // can only plant on soil YOU tilled (which must be a farm plot)
      if (!econ.plantSeed(a, crop)) return false;       // consumes a seed you actually own
      const nowP = Date.now();
      a.inv.crops[key] = { crop, plantAt: nowP, ripeAt: nowP + (CROPS[crop].stages - 1) * CROPS[crop].daysPerStage * GROW_UNIT };
      (a.inv.tilled = a.inv.tilled || {})[key] = 1;     // a planted tile IS tilled — persist it too
      econ.grantXp(a, "farming", 4 + Math.floor((CROPS[crop].lvl || 1) / 3)); // planting XP scales with the seed tier (RS-style)
      return true;
    }));
    // till soil -> persisted tilled tile (survives reloads + map switches). Only grass/dirt is tillable.
    this.onMessage("econ_till", this.onEcon((p, a, m) => {
      const key = cropKey(p, m); if (!key) return false;            // in-bounds + beside the player
      const [tx, ty] = key.split(",").map(Number);
      const g = this.world.ground[this.world.idx(tx, ty)];
      if (g !== T.FARMLAND) return false;                          // farming ONLY on dedicated farm plots
      a.inv.tilled = a.inv.tilled || {};
      if (a.inv.tilled[key]) return false;                          // already tilled
      a.inv.tilled[key] = 1;
      return true;
    }));
    // water a planted crop -> persisted watered flag (survives reloads + server restart)
    this.onMessage("econ_water", this.onEcon((p, a, m) => {
      const key = cropKey(p, m); if (!key) return false;
      const c = a.inv.crops && a.inv.crops[key];
      if (!c || c.watered) return false;                            // only an existing, not-yet-watered crop
      c.watered = 1;
      return true;
    }));
    this.onMessage("econ_cook", (client, m) => { // cooking now has an action time (was unlimited — a free XP faucet)
      if (this._flood(client)) return;
      const now = Date.now(), ck = srcKey(client), cd = (BALANCE.cook && BALANCE.cook.cooldownMs) || 0;
      if (now - (this.cookAt.get(ck) || 0) < cd) return;
      const p = this.state.players.get(client.sessionId), a = this.accts.get(client.sessionId);
      if (!p || !a) return;
      const id = String((m && m.id) || "");
      if (!econ.cook(a, id)) return;
      econ.grantXp(a, "cooking", id === "meat" ? 14 : 12);
      this.cookAt.set(ck, now);
      this.afterEcon(client, p, a);
    });
    this.onMessage("econ_fire", this.onEcon((p, a) => econ.makeFire(a, FIRE_FLINT, FIRE_WOOD)));
    this.onMessage("econ_build", this.onEcon((p, a, m) => { const c = BUILD_COST[String(m.type || "")]; return c ? econ.build(a, String(m.type), c) : false; }));
    this.onMessage("econ_unbuild", this.onEcon((p, a, m) => { const r = BUILD_REFUND[String(m.type || "")]; return r ? econ.unbuild(a, String(m.type), r) : false; }));
    this.onMessage("econ_consume", this.onEcon((p, a, m) => { // eat one -> restore HP server-authoritatively
      const id = String(m.id || "");
      const now = Date.now();
      if (p._eatAt && now - p._eatAt < 1500) return false; // eat tick (RS-style): food was an instant ~1200-HP pool — one bite per 1.5s
      if (!econ.take(a, id, 1)) return false;           // must actually hold the food
      const heal = foodHealFor(id);
      if (heal > 0 && p.health > 0) p.health = Math.min(p.maxHealth || maxHpFor(1), p.health + heal); // server owns health in combat
      p._eatAt = now;
      p._atkAt = now; p._pvpAt = now; // eating counts as your action this beat — the next swing waits a full cooldown
      return true;
    }));
    // pick a display username (wallet account = address; username is the human-facing name). Unique, validated.
    this.onMessage("set_username", async (client, m) => {
      if (this._flood(client)) return; // SECURITY: was unthrottled — each call awaits a DB write/uniqueness check
      const acct = this.accts.get(client.sessionId), addr = this.acctKeys.get(client.sessionId);
      if (!acct || !addr) return; // authed players only
      const r = await store.setUsername(addr, String((m && m.name) || "")); // sync on SQLite, async on Postgres

      if (!r.ok) { client.send("username_err", { error: r.error }); return; }
      acct.inv.username = r.name; markAcctDirty(addr, acct);
      const pl = this.state.players.get(client.sessionId); if (pl) pl.name = r.name.slice(0, 16); // live display update
      client.send("youare", { addr, username: r.name });
    });
    this.onMessage("econ_bury", this.onEcon((p, a) => econ.bury(a) ? true : false)); // bury a Bone -> Prayer XP (server-authoritative)
    // ---- Prayer (RuneScape-style) — toggle a prayer you have the LEVEL for; points drain while any
    // are active (see the prayer clock below) and recharge at the church ALTAR. Fully server-side:
    // the client only sends toggles, every level/point/proximity check happens here.
    this.onMessage("pray_toggle", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const acct = this.accts.get(client.sessionId);
      if (!p || !acct) return; // guests have no prayer skill
      const i = PRAYERS.findIndex((pr) => pr.id === String((m && m.id) || ""));
      if (i < 0) return;
      if (econ.skillLvl(acct, "prayer") < PRAYERS[i].level) return; // SERVER-authoritative level gate
      const bit = 1 << i;
      if (p.prayers & bit) p.prayers &= ~bit;         // deactivate
      else if (p.prayerPoints > 0) p.prayers |= bit;  // activate — only with points left in the pool
    });
    // recharge to full — only when SERVER-verified beside the church altar: the outdoor world tile
    // (this.world.altar) or, while `inside`, the church interior's altar (interiors report interior-
    // LOCAL coords, so CHURCH_ALTAR is checked in that space; worst case a tampered inside:true wins
    // a free refill, which is worthless — a rejoin refills prayer points anyway).
    this.onMessage("pray_altar", (client) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      const alt = this.world.altar;
      if (!alt) return; // this map has no altar (cave/volcano/deep)
      const lp = livePos(p);
      const near = Math.hypot(lp.x - alt.x, lp.y - alt.y) <= 2.2
        || (p.inside && Math.hypot(lp.x - CHURCH_ALTAR.x, lp.y - CHURCH_ALTAR.y) <= 2.2); // kneeling in the nave
      if (!near) return;
      const acct = this.accts.get(client.sessionId); if (acct) p.prayerMax = Math.max(1, Math.min(65535, econ.skillLvl(acct, "prayer"))); // fill to the CURRENT Prayer level's max, never a stale value
      p.prayerPoints = p.prayerMax;
      client.send("prayer", { kind: "recharge", points: p.prayerPoints }); // client flash: "Your prayer points are restored"
    });
    // trade with the NPC stall / blacksmith (uses the same server coins as the market)
    this.onMessage("econ_sell", this.onEcon((p, a, m) => econ.sell(a, String(m.id || ""), m.qty) > 0));
    this.onMessage("econ_sellall", this.onEcon((p, a) => econ.sellAll(a) >= 0));
    this.onMessage("econ_buyseed", this.onEcon((p, a, m) => econ.buySeed(a, String(m.crop || ""), m.qty)));
    const gearKind = (k) => (["weapon", "pick", "helmet", "body", "legs"].includes(k) ? k : "body"); // validate the kind (legacy "armor"/unknown -> body/chestplate)
    this.onMessage("econ_buygear", this.onEcon((p, a, m) => econ.buyGear(a, gearKind(m.kind), m.idx | 0)));
    this.onMessage("econ_sellgear", this.onEcon((p, a, m) => econ.sellGear(a, gearKind(m.kind), m.idx | 0)));
    this.onMessage("econ_equipgear", this.onEcon((p, a, m) => econ.equipGear(a, gearKind(m.kind), m.idx | 0)));
    this.onMessage("econ_buypotion", this.onEcon((p, a, m) => econ.buyPotion(a, String(m.which || "")))); // Apothecary shop
    this.onMessage("econ_drinkpotion", this.onEcon((p, a, m) => { // consume a potion -> apply a SERVER-side buff/heal to the live player
      const which = String(m.which || "");
      const now = Date.now();
      // Health potion: SERVER-enforced ~1s drink cooldown so it can't be chain-spammed to full in a PvP
      // fight (matches the client's 1s drink cast). Gate BEFORE consuming so a potion isn't wasted.
      if (which === "health" && p._drinkAt && now - p._drinkAt < 1000) return false;
      if (!econ.drinkPotion(a, which)) return false;
      if (which === "strength") p.strengthUntil = now + 60000;          // +25% mob damage for 60s (applied in attackmob)
      else if (which === "regen") { p.regenUntil = now + 5000; p._regenAt = now; } // heal ~10 HP/s for 5s (applied in updateMobs)
      else if (which === "health") { p.health = Math.min(p.maxHealth || maxHpFor(1), (p.health || 0) + 50); p._drinkAt = now; } // instant +50 HP (server-authoritative, synced)
      else if (which === "speed") p.speedUntil = now + 30000;           // +40% move speed for 30s (client applies the multiplier, gated on this timer)
      else if (which === "antifire") p.antifireUntil = now + 60000;     // halves fire-mob (demon/dragon/imp/obsidian) damage for 60s (applied in updateMobs)
      return true;
    }));
    this.onMessage("econ_tool", this.onEcon((p, a, m) => { // persist NPC-given tools
      const id = String(m && m.id), ok = econ.grantTool(a, id);
      if (id === "seed" && !a.inv.seedGift) { a.inv.seedGift = true; econ.give(a, "s_turnip", 1); } // Maren's starter turnip seed (once)
      return ok;
    }));
    this.onMessage("econ_deposit", this.onBank((p, a, m) => econ.deposit(a, String(m.id || ""), m.qty) > 0));
    this.onMessage("econ_withdraw", this.onBank((p, a, m) => econ.withdraw(a, String(m.id || ""), m.qty) > 0));
    this.onMessage("econ_bankcoins", this.onBank((p, a, m) => { // move coins carried<->banked (server-authoritative; bank coins are death-safe)
      const op = String(m.op || ""), n = Math.floor(Number(m.n) || 0);
      if (n <= 0) return false;
      // Can't stash carried coins into the death-safe bank while in a dangerous realm — otherwise you
      // nullify all coin risk one packet before dying. Withdrawing stays allowed.
      const dangerous = this.world.isDeep || this.mapId === "volcano" || inPvpZone(Math.round(livePos(p).x), Math.round(livePos(p).y));
      if (op === "deposit" && dangerous) return false;
      if (op === "deposit") return econ.bankDepositCoins(a, n) > 0;
      if (op === "withdraw") return econ.bankWithdrawCoins(a, n) > 0;
      return false;
    }));
    this.onMessage("econ_reorder", this.onEcon((p, a, m) => econ.reorder(a, m.order))); // cosmetic backpack slot positions (counts untouched)
    // quest progress -> account inv (was localStorage-only, so it reset on a new device / cleared storage).
    // tutorialStep is MONOTONIC server-side (a forged packet can't rewind it to re-farm step rewards).
    this.onMessage("dismount", this.onEcon((p, a) => { if (!a.inv.mount) return false; a.inv.mount = null; return true; })); // release the mount (server-authoritative)
    this.onMessage("set_quests", this.onEcon((p, a, m) => {
      if (!m || typeof m !== "object") return false;
      const q = a.inv.quests || (a.inv.quests = { tutorialStep: 0, daily: [], dailyDay: -1 });
      const step = Math.max(0, Math.min(64, Number(m.tutorialStep) || 0));
      q.tutorialStep = Math.max(q.tutorialStep | 0, step); // never decreases
      if (Array.isArray(m.daily)) q.daily = m.daily.slice(0, 12).map((d) => ({ id: String((d && d.id) || "").slice(0, 40), n: Math.max(0, Math.min(9999, Number(d && d.n) || 0)), need: Math.max(0, Math.min(9999, Number(d && d.need) || 0)), done: !!(d && d.done), label: String((d && d.label) || "").slice(0, 80), reward: Math.max(0, Math.min(100000, Number(d && d.reward) || 0)) }));
      if (typeof m.dailyDay === "number") q.dailyDay = m.dailyDay | 0;
      return true;
    }));
    // (skills start FRESH server-side per user 1611 — no localStorage import handler)
    // TEST-ONLY skill grant — gated behind MYTHARUS_TEST_HOOKS so it NEVER exists on the live server.
    // The suite uses it to level an account authoritatively for the deep-Wilderness gate tests.
    if (process.env.MYTHARUS_TEST_HOOKS) this.onMessage("econ_testxp", this.onEcon((p, a, m) => !!econ.grantXp(a, String(m && m.id), Math.floor(Number(m && m.xp) || 0))));
    // admin map editor: paint a surface tile (ground and/or prop). SERVER-AUTHORITATIVE admin gate.
    this.onMessage("admin_setmapconn", (client, m) => { // admin: overwrite the map-connection graph (authoring; live movement unaffected for now)
      const key = this.acctKeys.get(client.sessionId);
      if (!key || !ADMINS.has(key) || this.world !== WORLD) return;
      if (!m || !Array.isArray(m.connections)) return;
      const SIDES = new Set(["N", "S", "E", "W"]);
      const clean = m.connections.slice(0, 200).filter((c) => c && typeof c.a === "string" && typeof c.b === "string" && SIDES.has(c.aSide) && SIDES.has(c.bSide))
        .map((c) => ({ a: String(c.a).slice(0, 16), aSide: c.aSide, b: String(c.b).slice(0, 16), bSide: c.bSide, start: Math.max(0, Math.min(108, c.start | 0)), length: Math.max(1, Math.min(108, (c.length | 0) || 36)) }));
      MAP_CONN = clean;
      persistOverrides();
      this.broadcast("worldedit", { isAdmin: false, connections: MAP_CONN }); // everyone refreshes the graph (admin flag re-sent per-client on join)
    });
    this.onMessage("admin_settile", (client, m) => {
      const key = this.acctKeys.get(client.sessionId);
      if (!key || !ADMINS.has(key) || this.world !== WORLD) return; // only allowlisted admins, only the surface world
      const x = m.x | 0, y = m.y | 0;
      if (!WORLD.inBounds(x, y)) return;
      const o = { x, y };
      if (typeof m.g === "number" && m.g >= 0 && m.g <= 15) o.g = m.g | 0;          // ground tile id
      if (m.p !== undefined) o.p = (m.p && PAINT_PROPS.has(m.p.type)) ? { type: m.p.type, variant: (m.p.variant | 0) } : null; // prop, or null to clear
      if (o.g === undefined && o.p === undefined) return;
      if (!applyOverride(o)) return;
      const ex = TILE_OVERRIDES.find((t) => t.x === x && t.y === y);             // one merged entry per cell
      if (ex) { if (o.g !== undefined) ex.g = o.g; if (o.p !== undefined) ex.p = o.p; ex._t = Date.now(); } else { o._t = Date.now(); TILE_OVERRIDES.push(o); } // _t: paint time — merges are last-write-wins per cell
      persistOverrides();
      this.broadcast("tileedit", o);                                            // live to everyone in this surface room
    });
    // admin map editor (Stage 2): place or remove a building. SERVER-AUTHORITATIVE admin gate.
    this.onMessage("admin_setbuilding", (client, m) => {
      const key = this.acctKeys.get(client.sessionId);
      const x = m.x | 0, y = m.y | 0;
      // every rejection is LOGGED (admin actions are rare + this was a silent black box when placements failed)
      const rej = (why, extra) => console.log(`admin_setbuilding REJECTED (${why}) key=${key || "?"} at ${x},${y} model=${(m && m.model) || ""}${extra ? " " + extra : ""}`);
      if (!key || !ADMINS.has(key) || this.world !== WORLD) return rej(!key ? "no-acct" : !ADMINS.has(key) ? "not-admin" : "not-surface-world");
      if (!WORLD.inBounds(x, y)) return rej("oob");
      if (m.remove) {
        const rb = WORLD.removeBuilding(x, y); // ANY building — core town buildings included
        if (!rb) return rej("remove-miss");
        if (rb.admin) { BUILD_OVERRIDES = BUILD_OVERRIDES.filter((b) => !(rb.x === b.x && rb.y === b.y)); setTomb("abld", rb.x, rb.y); } // un-place + TOMBSTONE (absence alone gets resurrected by merges)
        else REMOVED.push({ t: "bld", x: rb.x, y: rb.y });                       // record core-building deletion so it stays gone across restarts
        persistOverrides();
        this.broadcast("buildingedit", { remove: true, x, y });
        console.log(`admin_setbuilding: ${key} removed ${rb.model} at ${rb.x},${rb.y}`);
        return;
      }
      const model = String(m.model || ""), foot = BUILD_FOOT[model];
      if (!foot) return rej("unknown-model");
      const face = m.face === "se" ? "se" : "sw";
      if (x < 1 || y < 1 || x + foot > WORLD.w - 1 || y + foot > WORLD.h - 1) return rej("edge");
      for (const h of WORLD.houses) if (x < h.x + h.foot && x + foot > h.x && y < h.y + h.foot && y + foot > h.y) return rej("overlap", `with ${h.model || "?"}@${h.x},${h.y} foot=${h.foot}`);
      const b = { x, y, foot, model, face, _at: Date.now() };
      WORLD.addBuilding(b);
      BUILD_OVERRIDES.push(b);
      persistOverrides();
      this.broadcast("buildingedit", b);
      console.log(`admin_setbuilding: ${key} placed ${model} at ${x},${y}`);
    });
    // admin FURNITURE editor: place/remove interior props on a building kind's shared 9x7 template.
    // Server-side interiors aren't simulated (collision/render are client concerns), so this only
    // validates, stores (LWW via _t), persists and broadcasts.
    this.onMessage("admin_setinterior", (client, m) => {
      const key = this.acctKeys.get(client.sessionId);
      if (!key || !ADMINS.has(key)) return;
      const kind = String((m && m.kind) || "");
      if (!INT_KINDS.has(kind)) return;
      const x = m.x | 0, y = m.y | 0;
      if (x < 1 || x > 7 || y < 1 || y > 5) return;                              // inside the 9x7 shell walls
      let p = (m.p && FURNITURE.has(String(m.p.type))) ? { type: String(m.p.type), variant: (m.p.variant | 0) || 0 } : null;
      if (p && p.type === "rug") p = { ...p, color: "#8a2f3c", edge: "rgba(90,20,30,0.5)" }; // rugs need a colour to render; fixed palette (client colours are not trusted)
      if (m.p && !p) return;                                                    // unknown furniture type
      const ex = INT_EDITS.find((t) => t.kind === kind && t.x === x && t.y === y);
      if (ex) { ex.p = p; ex._t = Date.now(); } else INT_EDITS.push({ kind, x, y, p, _t: Date.now() });
      WORLD_EDIT_V++;
      persistOverrides();
      this.broadcast("interioredit", { kind, x, y, p }); // this room live; the other world via the map-sync poll
      console.log(`admin_setinterior: ${key} ${p ? "placed " + p.type : "cleared"} in ${kind} at ${x},${y}`);
    });
    this.onMessage("admin_setnpc", (client, m) => { // admin: place or delete an NPC (server-gated)
      const key = this.acctKeys.get(client.sessionId);
      if (!key || !ADMINS.has(key) || this.world !== WORLD) return;
      const x = m.x | 0, y = m.y | 0;
      if (!WORLD.inBounds(x, y)) return;
      if (m.remove) {
        const n = WORLD.removeNpc(x, y);
        if (!n) return;
        // If this was an admin-PLACED npc, un-place it (drop from NPC_ADDED) — otherwise NPC_ADDED is
        // re-applied on boot AFTER REMOVED and the npc reappears. A CORE/gen npc records a deletion instead.
        const before = NPC_ADDED.length;
        NPC_ADDED = NPC_ADDED.filter((a) => a.x !== n.x || a.y !== n.y);
        if (NPC_ADDED.length === before) REMOVED.push({ t: "npc", x: n.x, y: n.y });
        else setTomb("anpc", n.x, n.y); // admin-placed: tombstone so a merge can't resurrect it
        persistOverrides();
        this.broadcast("npcedit", { remove: true, x: n.x, y: n.y });
        return;
      }
      const npcKey = String(m.npc || "");
      if (!WORLD.addNpc(x, y, npcKey)) return;                                   // unknown roster key -> reject
      REMOVED = REMOVED.filter((r) => !(r.t === "npc" && r.x === x && r.y === y)); // clear a stale removal so this add sticks
      NPC_ADDED.push({ x, y, key: npcKey, _at: Date.now() });
      persistOverrides();
      this.broadcast("npcedit", { add: true, x, y, key: npcKey });
    });
    this.onMessage("econ_query", (client) => {
      if (this._flood(client)) return;
      const acct = this.accts.get(client.sessionId);
      if (acct) client.send("econ", econ.snapshot(acct));
    });

    // ---- player marketplace (GLOBAL across all maps — uses the shared MARKET) ----
    // LIST: escrow the items out of the seller's SERVER inventory (can't list what you
    // don't own — closes the consignment edge). Roll back the listing if the take fails.
    this.onMessage("market_list", async (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const key = this.acctKeys.get(client.sessionId);
      const acct = this.accts.get(client.sessionId);
      if (!p || !key || !acct || !m) return client.send("market_error", { error: "auth" });
      const r = listItem(MARKET, key, p.name, m.item, m.qty, m.price);
      if (r.error) return client.send("market_error", { error: r.error });
      if (!econ.take(acct, r.listing.item, r.listing.qty)) {
        cancelListing(MARKET, key, r.listing.id); // undo the listing — they didn't own the goods
        return client.send("market_error", { error: "no_items" });
      }
      this.afterEcon(client, p, acct); // inventory dropped (snapshot + schema mirror)
      await persistAcct(key, acct);    // SECURITY: escrow debit durable BEFORE the listing record...
      await persistMarketNow();        // ...so a crash can't leave a listing whose items are still in the acct (dupe)
      scheduleMarketSync();            // coalesced broadcast (durability already forced above)
      client.send("market_note", { kind: "listed", item: r.listing.item, qty: r.listing.qty, price: r.listing.price });
    });

    // a client asks for the current listings (sent on opening the market — avoids any
    // join-time race where the initial push arrives before handlers are registered)
    this.onMessage("market_query", (client) => {
      if (this._flood(client)) return;
      client.send("market", { listings: viewListings(MARKET) });
    });

    // CANCEL: return the escrowed goods to the seller's server inventory
    this.onMessage("market_cancel", async (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const key = this.acctKeys.get(client.sessionId);
      const acct = this.accts.get(client.sessionId);
      if (!p || !key || !acct || !m) return client.send("market_error", { error: "auth" });
      const r = cancelListing(MARKET, key, m.id);
      if (r.error) return client.send("market_error", { error: r.error });
      await persistMarketNow();        // SECURITY: listing removal durable BEFORE the item refund...
      econ.give(acct, r.item, r.qty);
      this.afterEcon(client, p, acct);
      await persistAcct(key, acct);    // ...so a crash can't return items while the listing still exists (dupe)
      broadcastMarketG();
      client.send("market_note", { kind: "returned", item: r.item, qty: r.qty });
    });

    // BUY: server moves coins buyer->seller and gives the buyer the goods (server inv).
    // The seller may be on a different map — creditSellerG reaches them globally.
    this.onMessage("market_buy", async (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const key = this.acctKeys.get(client.sessionId);
      const acct = this.accts.get(client.sessionId);
      if (!p || !key || !acct || !m) return client.send("market_error", { error: "auth" });
      const r = buyListing(MARKET, key, acct.coins, m.id, m.qty); // debits listing qty synchronously (no double-buy)
      if (r.error) return client.send("market_error", { error: r.error });
      acct.coins -= r.cost;                 // debit buyer (shared in-memory acct, atomic)
      econ.give(acct, r.item, r.qty);       // buyer receives the goods (server-owned)
      this.afterEcon(client, p, acct);
      await persistMarketNow();             // SECURITY: listing decrement durable BEFORE the buyer's goods...
      await persistAcct(key, acct);         // ...so a crash can't leave the item re-buyable after it was handed out (dupe)
      await creditSellerG(r.seller, r.cost); // pay the seller (any map/offline; persists them) — last, so worst-case crash is a self-loss not a dupe
      broadcastMarketG();
      client.send("market_note", { kind: "bought", item: r.item, qty: r.qty, cost: r.cost });
    });

    // ---- GRAND EXCHANGE (order-matching) — server-authoritative; escrow + matching + collection boxes ----
    this.onMessage("ge_offer", async (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId), key = this.acctKeys.get(client.sessionId), acct = this.accts.get(client.sessionId);
      if (!p || !key || !acct || !m) return client.send("ge_error", { error: "auth" });
      let r; // row-locked read-modify-write on the SHARED cross-world book; escrow debit persists before the row commits (same crash ordering as before)
      try { r = await runOnExchange((x) => ge.placeOffer(x, acct, key, p.name, m, Date.now()), () => { this.afterEcon(client, p, acct); return persistAcct(key, acct); }); }
      catch (e) { console.log("ge_offer txn failed:", e.message); return client.send("ge_error", { error: "busy" }); }
      if (r.error) return client.send("ge_error", { error: r.error });
      notifyBoxes(r.affected);                      // refresh online counterparties' collection-box view (this world; other worlds see it on their next view refresh)
      client.send("ge_note", { kind: "offer", id: r.order.id, side: r.order.side, item: r.order.item, filled: r.filled });
      client.send("ge_mine", ge.viewMine(EXCHANGE, key));
      client.send("ge", ge.viewBook(EXCHANGE, r.order.item));
    });
    this.onMessage("ge_cancel", async (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId), key = this.acctKeys.get(client.sessionId), acct = this.accts.get(client.sessionId);
      if (!p || !key || !acct || !m) return client.send("ge_error", { error: "auth" });
      let r; // order removal commits (row txn) BEFORE the escrow refund persists — same anti-dupe ordering as before
      try { r = await runOnExchange((x) => ge.cancelOffer(x, acct, key, m.id | 0)); }
      catch (e) { console.log("ge_cancel txn failed:", e.message); return client.send("ge_error", { error: "busy" }); }
      if (r.error) return client.send("ge_error", { error: r.error });
      this.afterEcon(client, p, acct);
      await persistAcct(key, acct);
      client.send("ge_mine", ge.viewMine(EXCHANGE, key));
    });
    this.onMessage("ge_collect", async (client) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId), key = this.acctKeys.get(client.sessionId), acct = this.accts.get(client.sessionId);
      if (!p || !key || !acct) return client.send("ge_error", { error: "auth" });
      let r; // box cleared commits (row txn) BEFORE the account credit persists — same anti-dupe ordering as before
      try { r = await runOnExchange((x) => ge.collect(x, acct, key)); }
      catch (e) { console.log("ge_collect txn failed:", e.message); return client.send("ge_error", { error: "busy" }); }
      this.afterEcon(client, p, acct);
      await persistAcct(key, acct);
      client.send("ge_note", { kind: "collected", coins: r.coins, items: r.items });
      client.send("ge_mine", ge.viewMine(EXCHANGE, key));
    });
    this.onMessage("ge_query", async (client, m) => { if (this._flood(client)) return; await refreshExchangeView(); client.send("ge", ge.viewBook(EXCHANGE, String((m && m.item) || ""))); });
    this.onMessage("ge_prices", async (client, m) => { if (this._flood(client)) return; await refreshExchangeView(); const items = (Array.isArray(m && m.items) ? m.items : []).slice(0, 300).filter(ge.geTradeable); client.send("ge_prices", { prices: ge.viewPrices(EXCHANGE, items) }); }); // SECURITY: slice BEFORE filter — a multi-million-element client array must not be walked in full (event-loop DoS across all rooms)
    this.onMessage("ge_mine", async (client) => {
      if (this._flood(client)) return;
      const key = this.acctKeys.get(client.sessionId); if (!key) return;
      await refreshExchangeView(); // cross-world: fills executed on another world land in your box via the shared row
      client.send("ge_mine", ge.viewMine(EXCHANGE, key));
    });
    // ---- bond <-> MYTH marketplace: sellers escrow bonds for a MYTH price; buyers pay with an on-chain
    // approval (server/myth.js settles 95% to the seller, 5% fee). ALL gated on myth.mythEnabled() so the
    // whole feature is inert until the MYTH_* env is configured. Settlement runs OFF the row lock. ----
    this.onMessage("myth_config", (client) => { // client asks what to approve (spender/token/chain/decimals)
      if (this._flood(client)) return;
      const s = myth.mythStatus();
      client.send("myth_config", { enabled: s.ready, spender: s.spender, token: s.token, chainId: s.chainId, decimals: s.decimals, feeBps: s.feeBps, rpc: s.rpc, rpcs: s.rpcs, chainName: s.chainName });
    });
    this.onMessage("myth_listings", async (client) => {
      if (this._flood(client)) return;
      await refreshExchangeView(); // cross-world: a listing made on another world shows up via the shared row
      const key = this.acctKeys.get(client.sessionId), now = Date.now();
      client.send("myth_listings", { listings: mythbond.viewListings(EXCHANGE.mythbook, now), mine: key ? mythbond.viewMyListings(EXCHANGE.mythbook, key, now) : [] });
    });
    this.onMessage("myth_list", async (client, m) => { // SELLER: escrow bonds + list for a MYTH price (base units)
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId), key = this.acctKeys.get(client.sessionId), acct = this.accts.get(client.sessionId);
      if (!p || !key || !acct || !m) return client.send("ge_error", { error: "auth" });
      if (!myth.mythEnabled()) return client.send("ge_error", { error: "myth_off" });
      let r;
      try { r = await runOnExchange((x) => ge.usedSlots(x, key) >= ge.GE_MAX_OPEN_PER_ACCT ? { error: "too_many" } : mythbond.listBond(x.mythbook, acct, key, m, Date.now()), () => { this.afterEcon(client, p, acct); return persistAcct(key, acct); }); } // a MYTH listing takes a GE slot (shared cap with coin offers)
      catch (e) { console.log("myth_list txn failed:", e.message); return client.send("ge_error", { error: "busy" }); }
      if (r.error) return client.send("ge_error", { error: r.error });
      client.send("myth_note", { kind: "listed", listing: r.listing }); client.send("econ", econ.snapshot(acct));
      client.send("myth_mine", mythbond.viewMyListings(EXCHANGE.mythbook, key, Date.now()));
    });
    this.onMessage("myth_cancel", async (client, m) => { // SELLER: cancel a listing -> escrowed bonds go to the GE collection box
      if (this._flood(client)) return;
      const key = this.acctKeys.get(client.sessionId);
      if (!key || !m) return client.send("ge_error", { error: "auth" });
      let r;
      // remove the listing AND return the bonds to the collection box in ONE row-locked op (atomic; no dual-write)
      try { r = await runOnExchange((x) => { const c = mythbond.cancelListing(x.mythbook, key, m.id | 0, Date.now()); if (c.deliver) ge.addBoxItem(x, c.seller, "bond", c.qty); return c; }); }
      catch (e) { console.log("myth_cancel txn failed:", e.message); return client.send("ge_error", { error: "busy" }); }
      if (r.error) return client.send("ge_error", { error: r.error });
      client.send("myth_note", { kind: "cancelled", qty: r.qty });
      client.send("ge_mine", ge.viewMine(EXCHANGE, key)); // returned bond now sits in the collection box (claim via ge_collect)
      client.send("myth_mine", mythbond.viewMyListings(EXCHANGE.mythbook, key, Date.now()));
    });
    this.onMessage("myth_buy", async (client, m) => { // BUYER: pay MYTH (their signed approval) for a listed bond
      if (this._flood(client)) return;
      const key = this.acctKeys.get(client.sessionId);
      if (!key || !m) return client.send("ge_error", { error: "auth" });
      if (!myth.mythEnabled()) return client.send("ge_error", { error: "myth_off" });
      const listingId = m.id | 0;
      // 1) RESERVE (transactional) so two buyers can't settle the same listing
      let rv;
      try { rv = await runOnExchange((x) => mythbond.reserveFill(x.mythbook, key, listingId, Date.now())); }
      catch (e) { return client.send("ge_error", { error: "busy" }); }
      if (rv.error) return client.send("ge_error", { error: rv.error });
      const release = async () => { try { await runOnExchange((x) => mythbond.finalizeFill(x.mythbook, key, listingId, rv.tradeId, false, Date.now())); } catch (e) {} };
      // 2) mark SETTLING durably BEFORE any funds move — this is the lock the crash/timeout recovery depends on,
      //    so if it doesn't commit we ABORT (never settle without it) (audit NEW-M1).
      let ms;
      try { ms = await runOnExchange((x) => mythbond.markSettling(x.mythbook, listingId, rv.tradeId, null, Date.now())); } catch (e) { ms = { error: "busy" }; }
      if (!ms || ms.error) { await release(); return client.send("ge_error", { error: "busy" }); }
      // 3) SETTLE on-chain OFF the lock. Serialise settles per-node (mythSettleChain) AND cluster-wide via a
      //    Postgres advisory lock (store.withSettleLock, keyed by the spender wallet) so concurrent buys on ANY
      //    node can't collide on the spender nonce / double-pay (audit NEW-H1). onSent records the seller-leg tx hash.
      const onSent = async (sellerTx) => { try { await runOnExchange((x) => mythbond.markSettling(x.mythbook, listingId, rv.tradeId, sellerTx, Date.now())); } catch (e) {} };
      let settleErr = null, definitive = true;
      const doSettle = () => store.withSettleLock(myth.settleLockKey(), () => myth.settle({ tradeId: rv.tradeId, buyer: rv.buyerAddr, seller: rv.sellerAddr, units: rv.priceUnits, onSent }));
      const p = mythSettleChain.then(doSettle, doSettle); mythSettleChain = p.catch(() => {});
      try { await p; } catch (e) { settleErr = (e && e.message) || String(e); definitive = !(e && e.definitive === false); }
      // 4) DEFINITIVE failure (no funds moved) -> release the reservation. UNKNOWN outcome -> LEAVE it settling so
      //    the reconciler resolves it from the chain; NEVER release/re-sell a maybe-paid trade (audit NEW-C1).
      if (settleErr) {
        if (definitive) { await release(); return client.send("ge_error", { error: "settle_failed", detail: settleErr }); }
        return client.send("ge_error", { error: "settle_pending", detail: settleErr });
      }
      // 5) SUCCESS -> deliver the bond to the buyer's collection box ATOMICALLY (same row-locked op)
      let fin;
      try { fin = await runOnExchange((x) => { const f = mythbond.finalizeFill(x.mythbook, key, listingId, rv.tradeId, true, Date.now()); if (f.deliver) ge.addBoxItem(x, f.buyer, "bond", f.qty); return f; }); }
      catch (e) { console.log("myth_buy finalize failed:", e.message); return client.send("ge_error", { error: "finalize_failed", tradeId: rv.tradeId }); }
      if (fin && fin.error) return client.send("ge_error", { error: fin.error });
      client.send("myth_note", { kind: "bought", qty: rv.qty, listingId });
      client.send("ge_mine", ge.viewMine(EXCHANGE, key)); // the bought bond is waiting in the collection box (claim via ge_collect)
      client.send("myth_listings", { listings: mythbond.viewListings(EXCHANGE.mythbook, Date.now()), mine: mythbond.viewMyListings(EXCHANGE.mythbook, key, Date.now()) });
    });
    // ---- SECURE admin Bond mint (the supply lever): admin-gated (same as admin_settile) + per-call/per-window cap + append-only audit ----
    this.onMessage("admin_mintbond", async (client, m) => {
      if (this._flood(client)) return;
      const key = this.acctKeys.get(client.sessionId);
      if (!key || !ADMINS.has(key)) return; // silent for non-admins (don't leak the capability) — server-authoritative gate
      const target = String((m && m.account) || "").trim().toLowerCase();
      let qty = Math.floor(Number(m && m.qty) || 0);
      if (!target || !(qty >= 1)) return client.send("ge_error", { error: "bad_mint" });
      qty = Math.min(qty, BOND_MINT_MAX_PER_CALL);                       // per-call cap
      // serialize the whole read-check-mint-log so concurrent mints can't each pass a stale cap check (TOCTOU)
      bondMintChain = bondMintChain.then(async () => {
        const already = await store.bondMintedSince(Date.now() - BOND_MINT_WINDOW_MS); // per-window cap from the audit log
        if (already + qty > BOND_MINT_CAP) return client.send("ge_error", { error: "cap" });
        await giveBondG(target, qty);                                    // credit the target (online any map, or offline)
        await store.logBondMint(key, target, qty, Date.now());          // append-only audit row (never deleted)
        client.send("ge_note", { kind: "minted", target, qty, mintedWindow: already + qty, cap: BOND_MINT_CAP });
      });
      await bondMintChain.catch(() => {});
    });

    const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v)) ? Math.max(lo, Math.min(hi, v)) : null;
    const MOVE_MAX_PER_SEC = 20; // hard cap on total displacement per rolling second (generous vs ~12/s mounted)
    this.onMessage("move", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      if (!p || !m) return;
      let x = num(m.x, -64, 320), y = num(m.y, -64, 320);
      // anti-teleport: clamp displacement to a plausible max speed since the last move, so a
      // tampered client can't jump across the map to defeat proximity gates (loot/spin/attack/PvP).
      if (x !== null || y !== null) {
        const nx = x !== null ? x : p.x, ny = y !== null ? y : p.y;
        const now = Date.now(), last = this.lastMove.get(client.sessionId);
        let fx = nx, fy = ny;
        // Interiors report interior-LOCAL coords, so entering/leaving a building is a legitimate
        // coordinate DISCONTINUITY the anti-teleport clamp must not fight — it used to drag the
        // server position toward (4,1) at 12 tiles/s, so standing at the nave altar the server
        // still thought you were outside and pray_altar/stove proximity silently failed forever.
        // Entry jump is only accepted INTO the small interior box (≤16), and the exit jump only
        // lands within 4 tiles of the remembered door — neither is a free teleport.
        const insideFlag = typeof m.inside === "boolean" ? m.inside : p.inside;
        let doorJump = false;
        if (insideFlag !== p.inside) {
          if (insideFlag && nx >= 0 && nx <= 16 && ny >= 0 && ny <= 16) { p._doorX = p.x; p._doorY = p.y; doorJump = true; }
          else if (!insideFlag) { const dx0 = typeof p._doorX === "number" ? p._doorX : nx, dy0 = typeof p._doorY === "number" ? p._doorY : ny; fx = Math.max(dx0 - 4, Math.min(dx0 + 4, nx)); fy = Math.max(dy0 - 4, Math.min(dy0 + 4, ny)); doorJump = true; }
        }
        if (last && !doorJump) {
          const dt = Math.min(1, Math.max(0.02, (now - last.t) / 1000));
          const maxD = 12 * dt + 2; // ~12 tiles/s (generous vs. mounted walking) + slack
          const dist = Math.hypot(nx - last.x, ny - last.y);
          if (dist > maxD) { const s = maxD / dist; fx = last.x + (nx - last.x) * s; fy = last.y + (ny - last.y) * s; }
        }
        // SECURITY: the per-message "+2" slack compounds across packets (up to 60/s) into a huge
        // sustained speed (~130 tiles/s). Also cap TOTAL displacement over a rolling 1s window so a
        // packet flood can't stack the slack — this is the real per-second speed limit.
        let wt = (last && last.wt) || now, wd = (last && last.wd) || 0;
        if (now - wt >= 1000) { wt = now; wd = 0; } // roll the window
        if (doorJump) { wt = now; wd = 0; } // a door transition resets the speed window (the jump isn't running)
        if (last && !doorJump) {
          const step0 = Math.hypot(fx - last.x, fy - last.y);
          if (wd + step0 > MOVE_MAX_PER_SEC) { const rem = Math.max(0, MOVE_MAX_PER_SEC - wd), s2 = step0 > 0 ? rem / step0 : 0; fx = last.x + (fx - last.x) * s2; fy = last.y + (fy - last.y) * s2; }
        }
        const step = last ? Math.hypot(fx - last.x, fy - last.y) : 0;
        p.x = fx; p.y = fy;
        p.vx = Math.max(-9, Math.min(9, Number(m.vx) || 0)); // clamped velocity (dead-reckoning); ~9 > max mounted speed
        p.vy = Math.max(-9, Math.min(9, Number(m.vy) || 0));
        p.mt = now; // anchor time, so livePos() extrapolates from here
        this.lastMove.set(client.sessionId, { x: fx, y: fy, t: now, wt, wd: wd + step });
      }
      if (typeof m.facing === "number" && Number.isFinite(m.facing)) p.facing = m.facing & 3;
      if (typeof m.moving === "boolean") p.moving = m.moving;
      if (typeof m.inside === "boolean") p.inside = m.inside;
      if (typeof m.equip === "string") p.equip = m.equip.slice(0, 12);
      // weaponTier/armorTier are server-authoritative (set by the economy on buy/equip)
      // — never trust them from a move packet, or a tampered client could spoof gear.
    });

    // cosmetic appearance: server sanitizes to the allowed palette, then broadcasts
    // it via shared state and persists it on the account so it survives reconnects.
    this.onMessage("appearance", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      const look = sanitizeLook(m && m.look);
      p.look = JSON.stringify(look);
      const acct = this.accts.get(client.sessionId);
      if (acct) { acct.inv.look = look; markAcctDirty(acct.name, acct); } // authed only (debounced flush)
    });

    // name is set authoritatively from the signed token at join — ignore client-set names
    this.onMessage("identify", () => {});

    // broadcast chat, throttled per client to curb spam
    this.chatTimes = new Map();
    this.onMessage("chat", (client, m) => {
      if (this._flood(client)) return;
      const now = Date.now();
      const times = (this.chatTimes.get(client.sessionId) || []).filter((t) => now - t < 3000);
      if (times.length >= 4) return; // max 4 messages / 3s
      times.push(now); this.chatTimes.set(client.sessionId, times);
      const p = this.state.players.get(client.sessionId);
      const name = p ? p.name : "farmer";
      const text = (m && typeof m.text === "string") ? m.text.trim().slice(0, 140) : "";
      if (text) this.broadcast("chat", { name, text });
    });

    // ---- Prayer drain — its OWN clock (not the mob sim), so points drain even in mob-less rooms
    // (MYTHARUS_NO_MOBS tests + empty spawn tables). Each tick: points -= sum(active drains)*dt,
    // clamped ≥0; at 0 EVERY prayer auto-deactivates and the owner is told (client flashes
    // "You have run out of prayer points"). No passive regen — recharge at the church altar.
    this._prayerT = Date.now();
    this.clock.setInterval(() => {
      const now = Date.now();
      const dt = Math.min(2, Math.max(0, (now - this._prayerT) / 1000));
      this._prayerT = now;
      if (dt <= 0) return;
      this.state.players.forEach((p, sid) => {
        // persist health + prayer to the account EVERY tick in EVERY room (this clock, unlike updateMobs,
        // is mob-sim independent) so the values are always current for the onJoin restore -> a map switch
        // can never heal or refill. (Belt-and-suspenders alongside the updateMobs persist.)
        const a = this.accts.get(sid); if (a && a.inv) { a.inv.health = p.health; a.inv.prayerPoints = p.prayerPoints; a.inv.prayers = p.prayers; }
        if (!p.prayers) return;
        let drain = 0;
        for (let i = 0; i < PRAYERS.length; i++) if (p.prayers & (1 << i)) drain += PRAYERS[i].drain;
        const left = Math.max(0, (p.prayerPoints || 0) - drain * dt); // floats server-side; the uint16 wire floors it
        p.prayerPoints = left;
        if (left <= 0) {
          p.prayers = 0;
          const c = this.clientForPlayer(p);
          if (c) try { c.send("prayer", { kind: "out" }); } catch {}
        }
      });
    }, 250);

    // ---- spawn THIS piece's biome mobs + run its AI loop ----
    // (MYTHARUS_NO_MOBS lets the deterministic player/economy tests opt out)
    if (!process.env.MYTHARUS_NO_MOBS) {
      if (this.mapId === "cave") {                               // the mine: bats + slimes in the dark (spawned away from the entrance pocket)
        const table = BIOME_SPAWN.cave || {};
        for (const type in table) for (let i = 0; i < table[type]; i++) this.spawnServerMob(type);
      } else if (this.mapId === "volcano") {                     // dedicated combat arena: demons/giants/golems + a dragon
        const lava = BIOME_SPAWN.lava || {};
        for (const type in lava) for (let i = 0; i < lava[type]; i++) this.spawnServerMob(type);
        this.spawnServerMob("dragon");
        for (let i = 0; i < 2; i++) this.spawnServerMob("imp");  // expansion: skittering imps ...
        this.spawnServerMob("obsidian");                         // ... + the Obsidian Golem boss
      } else if (this.world.isDeep) {                            // deeper chained maps: escalating tier table
        const table = BIOME_SPAWN[this.world.deepKind + this.world.deepLevel] || {};
        for (const type in table) for (let i = 0; i < table[type]; i++) this.spawnServerMob(type);
      } else if (this.mapId === "surface") {
        // ONE room, five arms: seed each arm's biome table INSIDE its own band (spawnServerMob
        // records the band as the mob's home so it wanders/chases only within its arm — a
        // wilderness wolf can never drift into town).
        const CELLS = ["1_1", "1_0", "0_1", "2_1", "1_2"];
        for (const cell of CELLS) {
          const t = BIOME_SPAWN[pieceBiome(cell)] || {}, b = mapBounds(cell);
          for (const type in t) for (let i = 0; i < t[type]; i++) this.spawnServerMob(type, b.y0 + 1, b.y1 - 1, b.x0 + 1, b.x1 - 1);
        }
        if (this.world.farm) { const fm = this.world.farm;
          for (let i = 0; i < 2; i++) this.spawnServerMob("cow", fm.y0 + 1, fm.y1 - 1, fm.x0 + 1, fm.x1 - 1);
          for (let i = 0; i < 4; i++) this.spawnServerMob("chicken", fm.y0 + 1, fm.y1 - 1, fm.x0 + 1, fm.x1 - 1);
        }
      } else {
        const biome = pieceBiome(this.mapId);
        const table = BIOME_SPAWN[biome] || {};
        for (const type in table) for (let i = 0; i < table[type]; i++) this.spawnServerMob(type);
        if (this.mapId === "1_1" && this.world.farm) { // pen a few animals INSIDE Maren's fenced farm (the fence keeps them in)
          const fm = this.world.farm;
          for (let i = 0; i < 2; i++) this.spawnServerMob("cow", fm.y0 + 1, fm.y1 - 1, fm.x0 + 1, fm.x1 - 1);
          for (let i = 0; i < 4; i++) this.spawnServerMob("chicken", fm.y0 + 1, fm.y1 - 1, fm.x0 + 1, fm.x1 - 1);
        }
        // (the wilderness N arm is now the calm surface entry — its old lava-pit demons/giants live in the Deep Wild chain instead)
      }
      // hard ceiling on this room's mob population: base spawns doubled + slack. Necromancer summons
      // check it, so summon chains (or a tampered flood) can never balloon the room unboundedly.
      this.mobCap = Math.max(24, this.state.mobs.size * 2 + 12);
      this.setSimulationInterval((deltaMs) => this.updateMobs(deltaMs / 1000), 66); // ~15 Hz

    }
  }

  // place one mob on a free, non-solid tile inside THIS room's piece (optionally within a
  // y sub-range, e.g. the lava pit), away from the town spawn. Returns the mob id (or null).
  // opts (server-only, tracked on the mobAI entry): owner (the summoner's mob id — necromancer
  // summons), noRespawn (summons die for good).
  spawnServerMob(type, yMin, yMax, xMin, xMax, opts) {
    const def = MOB_TYPES[type];
    if (!def) return null;
    const o = opts || {};
    const y0 = yMin != null ? yMin : this.by0, y1 = yMax != null ? yMax : this.by1;
    const fx0 = xMin != null ? xMin : this.bx0 + 1, fx1 = xMax != null ? xMax : this.bx1 - 1;
    const penned = xMin != null; // a bounded spawn (e.g. the farm) — allow it near the town spawn
    const ent = !penned && this.world.spawnInside; // instanced maps (cave/volcano/deep): keep spawns off the entrance pocket
    for (let tries = 0; tries < 200; tries++) {
      const x = fx0 + Math.floor(Math.random() * Math.max(1, fx1 - fx0 + 1));
      const y = y0 + Math.floor(Math.random() * Math.max(1, y1 - y0 - 1));
      if (this.world.isSolid(x, y) || (this.world.onBuilding && this.world.onBuilding(x, y))) continue; // never spawn ON a building (incl. its door tile)
      if (!penned && Math.hypot(x - SPAWN.x, y - SPAWN.y) < 10) continue; // penned animals may be near spawn
      if (ent && Math.hypot(x - ent.x, y - ent.y) < 6) continue; // stay off the arrival pocket

      const mob = new Mob();
      mob.type = type; mob.x = x; mob.y = y; mob.ax = x; mob.ay = y; mob.vx = 0; mob.vy = 0; mob.facing = 0; mob.hp = def.hp; mob.maxHp = def.hp; mob.moving = false;
      mob.elite = false;
      // Elite variant roll (feature A): non-boss, non-passive spawns only. hp x2.5 here; dmg x1.5 /
      // XP x3 / double drop rolls are applied at runtime off the flag..
      if (!def.boss && !def.passive) {
        const rate = ELITE_RATE_ENV != null ? ELITE_RATE_ENV : ELITE_RATE;
        if (Math.random() < rate) { mob.elite = true; mob.hp = mob.maxHp = Math.round(def.hp * 2.5); }
      }
      const id = String(this.mobSeq++);
      this.state.mobs.set(id, mob);
      const hb = this.mapId === "surface" ? mapBounds(mapIdAt(x, y)) : null; // surface room: the mob's HOME arm — it wanders/chases/respawns only inside it
      this.mobAI.set(id, { wt: Math.random() * 3, wd: Math.random() * Math.PI * 2, at: 0.8 + Math.random() * 0.7, owner: o.owner || null, noRespawn: !!o.noRespawn, hb }); // brief initial bite cooldown so a just-spawned mob can't insta-hit
      return id;
    }
    return null;
  }

  clientForPlayer(p) {
    for (const c of this.clients) if (this.state.players.get(c.sessionId) === p) return c;
    return null;
  }

  // authoritative mob AI — chase/flee/wander toward the nearest outdoor player, move
  // with collision, and bite players in range (server applies the damage).
  updateMobs(dt) {
    if (dt <= 0 || dt > 0.5) return; // ignore pauses/huge steps
    // Keep each player's PERSISTED health current. A map switch JOINS the new room before it LEAVES the
    // old one, so onJoin must read the LIVE value here — not the stale last-leave one, which made health
    // "recover" to the previously-saved number on every switch.
    this.state.players.forEach((p, sid) => { const a = this.accts.get(sid); if (a && a.inv) { a.inv.health = p.health; a.inv.prayerPoints = p.prayerPoints; a.inv.prayers = p.prayers; } }); // persist health + prayer so they carry a map switch (no free heal/refill)
    const now = Date.now();
    this.state.players.forEach((p) => { const mh = p.maxHealth || maxHpFor(1); if (p.regenUntil > now && p.health > 0 && p.health < mh) { const rB = prayerBoost(p, "restore"); p.health = Math.min(mh, p.health + 10 * (rB > 0 ? rB : 1) * dt); } }); // Regen potion: ~10 HP/s while active; Rapid Restore prayer multiplies the rate (mag 2 = 2x)
    const players = [];
    const combatRoom = this.mapId === "volcano" || (this.world && this.world.isDeep); // volcano + deep maps are combat arenas: mobs aggro even though the client flags players "inside"
    this.state.players.forEach((p) => {
      const lp = livePos(p);
      // "inside" only grants mob safety when the SERVER confirms you're actually on a building footprint.
      // A client-set inside:true on an OPEN surface tile was free mob-immunity (risk-free farming + a
      // mob-immune PvP gank in the Wilderness). Combat arenas (volcano/deep) always aggro regardless.
      const housed = p.inside && !combatRoom && !!this.world.onBuilding && this.world.onBuilding(Math.round(lp.x), Math.round(lp.y)); // guard: only the surface World has onBuilding — an inside:true player in the MINES (cave world, not a combat room) crashed the process here every mob tick
      if (!(!housed && p.connected && !(p._mobGraceUntil > now))) return; // skip genuinely-housed/disconnected players + the just-arrived grace window
      if (combatRoom && this.world.inSafe && this.world.inSafe(Math.round(lp.x), Math.round(lp.y))) return; // standing in the arena's safe pocket (rift/entrance) -> mobs don't target or bite you
      players.push({ x: lp.x, y: lp.y, ref: p }); // extrapolated live pos + ref
    });
    if (!players.length) { this.state.mobs.forEach((m) => { if (m.moving || m.vx || m.vy) { m.moving = false; m.vx = 0; m.vy = 0; m.ax = m.x; m.ay = m.y; } }); return; } // nobody outdoors -> freeze every mob where it stands (zero its intent so a rejoining client sees it parked, not drifting from a stale velocity)
    this.state.mobs.forEach((m, key) => {
      const def = MOB_TYPES[m.type] || MOB_TYPES.wolf;
      const ai = this.mobAI.get(key); if (!ai) return;
      if (ai.at > 0) ai.at -= dt;
      const px = m.x, py = m.y; // pre-move position, for the dead-reckoning velocity
      let near = null, nd = 1e9;
      for (const p of players) {
        if (ai.hb && (p.x < ai.hb.x0 || p.x >= ai.hb.x1 || p.y < ai.hb.y0 || p.y >= ai.hb.y1)) continue; // LEASH: never aggro/chase a player outside this mob's home arm — crossing the seam drops the chase
        const d = Math.hypot(p.x - m.x, p.y - m.y); if (d < nd) { nd = d; near = p; }
      }
      if (nd > 24) { if (m.moving || m.vx || m.vy) { m.moving = false; m.vx = 0; m.vy = 0; m.ax = m.x; m.ay = m.y; } return; } // OPTIMISATION: off-screen -> freeze + publish a stopped intent
      let mvx = 0, mvy = 0, chasing = false;
      const wander = () => { ai.wt -= dt; if (ai.wt <= 0) { ai.wt = 1 + Math.random() * 2.5; ai.wd = Math.random() * Math.PI * 2; } mvx = Math.cos(ai.wd) * 0.5; mvy = Math.sin(ai.wd) * 0.5; };
      const scared = def.cowardly && m.hp < m.maxHp * 0.3; // cowardly mobs (imps) turn tail when badly hurt
      if (def.passive || scared) {
        if (near && nd < (scared ? 8 : (def.fleeRange || 5))) { chasing = true; if (nd > 0.1) { mvx = -(near.x - m.x) / nd; mvy = -(near.y - m.y) / nd; } }
        else wander();
      } else if (near && nd < def.aggro) {
        chasing = true;
        const reach = def.range || 1.6; // ranged mobs (cobra/necromancer) strike from def.range tiles out
        if (nd > (def.range ? def.range * 0.8 : 1.0)) { mvx = (near.x - m.x) / nd; mvy = (near.y - m.y) / nd; } // ranged: hold position once comfortably inside range
        if (nd < reach && ai.at <= 0 && losClear(this.world, m.x, m.y, near.x, near.y)) { // 1.6 covers grid-diagonals (= screen-horizontal); LOS so the mob also can't bite/spit through cover
          ai.at = def.attackCd;
          // Necromancer summons (spec P3): 25% of its attacks raise a skeleton beside it INSTEAD of
          // dealing damage. Cap: 2 LIVE summons per caster (dead ones free the slot — the mobAI entry
          // tracks owner) + the room-wide mobCap, so summoning can never balloon the population.
          let summoned = false;
          if (def.summons && Math.random() < 0.25) {
            let live = 0; this.mobAI.forEach((a2) => { if (a2.owner === key) live++; });
            if (live < 2 && this.state.mobs.size < (this.mobCap || 48)) {
              const sx = Math.round(m.x), sy = Math.round(m.y);
              const sid = this.spawnServerMob(def.summons,
                Math.max(this.by0, sy - 2), Math.min(this.by1 - 1, sy + 2),
                Math.max(this.bx0, sx - 2), Math.min(this.bx1 - 1, sx + 2),
                { owner: key, noRespawn: true }); // summons never respawn on their own
              if (sid != null) {
                summoned = true;
                this.broadcast("mobattack", { id: key, x: near.x, y: near.y, victim: "", blood: def.blood, dmg: 0, ranged: true, summon: true }); // cast flash, no damage
              }
            }
          }
          if (!summoned) {
            // 2026-07-10 rework: OSRS-style accuracy. Armour + the Defence skill now make you harder to
            // HIT (they live in the defence roll) instead of flatly shrinking damage; protect prayers
            // remain a flat reduction on landed hits. A BLOCKED (missed) hit trains Defence.
            const rr = near.ref, vc = this.clientForPlayer(near.ref);
            const vAcct = vc ? this.accts.get(vc.sessionId) : null;
            const red = Math.min(0.6, (rr.helmetTier || 0) * 0.04 + (rr.bodyTier || 0) * 0.12 + (rr.legsTier || 0) * 0.04); // summed armor across helmet/body/legs -> defence-roll equipment bonus
            const defLvl = vAcct ? econ.skillLvl(vAcct, "defence") : 1;
            const hitP = hitChance(mobAtkRoll(def.dmg), playerDefRoll(defLvl, red, prayerBoost(rr, "defence")));
            const scale = (BALANCE.combat && BALANCE.combat.mobDmgScale) ?? 1;
            let dealt = 0;
            if (Math.random() < hitP) {
              let hit = Math.floor(Math.random() * (def.dmg + 1)); // on a HIT: uniform 0..dmg roll (RS)
              if (m.elite) hit = Math.round(hit * 1.5); // Elite variant (feature A): x1.5 damage
              dealt = Math.round(hit * scale); // scale mob damage toward the 20..216 HP band
              if (rr.antifireUntil > now && FIRE_MOBS.has(m.type)) dealt = Math.round(dealt * 0.5); // Antifire potion (feature D): halves fire-mob damage while active
              const pray = prayerReduce(rr); if (pray > 0) dealt = Math.round(dealt * (1 - pray)); // protect prayers — flat reduction on landed hits (cap 60%)
            } else if (vAcct && rr._atkAt && now - rr._atkAt < BALANCE.defence.inCombatMs) {
              // BLOCK: Defence XP for the damage you just avoided — only while actively fighting back
              // (swung at something in the last 12s), so AFK-tanking a mob pit trains nothing.
              const xp = Math.min(BALANCE.defence.xpCap, Math.round(BALANCE.defence.xpPerBlock * def.dmg * scale) + 1);
              const lv = econ.grantXp(vAcct, "defence", xp);
              if (lv && vc) this.afterEcon(vc, rr, vAcct); // level check + ship the XP in the snapshot
            }
            near.ref.health = Math.max(0, near.ref.health - dealt); near.ref._combatAt = Date.now(); // victim in combat (anti-log)
            // tell everyone: lunge this mob + spray blood at the victim + show the damage number (so you see others take hits);
            // ranged:true lets the client draw a projectile streak (in def.blood) instead of a melee lunge
            this.broadcast("mobattack", { id: key, x: near.x, y: near.y, victim: vc ? vc.sessionId : "", blood: def.blood, dmg: dealt, blocked: dealt === 0, ranged: !!def.range });
            if (near.ref.health <= 0) this.respawn(near.ref, vc, (m.elite ? "Elite " : "") + def.label);
          }
        }
      } else wander();
      const sp = def.speed * (chasing ? 1 : 0.5) * dt;
      // keep mobs inside this room's quadrant (they belong to this map)
      const hb = ai.hb; // surface room: clamp a full tile INSIDE the mob's home arm (never on/over the seam); else the room bounds
      const nx = Math.max(hb ? hb.x0 + 1 : this.bx0, Math.min(hb ? hb.x1 - 2 : this.bx1 - 1, m.x + mvx * sp));
      const ny = Math.max(hb ? hb.y0 + 1 : this.by0, Math.min(hb ? hb.y1 - 2 : this.by1 - 1, m.y + mvy * sp));
      const ex = 0.45 * Math.sign(mvx), ey = 0.45 * Math.sign(mvy); // leading-edge margin so the mob's body never overlaps a solid tile (walk AROUND houses/trees, not onto them)
      const ob = (xx, yy) => this.world.onBuilding && this.world.onBuilding(xx, yy); // mobs avoid the FULL building footprint (incl. the door), not just the solid body
      if (!this.world.isSolid(Math.round(nx + ex), Math.round(m.y)) && !ob(Math.round(nx + ex), Math.round(m.y))) m.x = nx;
      if (!this.world.isSolid(Math.round(m.x), Math.round(ny + ey)) && !ob(Math.round(m.x), Math.round(ny + ey))) m.y = ny;
      // dead-reckoning: publish the intent (anchor + velocity) only on a real change + a slow keepalive WHILE moving
      const avx = dt > 0 ? (m.x - px) / dt : 0, avy = dt > 0 ? (m.y - py) / dt : 0, nowMs = Date.now();
      if (Math.abs(avx - (ai.lvx || 0)) > 0.4 || Math.abs(avy - (ai.lvy || 0)) > 0.4 || ((Math.abs(avx) + Math.abs(avy) > 0.05) && nowMs - (ai.lmt || 0) > 900)) {
        m.ax = m.x; m.ay = m.y; m.vx = avx; m.vy = avy; ai.lvx = avx; ai.lvy = avy; ai.lmt = nowMs;
      }
      const moving = Math.abs(mvx) + Math.abs(mvy) > 0.01;
      m.moving = moving;
      if (moving) { // 8-direction facing: front screen-angle = 135° + d*45° (voxelSprite8)
        const sdx = mvx - mvy, sdy = mvx + mvy;
        m.facing = ((Math.round((Math.atan2(sdy, sdx) - 3 * Math.PI / 4) / (Math.PI / 4)) % 8) + 8) % 8;
      }
    });
  }

  async onJoin(client, options = {}) {
    // Deep-Wilderness COMBAT-LEVEL gate — FULLY AUTHORITATIVE. The chain demands an escalating Combat
    // level (II=10 / III=15 / IV=20), computed from the account's OWN server-side skills (the client's
    // options.combat claim is ignored). Skills are server-granted on verified actions, so a tampered
    // client can neither forge its level nor joinOrCreate a wildN room under-level.
    if (this.world.isDeep && this.world.deepKind === "wild") {
      const need = [0, 10, 15, 20][this.world.deepLevel] || 0;
      const key = verify(options.token || ""); // signed identity; null for guests
      const cl = key ? await peekCombatLevel(key) : 0;
      if (cl < need) throw new Error("combat_gate:" + need);
    }
    const p = new Player();
    // SECURITY: never trust an arbitrary client spawn. An unclamped join position let a client
    // appear on ANY tile and bypass every proximity gate (spawn-on-a-victim to gank, or on a tomb
    // to loot). Clamp to this room's bounds; and on the instanced danger maps (deep wilds / volcano
    // / cave) force the safe entrance pocket so you can't spawn onto a target or a tombstone.
    {
      let sx = (typeof options.x === "number" && Number.isFinite(options.x)) ? options.x : (this.bx0 + this.bx1) / 2;
      let sy = (typeof options.y === "number" && Number.isFinite(options.y)) ? options.y : (this.by0 + this.by1) / 2;
      const instanced = this.world.isDeep || this.mapId === "cave" || this.mapId === "volcano";
      if (instanced) {
        // Instanced danger maps (deep wilds / cave / volcano) are the PvP + tomb-loot arena: clamp to
        // the room and FORCE the safe entrance pocket, so a client can't spawn onto a target or a tomb.
        sx = Math.max(this.bx0, Math.min(this.bx1, sx));
        sy = Math.max(this.by0, Math.min(this.by1, sy));
        const sf = this.world.safe;
        if (sf && !(sx >= sf.x0 && sx <= sf.x1 && sy >= sf.y0 && sy <= sf.y1)) { sx = (sf.x0 + sf.x1) / 2; sy = (sf.y0 + sf.y1) / 2; }
      } else {
        // Continuous overworld (cells share one world): just keep the spawn inside the world so a
        // client can't warp to absurd coords; the move handler re-clamps thereafter.
        sx = Math.max(0, Math.min(this.world.w, sx));
        sy = Math.max(0, Math.min(this.world.h, sy));
      }
      p.x = sx; p.y = sy;
    }
    p.vx = 0; p.vy = 0; p.mt = Date.now(); // dead-reckoning anchor starts at the spawn
    p.facing = 0;
    p.moving = false;
    p.inside = false;
    p.equip = "hoe";
    p.maxHealth = maxHpFor(1); p.health = p.maxHealth; // guests: level-1 pool (20); authed joins overwrite below
    p.combatLevel = 1; // guests / pre-auth default; authed joins overwrite from the account below
    p.prayers = 0; p.prayerMax = 1; p.prayerPoints = 1; // guests: a 1-point pool; authed joins overwrite from the Prayer level below
    p.connected = true;
    p.look = JSON.stringify(DEFAULT_LOOK);
    // identity comes from a SIGNED token (issued by login/register), never the raw
    // name the client claims — so accounts/economy can't be impersonated.
    const authed = verify(options.token || ""); // lowercased account key, or null
    if (authed) {
      // synchronous per-account join guard (no await before add): two joins racing through the
      // async section below can otherwise BOTH pass the eviction check and coexist briefly
      if (JOINING.has(authed)) throw new Error("WORLD_BUSY:" + WORLD_ID);
      JOINING.add(authed);
      try {
      // ONE live session per account, FAIL-CLOSED across nodes: the seat is an atomic Postgres lock. This
      // login succeeds only if no OTHER world already holds a fresh seat for the account — an account live on
      // two nodes at once is the multi-node escrow-DUPLICATION precondition, so we REFUSE the login rather than
      // steal-then-lazily-evict (the old 5s window that the dupe exploited). Same-node relogin + taking over a
      // STALE seat (crashed node, past the 45s TTL) still pass; onLeave frees the seat so world-switch is instant.
      // Thrown BEFORE any account/state mutation below, so the join is cleanly rejected.
      const lock = await store.acquireWorldSession(authed, WORLD_ID, 45000);
      if (!lock.ok) { console.log(`x ${authed} login refused — already live on World ${lock.heldBy} (single-session lock)`); throw new Error("logged_in_elsewhere:" + (lock.heldBy || "?")); }
      // identity = the wallet ADDRESS (the signed token); display = the chosen username (set below)
      // or a short address until they pick one. Client-claimed names are ignored.
      p.name = authed.startsWith("0x") ? (authed.slice(0, 6) + "…" + authed.slice(-4)) : authed.slice(0, 16);
      // EVICT any existing session for this account (a held reconnection seat OR a live dup)
      // so a quick disconnect+rejoin can't leave a ghost / show the player twice.
      const prev = ONLINE.get(authed);
      if (prev && prev.client && prev.client.sessionId !== client.sessionId) {
        const oldSid = prev.client.sessionId;
        this.state.players.delete(oldSid);                 // drop the ghost (same-map rejoin lands in this room)
        this.accts.delete(oldSid); this.acctKeys.delete(oldSid);
        if (this.lastMove) this.lastMove.delete(oldSid);
        prev.client._evicted = true;                        // its onLeave must NOT re-hold the seat
        try { prev.client.leave(4001); } catch (e) { /* may be a held/awaiting client */ } // 4001 = evicted by a newer login -> the old client stops instead of reconnecting (no ping-pong)
      }
      const acct = await loadAccount(authed); // account is keyed by the TOKEN (wallet address), not the display name
      if (acct.inv.username) p.name = String(acct.inv.username).slice(0, 16); // chosen username overrides the short-address default
      p.coins = acct.coins;
      p.weaponTier = acct.inv.weaponTier | 0;
      p.helmetTier = acct.inv.helmetTier | 0; p.bodyTier = acct.inv.bodyTier | 0; p.legsTier = acct.inv.legsTier | 0;
      p.combatLevel = Math.min(255, econ.combatLevel(acct)); // authoritative Combat level for the overhead tag
      p.prayerMax = Math.max(1, Math.min(65535, econ.skillLvl(acct, "prayer"))); // RS-style: Prayer level == max points (min 1)
      // RESTORE prayer points + active prayers from the account (persisted like health) so a MAP SWITCH
      // can't refill them for free. Only a fresh account (no saved value) starts with a full pool.
      p.prayerPoints = (typeof acct.inv.prayerPoints === "number") ? Math.max(0, Math.min(p.prayerMax, Math.floor(acct.inv.prayerPoints))) : p.prayerMax;
      p.prayers = (typeof acct.inv.prayers === "number") ? (acct.inv.prayers & 0xff) : 0;
      if (acct.inv.look) p.look = JSON.stringify(sanitizeLook(acct.inv.look)); // restore saved look
      p.maxHealth = maxHpFor(econ.skillLvl(acct, "combat")); // scaling Hitpoints: 18 + 2×combat level
      p.health = p.maxHealth; // default full…
      if (typeof acct.inv.health === "number" && acct.inv.health > 0) p.health = Math.min(p.maxHealth, acct.inv.health); // …but restore saved health (no logout-to-heal), clamped to the new max
      this.accts.set(client.sessionId, acct); // authed players get the authoritative account + persistence
      this.acctKeys.set(client.sessionId, authed); // marketplace identity (token account, not display name)
      ONLINE.set(authed, { p, acct, client }); // global registry so cross-map trades reach them
      client.send("econ", econ.snapshot(acct)); // seed the client's mirrored inventory
      client.send("youare", { addr: authed, username: acct.inv.username || null, token: sign(authed) }); // wallet identity + a FRESH token (sliding session: every authed join/map-switch renews the 12h TTL, so an active player never expires mid-session); client prompts for a username on first join (username null)
      if (this.world === WORLD) client.send("worldedit", worldEditPayload(this, ADMINS.has(authed), options.wev)); // admin flag + tile/building edits (skipped when the client's cached version matches) + depleted nodes
      console.log(`+ ${p.name} joined map ${this.mapId} (authed, ${this.state.players.size + 1} here, ${p.coins} coins)`);
      } finally { JOINING.delete(authed); }
    } else {
      p.name = ("~" + String(options.name || "guest")).replace(/[^a-zA-Z0-9_~]/g, "").slice(0, 16) || "~guest";
      p.coins = 0; // guests have no economy (can't buy/sell/persist)
      // A token WAS presented but failed verification (expired, or signed with a pre-restart secret).
      // Without this signal the client's stored session still looks valid (it can only check the
      // expiry, not the signature) and the player silently plays as a guest until the first
      // account-gated action fails ("Log in to trade"). Tell them the session is dead instead.
      if (options.token) client.send("authfail", {});
      console.log(`+ ${p.name} joined (guest, ${this.state.players.size + 1} online)`);
      if (this.world === WORLD) client.send("worldedit", worldEditPayload(this, false, options.wev)); // guests see edits + depleted nodes, can't make them
    }
    this.state.players.set(client.sessionId, p);
    p._mobGraceUntil = Date.now() + MOB_ENTRY_GRACE; // mobs ignore you for a moment so they don't pounce the instant you arrive on a map
    this.lastMove.set(client.sessionId, { x: p.x, y: p.y, t: Date.now() }); // seed anti-teleport tracker
    client.send("market", { listings: viewListings(MARKET) }); // current (global) marketplace
  }

  async onLeave(client, consented) {
    const p = this.state.players.get(client.sessionId);
    const acct = this.accts.get(client.sessionId);
    // anti-combat-log: a DROPPED connection (tab close / kill) within 10s of damage = a death (loot drops).
    // A CONSENTED leave is a clean room change (switching maps -> room.leave(true)) or the logout button —
    // NOT combat-logging — so it's exempt; health is persisted + carried to the next room either way.
    if (!consented && !client._evicted && p && acct && p.health > 0 && Date.now() - (p._combatAt || 0) < 10000) { // _evicted = a map-switch / relog of the same account (the player continues elsewhere) -> NOT combat-logging
      try { this.respawn(p, client, "combat logging"); } catch (e) { /* client is already leaving */ }
    }
    if (acct && p) { acct.inv.health = p.health; acct.inv.prayerPoints = p.prayerPoints; acct.inv.prayers = p.prayers; } // persist health + prayer (carry across a map switch; block logout-heal / map-switch refill)
    // persist immediately so a crash during the grace window can't lose progress
    if (acct) await persistAcct(acct.name, acct);
    if (p) p.connected = false;
    if (!consented && !client._evicted) { // evicted by a newer session of the same account -> don't re-hold
      try {
        await this.allowReconnection(client, RECON_GRACE); // hold their seat + state for the grace window
        if (p) p.connected = true;
        console.log(`~ ${p ? p.name : client.sessionId} reconnected`);
        return; // seat resumed — keep account + world position
      } catch (e) { /* grace expired -> fall through and clean up */ }
    }
    if (acct) await persistAcct(acct.name, acct);
    const key = this.acctKeys.get(client.sessionId);
    // INVARIANT (audited): keep these two synchronous — NO await between them. releaseAccount persists the
    // final state; an await inserted here would open a lost-credit race (e.g. an offline-sale payout landing
    // after ONLINE.delete but before the persist-on-release), letting a concurrent credit vanish.
    if (key && ONLINE.get(key) && ONLINE.get(key).client === client) { ONLINE.delete(key); store.releaseWorldSession(key, WORLD_ID).catch(() => {}); } // global registry + free the cross-world seat (a map switch skips this branch — the NEW room owns the registry entry)
    if (key) await releaseAccount(key); // refcounted shared account: persist + evict on last session
    this.accts.delete(client.sessionId);
    this.acctKeys.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (this.srcAt) this.srcAt.delete(client.sessionId);
    if (this.chatTimes) this.chatTimes.delete(client.sessionId);
    if (this.msgWin) this.msgWin.delete(client.sessionId);
    if (this.lastMove) this.lastMove.delete(client.sessionId);
    if (this.dmTimes) this.dmTimes.delete(client.sessionId);
    console.log(`- ${p ? p.name : client.sessionId} left map ${this.mapId} (${this.state.players.size} here)`);
  }

  onDispose() { ROOMS.delete(this); }
}

// ---- boot ----
export { MytharusRoom, State, Player };
// test helper: clear the shared in-memory market + online registry (DB reset separately)
export function __resetForTests() { MARKET.listings.length = 0; MARKET.nextId = 1; ONLINE.clear(); }
// test hook: exercise the offline seller-credit path (per-account async lock) directly
export function __creditForTests(key, amount) { return creditSellerG(key, amount); }
export function createServer() {
  const gameServer = new Server({ transport: new WebSocketTransport({}) });
  // one room instance per map quadrant: joinOrCreate("mytharus", {map}) matches by map id
  gameServer.define("mytharus", MytharusRoom).filterBy(["map"]);
  return gameServer;
}

// auto-start only when run directly (so tests can import without listening)
// one-time admin coin grant, applied at boot BEFORE any client can join (so it can't race the
// live account's write-behind). Set MYTHARUS_GRANT="0xaddr:amount", restart, then unset. Only the
// auth-owning world (has the DB) should run it — guard on WORLD_ID === "1".
async function runBootGrant() {
  const spec = process.env.MYTHARUS_GRANT;
  if (!spec || WORLD_ID !== "1") return;
  const [addr, amtStr] = spec.split(":");
  const amount = Math.floor(Number(amtStr) || 0);
  if (!addr || !(amount > 0)) return;
  await withAccountLock(addr.toLowerCase(), async () => {
    const a = econ.ensureEcon(await store.getAccount(addr.toLowerCase()));
    const next = Math.max(0, Math.floor(a.coins + amount));
    await store.saveAccount(addr.toLowerCase(), next, a.inv);
    console.log(`[grant] +${amount} coins to ${addr.toLowerCase()} -> ${next}`);
  });
}

const runDirectly = process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("/index.js");
if (runDirectly) {
  // bind to localhost only — reachable solely via the Apache reverse proxy, never directly
  const HOST = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT) || 2567;
  await runBootGrant(); // BEFORE listen: no client can be online to clobber it
  createServer().listen(port, HOST);
  console.log(`Mytharus multiplayer server (World ${WORLD_ID}) listening on ${HOST}:${port}`);
  const authPort = process.env.AUTH_PORT === "0" ? 0 : (Number(process.env.AUTH_PORT) || 2568); // 0 = no auth listener (worlds 2+ share world 1's)
  if (authPort) createAuthServer().listen(authPort, HOST, () => console.log(`Mytharus auth (AuthMe) listening on ${HOST}:${authPort}`));
}
