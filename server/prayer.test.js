// Prayer — two layers under test:
//   1) the Prayer SKILL economy (bones drop, bury for XP) — pure economy.js checks;
//   2) the Prayer SYSTEM (points/toggles/drain/effects/altar) — a real Colyseus room, since
//      points live on the Player schema and every check is server-authoritative.
process.env.MYTHARUS_DB = "/tmp/mytharus-prayer-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_TEST_HOOKS = "1";  // testspawnmob pins mobs beside the player for the protect test
process.env.MYTHARUS_ELITE_RATE = "0";  // no elite spawns (x1.5 dmg) — keeps the reduction bound exact
process.env.MYTHARUS_MOB_GRACE = "100"; // mobs may aggro almost immediately after a join
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";
import * as econ from "./economy.js";
import { World } from "../js/world.js";
import { MOB_TYPES } from "../js/mobtypes.js";
const { createServer, __resetForTests } = await import("./index.js"); // AFTER the env is set (test DB)
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset(); __resetForTests?.(); // clean DB each run — stale prayer XP would skew the level asserts

const acct = () => econ.ensureEcon({ name: "p", coins: 0, inv: { __init: true } });

// ---- part 1: the Prayer skill economy (bones + bury), pure economy.js ----

test("ensureEcon inits the bones item + the prayer skill", () => {
  const a = acct();
  assert.equal(a.inv.items.bones, 0);
  assert.ok(a.inv.skills.prayer && a.inv.skills.prayer.xp === 0);
});

test("bury consumes one bone and grants 15 Prayer XP", () => {
  const a = acct(); a.inv.items.bones = 3;
  const r = econ.bury(a);
  assert.equal(a.inv.items.bones, 2, "one bone consumed");
  assert.equal(a.inv.skills.prayer.xp, 15, "15 prayer xp");
  assert.equal(r.id, "prayer");
});

test("bury with no bones is a no-op (null), no XP", () => {
  const a = acct();
  assert.equal(econ.bury(a), null);
  assert.equal(a.inv.skills.prayer.xp, 0);
});

test("burying many bones levels Prayer up and reports the level-up", () => {
  const a = acct(); a.inv.items.bones = 100;
  let leveled = false;
  for (let i = 0; i < 100; i++) { const r = econ.bury(a); if (r && r.after > r.before) leveled = true; }
  assert.ok(econ.skillLevel(a.inv.skills.prayer.xp) > 1, "prayer leveled past 1");
  assert.ok(leveled, "a level-up was reported by bury");
});

test("a mob kill grants a Bone via econ.give (mirrors the index.js kill path)", () => {
  const a = acct();
  econ.give(a, "bones", 1);
  assert.equal(a.inv.items.bones, 1);
});

test("bones are a sellable material + ride the snapshot's skills", () => {
  const a = acct(); a.inv.items.bones = 5;
  assert.ok(econ.sellAll(a) > 0, "sellAll paid for bones");
  assert.equal(a.inv.items.bones, 0, "bones sold by sellAll");
  assert.ok(econ.snapshot(acct()).skills.prayer, "prayer skill is in the snapshot");
});

// ---- part 2: the Prayer SYSTEM (points / toggles / drain / effects / altar) — real room ----

const PORT = 2631, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const me = (r) => { let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; }); return p; };
// provision an account whose Prayer skill sits exactly at `level`
const prayAcct = (name, level) => store.saveAccount(name, 500, { __init: true, skills: { prayer: { xp: econ.xpForLevel(level) } } });
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("prayer points init to the Prayer level on join (min 1); guests get a locked 1-point pool", async () => {
  prayAcct("bishop", 43);
  const r = await new Client(URL).joinOrCreate("mytharus", { token: sign("bishop"), map: "1_1" });
  await wait(300);
  const p = me(r);
  assert.equal(p.prayerMax, 43, "max points = the Prayer skill level");
  assert.equal(p.prayerPoints, 43, "points start full on join");
  assert.equal(p.prayers, 0, "no prayer active on join");
  const g = await new Client(URL).joinOrCreate("mytharus", { name: "wanderer", map: "1_1" });
  await wait(300);
  const gp = me(g);
  assert.equal(gp.prayerMax, 1, "guest pool is the min (1)");
  assert.equal(gp.prayerPoints, 1);
  g.send("pray_toggle", { id: "thickskin" }); await wait(300);
  assert.equal(me(g).prayers, 0, "guests (no account -> no prayer skill) can't activate prayers");
  await r.leave(); await g.leave();
});

test("pray_toggle activates only at/above the prayer's level, and active prayers drain points", async () => {
  prayAcct("novice", 4);
  const r = await new Client(URL).joinOrCreate("mytharus", { token: sign("novice"), map: "1_1" });
  await wait(300);
  r.send("pray_toggle", { id: "protmelee" }); await wait(300);
  assert.equal(me(r).prayers, 0, "a level-4 account can't activate the level-43 Protect from Melee");
  r.send("pray_toggle", { id: "bogus" }); await wait(300);
  assert.equal(me(r).prayers, 0, "an unknown prayer id is ignored");
  r.send("pray_toggle", { id: "thickskin" }); await wait(300);
  assert.equal(me(r).prayers, 1, "Thick Skin (L1) activates -> bit 0");
  r.send("pray_toggle", { id: "burst" }); await wait(300);
  assert.equal(me(r).prayers, 3, "Burst of Strength (L4) stacks -> bits 0+1");
  await wait(2000); // both active: 0.3 + 0.5 = 0.8 points/s
  const p = me(r);
  assert.ok(p.prayerPoints < 4, `active prayers drained the pool (${p.prayerPoints} < 4)`);
  assert.ok(p.prayerPoints >= 1, "but not to zero yet");
  r.send("pray_toggle", { id: "burst" }); await wait(300);
  assert.equal(me(r).prayers, 1, "toggling an active prayer deactivates just that one");
  await r.leave();
});

test("Protect from Melee reduces incoming mob damage by 40% (server-rolled bites stay under the cap)", async () => {
  prayAcct("paladin", 43);
  // a pre-verified clear 3x3 pocket in the Wilderness arm, well away from the town spawn
  const r = await new Client(URL).joinOrCreate("mytharus", { token: sign("paladin"), map: "1_0", x: 53, y: 16 });
  await wait(300);
  r.send("pray_toggle", { id: "protmelee" }); await wait(300);
  assert.equal(me(r).prayers, 64, "Protect from Melee active -> bit 6");
  const hits = [];
  r.onMessage("mobattack", (m) => { if (m.victim === r.sessionId && m.dmg > 0) hits.push({ id: m.id, dmg: m.dmg }); });
  // pin a couple of scorpions (dmg 13, cd 1.1s) right beside the praying player
  const p0 = me(r), px = Math.round(p0.x), py = Math.round(p0.y);
  const scorpions = () => { let n = 0; r.state.mobs.forEach((m) => { if (m.type === "scorpion") n++; }); return n; };
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
    r.send("testspawnmob", { type: "scorpion", x: px + dx, y: py + dy });
    await wait(150);
    if (scorpions() >= 2) break;
  }
  assert.ok(scorpions() >= 1, "spawned a scorpion beside the player");
  for (let i = 0; i < 40 && hits.length < 6; i++) await wait(300); // collect a handful of bites
  assert.ok(hits.length >= 4, `the mobs bit the praying player (got ${hits.length} hits)`);
  let checked = 0;
  for (const h of hits) {
    const mob = r.state.mobs.get(h.id); const def = mob && MOB_TYPES[mob.type];
    if (!def) continue; // mob gone from state -> can't attribute a max hit; skip
    checked++;
    const cap = Math.round(def.dmg * (1 - 0.4)); // no armour on a fresh account -> only the prayer reduces
    assert.ok(h.dmg <= cap, `a ${mob.type} bite is capped at ${cap} under Protect from Melee (got ${h.dmg})`);
  }
  assert.ok(checked >= 4, `attributed enough bites to assert on (${checked})`);
  assert.ok(me(r).prayerPoints < 43, "Protect from Melee (1.0/s) drained points meanwhile");
  await r.leave();
});

test("running out of points clears every active prayer and notifies the client", async () => {
  store.saveAccount("pauper", 500, { __init: true }); // Prayer level 1 -> a 1-point pool
  const r = await new Client(URL).joinOrCreate("mytharus", { token: sign("pauper"), map: "1_1" });
  await wait(300);
  let out = false;
  r.onMessage("prayer", (m) => { if (m.kind === "out") out = true; });
  r.send("pray_toggle", { id: "thickskin" }); await wait(300);
  assert.equal(me(r).prayers, 1, "Thick Skin active on the 1-point pool");
  await wait(4200); // 1 point at 0.3/s -> dry in ~3.3s
  const p = me(r);
  assert.equal(p.prayerPoints, 0, "the pool drained to zero");
  assert.equal(p.prayers, 0, "hitting zero auto-deactivated every prayer");
  assert.ok(out, "the client was told it ran out (flash message)");
  r.send("pray_toggle", { id: "thickskin" }); await wait(300);
  assert.equal(me(r).prayers, 0, "can't re-activate a prayer with zero points");
  await r.leave();
});

test("pray_altar recharges to max beside the church altar, and is a no-op away from it", async () => {
  const altar = new World(108, 108, 1337).altar; // same deterministic gen as the server's WORLD
  assert.ok(altar && altar.x > 0, "the world exposes the church altar tile");
  prayAcct("cleric", 10);
  const r = await new Client(URL).joinOrCreate("mytharus", { token: sign("cleric"), map: "1_1", x: altar.x, y: altar.y + 1 });
  await wait(300);
  let recharged = false;
  r.onMessage("prayer", (m) => { if (m.kind === "recharge") recharged = true; });
  r.send("pray_toggle", { id: "thickskin" }); await wait(1700); r.send("pray_toggle", { id: "thickskin" }); await wait(300);
  assert.ok(me(r).prayerPoints < 10, "drained a little first");
  r.send("pray_altar", {}); await wait(300);
  assert.equal(me(r).prayerPoints, 10, "praying at the altar restored the pool to max");
  assert.ok(recharged, "the client was told its points were restored");
  // away: the town spawn porch is ~12 tiles from the altar -> the server refuses the recharge
  prayAcct("hermit", 10);
  const h = await new Client(URL).joinOrCreate("mytharus", { token: sign("hermit"), map: "1_1", x: 54, y: 50 });
  await wait(300);
  h.send("pray_toggle", { id: "thickskin" }); await wait(1700); h.send("pray_toggle", { id: "thickskin" }); await wait(300);
  const before = me(h).prayerPoints;
  assert.ok(before < 10, "drained a little first");
  h.send("pray_altar", {}); await wait(300);
  assert.equal(me(h).prayerPoints, before, "pray_altar away from the altar changes nothing");
  await r.leave(); await h.leave();
});
