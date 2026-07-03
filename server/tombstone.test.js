// Tombstone / death-drop test — dying in a PvP realm drops half your stacks into a
// tombstone at the death spot; looting it returns the items (server-authoritative).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-tomb-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_TEST_HOOKS = "1"; // enable the mobhit self-damage test hook (prod-disabled)
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");

const PORT = 2605, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("dying in the wilderness drops a tombstone; looting it returns the items", async () => {
  store.saveAccount("Ghost", 500, { __init: true, seeds: {}, items: { wood: 10 } }); // pre-seed (gathering is world-verified)
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Ghost", token: sign("Ghost"), map: "1_0", x: 40, y: 10 });
  let inv = {}; r.onMessage("econ", (s) => { inv = s.items || {}; });
  await wait(400);
  r.send("econ_query"); await wait(200);
  const woodBefore = inv.wood || 0;
  assert.ok(woodBefore >= 6, `has wood to drop (got ${woodBefore})`);

  // stand in the Wilderness PvP zone (x∈[36,72), y∈[0,36)) and take lethal damage — death drops loot
  // ONLY in a dangerous realm now, so the death spot must be genuinely inside the zone.
  r.send("move", { x: 40, y: 10 }); await wait(150);
  for (let i = 0; i < 3; i++) { r.send("mobhit", { dmg: 40 }); await wait(120); }
  await wait(300);
  assert.equal(r.state.tombstones.size, 1, "a tombstone was created on death");
  let tombId; r.state.tombstones.forEach((t, id) => { tombId = id; });
  r.send("econ_query"); await wait(200);
  assert.ok((inv.wood || 0) < woodBefore, "lost wood into the tombstone");

  // walk back to the tombstone and loot it (server speed-clamps movement, so step there)
  const t = r.state.tombstones.get(tombId);
  for (let i = 0; i < 40; i++) {
    let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; });
    if (p && Math.hypot(p.x - t.x, p.y - t.y) <= 1.5) break;
    r.send("move", { x: t.x, y: t.y }); await wait(200);
  }
  r.send("loottomb", { id: tombId }); await wait(300);
  assert.equal(r.state.tombstones.size, 0, "tombstone removed after looting");
  r.send("econ_query"); await wait(200);
  assert.equal(inv.wood || 0, woodBefore, "looting returned the dropped wood");
  await r.leave();
});

test("a death with an empty backpack drops NO tombstone", async () => {
  store.saveAccount("Safe", 0, { __init: true, seeds: {}, items: {} }); // __init set -> no starter grant; 0 coins too, so there is genuinely nothing to drop (carried coins now drop on death)
  // in a DANGEROUS realm (Wilderness PvP zone) but with nothing to drop -> still no tombstone
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Safe", token: sign("Safe"), map: "1_0", x: 40, y: 20 });
  await wait(300);
  r.send("move", { x: 40, y: 20 }); await wait(120);
  for (let i = 0; i < 3; i++) { r.send("mobhit", { dmg: 40 }); await wait(120); }
  await wait(250);
  assert.equal(r.state.tombstones.size, 0, "nothing to drop -> no tombstone");
  await r.leave();
});

test("dying in a SAFE realm drops NO tombstone even with items (no cross-account transfer / grief)", async () => {
  store.saveAccount("Townie", 500, { __init: true, seeds: {}, items: { wood: 12 } }); // carries loot
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Townie", token: sign("Townie"), map: "1_1", x: 54, y: 50 }); // town centre — not deep/volcano/PvP
  await wait(300);
  r.send("move", { x: 54, y: 50 }); await wait(120);
  for (let i = 0; i < 3; i++) { r.send("mobhit", { dmg: 40 }); await wait(120); } // die in a safe realm
  await wait(250);
  assert.equal(r.state.tombstones.size, 0, "a safe-realm death must NOT drop a lootable tombstone");
  await r.leave();
});

test("anyone (not just the owner) can loot a tombstone immediately", async () => {
  store.saveAccount("Victim", 0, { __init: true, seeds: {}, items: { wood: 12 } });
  store.saveAccount("Robber", 0, { __init: true, seeds: {}, items: {} });
  const victim = await new Client(URL).joinOrCreate("mytharus", { name: "Victim", token: sign("Victim"), map: "1_0", x: 40, y: 12 });
  await wait(400);
  // die in the wilderness PvP zone -> drop a tombstone at the death spot
  victim.send("move", { x: 40, y: 12 }); await wait(150);
  for (let i = 0; i < 3; i++) { victim.send("mobhit", { dmg: 40 }); await wait(120); }
  await wait(300);
  assert.equal(victim.state.tombstones.size, 1, "victim dropped a tombstone");
  let tombId; victim.state.tombstones.forEach((t, id) => { tombId = id; });
  const tomb = victim.state.tombstones.get(tombId);

  // a DIFFERENT account walks up and loots it IMMEDIATELY (well inside the old 60s owner-only window)
  const robber = await new Client(URL).joinOrCreate("mytharus", { name: "Robber", token: sign("Robber"), map: "1_0", x: tomb.x, y: tomb.y });
  let rinv = {}; robber.onMessage("econ", (s) => { rinv = s.items || {}; });
  await wait(400);
  for (let i = 0; i < 20; i++) {
    let p; robber.state.players.forEach((pl, id) => { if (id === robber.sessionId) p = pl; });
    if (p && Math.hypot(p.x - tomb.x, p.y - tomb.y) <= 1.5) break;
    robber.send("move", { x: tomb.x, y: tomb.y }); await wait(150);
  }
  robber.send("loottomb", { id: tombId }); await wait(400);
  assert.equal(victim.state.tombstones.size, 0, "non-owner looted the tombstone immediately (no owner grace)");
  robber.send("econ_query"); await wait(200);
  assert.ok((rinv.wood || 0) >= 1, `robber received the looted wood (got ${rinv.wood || 0})`);
  await victim.leave(); await robber.leave();
});
