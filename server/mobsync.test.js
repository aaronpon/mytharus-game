// Server-authoritative mob integration test — boots a room WITH mobs enabled (this
// file's process does NOT set MYTHARUS_NO_MOBS) and drives a client through it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-mob-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_TEST_HOOKS = "1"; // enables mobsethp/testspawnmob so ranged + boss behaviour is deterministic
process.env.MYTHARUS_VIEW_RADIUS = "999"; // disable interest-management culling: these tests audit WHOLE-map spawn tables via client state
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");

const PORT = 2601, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gameServer;
before(async () => { gameServer = createServer(); await gameServer.listen(PORT); });
after(async () => { await gameServer.gracefullyShutdown(false); });

test("mobs are server-spawned and synced to clients", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Hunter", token: sign("Hunter"), map: "1_0" });
  await wait(500);
  assert.ok(r.state.mobs.size > 0, "client sees the shared server mobs");
  await r.leave();
});

test("attacking a mob: in-range damages (server-decided), out-of-range is ignored", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Hunter2", token: sign("Hunter2"), map: "1_0" });
  await wait(500);
  // pick a hostile mob (passive ones flee, complicating range)
  let id, mob;
  r.state.mobs.forEach((m, k) => { if (!id && ["wolf", "boar", "bear", "slime", "snake"].includes(m.type)) { id = k; mob = m; } });
  assert.ok(mob, "found a hostile mob to test");

  // far away -> attack should be refused (no damage)
  r.send("move", { x: 2, y: 2 });
  await wait(200);
  const hpFar = mob.hp;
  r.send("attackmob", { id });
  await wait(200);
  assert.equal(mob.hp, hpFar, "no damage from out of range");

  // walk onto the mob (server speed-clamps movement now), then attack -> it must take damage
  for (let i = 0; i < 40; i++) {
    let p; r.state.players.forEach((pl, k) => { if (k === r.sessionId) p = pl; });
    if (p && Math.hypot(p.x - mob.ax, p.y - mob.ay) <= 1.5) break;
    r.send("move", { x: Math.round(mob.ax), y: Math.round(mob.ay) });
    await wait(200);
  }
  const hpNear = mob.hp;
  for (let i = 0; i < 8; i++) { r.send("attackmob", { id }); await wait(110); } // several hits (damage is now a 0..max roll, so one could miss)
  await wait(150);
  assert.ok(mob.hp < hpNear || !r.state.mobs.has(id), "mob took damage (or died) when adjacent");
  await r.leave();
});

test("a hostile mob bites a player in range (server applies the damage)", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Victim", token: sign("Victim"), map: "1_0" });
  await wait(400);
  let mob;
  r.state.mobs.forEach((m) => { if (!mob && ["wolf", "boar", "bear", "slime", "snake"].includes(m.type)) mob = m; });
  assert.ok(mob, "found a hostile mob");
  const me = () => { let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; }); return p; };
  // walk onto the mob (server speed-clamps movement now), then wait for it to attack
  for (let i = 0; i < 40; i++) {
    let p; r.state.players.forEach((pl, k) => { if (k === r.sessionId) p = pl; });
    if (p && Math.hypot(p.x - mob.ax, p.y - mob.ay) <= 1.5) break;
    r.send("move", { x: Math.round(mob.ax), y: Math.round(mob.ay) });
    await wait(200);
  }
  for (let i = 0; i < 30 && me().health >= 100; i++) await wait(200); // wait for a bite to land (damage is a 0..max roll, so some miss)
  assert.ok(me().health < 100, "the mob damaged the player server-side");
  await r.leave();
});

test("damage is a server-side random roll (0..maxHit), reported via hitsplat", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Roller", token: sign("Roller"), map: "1_0" });
  await wait(400);
  let mob, id;
  r.state.mobs.forEach((m, k) => { if (!mob) { mob = m; id = k; } });
  assert.ok(mob, "found a mob");
  for (let i = 0; i < 40; i++) { let p; r.state.players.forEach((pl, k) => { if (k === r.sessionId) p = pl; }); if (p && Math.hypot(p.x - mob.ax, p.y - mob.ay) <= 1.5) break; r.send("move", { x: Math.round(mob.ax), y: Math.round(mob.ay) }); await wait(200); }
  const dmgs = []; r.onMessage("hitsplat", (m) => dmgs.push(m.dmg));
  for (let i = 0; i < 24 && r.state.mobs.has(id); i++) { r.send("attackmob", { id }); await wait(110); } // bare-hand maxHit = 4 (fists are weak)
  await wait(150);
  assert.ok(dmgs.length >= 3, `server reported hit-splat damage (${dmgs.length} rolls)`);
  assert.ok(dmgs.every((d) => d >= 0 && d <= 4), "every bare-fist roll is within 0..4");
  assert.ok(Math.max(...dmgs) > Math.min(...dmgs), "damage varies between hits (random roll, not fixed)");
  await r.leave();
});

test("the Volcano is its own world north of the Wilderness, with tough mobs", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Diver", token: sign("Diver"), map: "volcano" });
  await wait(500);
  assert.ok(r.state.mobs.size > 0, "the volcano spawned mobs");
  let tough = false; r.state.mobs.forEach((m) => { if (["demon", "giant", "golem", "dragon"].includes(m.type)) tough = true; });
  assert.ok(tough, "the volcano has demons/giants/golems/a dragon");
  let imps = 0, boss = 0; r.state.mobs.forEach((m) => { if (m.type === "imp") imps++; if (m.type === "obsidian") boss++; });
  assert.ok(imps >= 2, `the volcano spawned its imps (got ${imps})`);
  assert.equal(boss, 1, "the volcano spawned the Obsidian Golem boss");
  await r.leave();
});

// ---- expansion: cave table, desert cobra, ranged attacks, boss respawn ----

test("the cave spawns its own table (bats in the dark)", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Spelunker", token: sign("Spelunker"), map: "cave" });
  await wait(500);
  let bats = 0; r.state.mobs.forEach((m) => { if (m.type === "bat") bats++; });
  assert.ok(bats >= 1, `the cave has bats (got ${bats})`);
  await r.leave();
});

test("desert1 spawns a spitting cobra", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "DuneWalk", token: sign("DuneWalk"), map: "desert1" });
  await wait(500);
  let cobra = false; r.state.mobs.forEach((m) => { if (m.type === "cobra") cobra = true; });
  assert.ok(cobra, "desert1 has a cobra");
  await r.leave();
});

test("snow1/grass1 spawn from their BIOME_SPAWN tier tables (yeti in the frost, treant in the woods)", async () => {
  const { BIOME_SPAWN } = await import("../js/mobtypes.js");
  for (const [map, marker] of [["snow1", "yeti"], ["grass1", "treant"]]) {
    const table = BIOME_SPAWN[map];
    assert.ok(table && table[marker], `BIOME_SPAWN.${map} defines its ${marker}`);
    const r = await new Client(URL).joinOrCreate("mytharus", { name: "Deep" + map, token: sign("Deep" + map), map });
    await wait(500);
    let found = false;
    r.state.mobs.forEach((m) => {
      assert.ok(table[m.type], `${map} mob "${m.type}" comes from BIOME_SPAWN.${map}`);
      if (m.type === marker) found = true;
    });
    assert.ok(found, `${map} spawned its ${marker}`);
    await r.leave();
    await wait(150);
  }
});

test("snow2/grass3 route to valid deep rooms (join succeeds); snow4/grass9 are rejected", async () => {
  for (const map of ["snow2", "grass3"]) {
    const r = await new Client(URL).joinOrCreate("mytharus", { name: "Route" + map, token: sign("Route" + map), map });
    await wait(300);
    assert.ok(r.state.mobs.size > 0, `${map} is a live deep room (mobs: ${r.state.mobs.size})`);
    await r.leave();
    await wait(150);
  }
  for (const bad of ["snow4", "grass9"]) {
    let rejected = false;
    try { const c = await new Client(URL).joinOrCreate("mytharus", { name: "RouteBad", token: sign("RouteBad"), map: bad }); await c.leave(); }
    catch { rejected = true; }
    assert.ok(rejected, `${bad} was rejected`);
  }
});

test("a ranged mob (cobra) damages a player from >2 tiles, within its range", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Spat", token: sign("Spat"), map: "1_0" });
  await wait(400);
  const me = () => { let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; }); return p; };
  const p = me(); assert.ok(p, "player joined");
  const px = Math.round(p.x), py = Math.round(p.y);
  // ring of cobras 3 tiles out (>2, inside their range of 4) — at least one lands on a free tile with LOS.
  // At nd=3 a cobra is already inside range*0.8=3.2, so it holds position and spits instead of closing to melee.
  for (const [dx, dy] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) r.send("testspawnmob", { type: "cobra", x: px + dx, y: py + dy });
  const hits = [];
  r.onMessage("mobattack", (a) => {
    if (a.victim !== r.sessionId || !a.ranged || !(a.dmg > 0)) return;
    const mob = r.state.mobs.get(String(a.id)), pl = me();
    if (mob && pl) hits.push({ dmg: a.dmg, dist: Math.hypot(mob.ax - pl.x, mob.ay - pl.y), type: mob.type }); // ax/ay = synced dead-reckoning anchor (a spitting cobra holds position)
  });
  // stand still past the ~2.5s arrival grace, then wait for a spit to land (dmg is a 0..11 roll)
  for (let i = 0; i < 100 && !hits.length; i++) { r.send("move", { x: px, y: py }); await wait(200); }
  assert.ok(hits.length > 0, "a ranged mobattack (ranged:true, dmg>0) reached the player");
  assert.equal(hits[0].type, "cobra");
  assert.ok(hits[0].dist > 2, `the hit came from beyond melee reach (dist=${hits[0].dist.toFixed(2)})`);
  await wait(300); // let the health state patch land (the message beats the 50ms patch)
  assert.ok(me().health < 100, "the ranged hit actually damaged the player");
  await r.leave();
});

test("a boss does NOT respawn within 10s of a kill (respawnMs, not the 8s default)", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Slayer", token: sign("Slayer"), map: "1_0" });
  await wait(400);
  const me = () => { let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; }); return p; };
  const countPh = () => { let n = 0; r.state.mobs.forEach((m) => { if (m.type === "pharaoh") n++; }); return n; };
  const p = me(); const px = Math.round(p.x), py = Math.round(p.y);
  // spawn ONE pharaoh on an adjacent free tile (try offsets until one sticks)
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
    r.send("testspawnmob", { type: "pharaoh", x: px + dx, y: py + dy });
    await wait(250);
    if (countPh() > 0) break;
  }
  let id = null; r.state.mobs.forEach((m, k) => { if (m.type === "pharaoh" && id === null) id = k; });
  assert.ok(id, "spawned a pharaoh next to the player");
  r.send("mobsethp", { id, hp: 1 }); // test hook: skip the 380hp grind
  await wait(150);
  for (let i = 0; i < 30 && r.state.mobs.has(id); i++) { r.send("attackmob", { id }); await wait(500); } // fists roll 0..max, so a few swings
  assert.ok(!r.state.mobs.has(id), "the pharaoh died");
  const tKill = Date.now(); // (≤500ms after the actual kill)
  assert.equal(countPh(), 0, "no pharaoh immediately after the kill");
  await wait(10000 - (Date.now() - tKill)); // a normal mob respawns at 8s; the boss clock is 90s
  assert.equal(countPh(), 0, "the boss did not respawn within 10s of the kill");
  await r.leave();
});
