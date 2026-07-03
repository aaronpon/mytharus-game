// Anti-combat-log: a DROPPED connection within 10s of damage is treated as a death (loot drops), so you
// can't kill your connection to escape a fight or heal on reconnect. A CONSENTED leave (switching maps,
// or the logout button) is a clean room change, NOT combat-logging — exempt.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-clog-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_TEST_HOOKS = "1"; // enable the mobhit self-damage test hook (prod-disabled)
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");

const PORT = 2607, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });
const join = (name) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), map: "1_0", x: 40, y: 10 }); // x∈[36,72), y∈[0,36) = Wilderness PvP zone (death drops loot only in a dangerous realm)

test("DROPPED connection within 10s of damage drops your loot — no combat-log escape", async () => {
  store.saveAccount("Logger", 500, { __init: true, seeds: {}, items: { wood: 12 } });
  const r = await join("Logger");
  let inv = {}; r.onMessage("econ", (s) => { inv = s.items || {}; });
  await wait(400); r.send("econ_query"); await wait(200);
  assert.ok((inv.wood || 0) >= 6, `has wood before (got ${inv.wood})`);
  r.send("mobhit", { dmg: 20 }); await wait(250);  // take damage -> "in combat"
  await r.leave(false); await wait(700);           // NON-consented (dropped connection)
  const r2 = await join("Logger");
  let inv2 = {}; r2.onMessage("econ", (s) => { inv2 = s.items || {}; });
  await wait(500); r2.send("econ_query"); await wait(250);
  assert.equal(inv2.wood || 0, 0, "loot dropped by the combat-log");
  await r2.leave();
});

test("SWITCHING MAPS mid-combat (consented room leave) does NOT drop loot", async () => {
  store.saveAccount("Switcher", 500, { __init: true, seeds: {}, items: { wood: 9 } });
  const r = await join("Switcher");
  let inv = {}; r.onMessage("econ", (s) => { inv = s.items || {}; });
  await wait(400); r.send("econ_query"); await wait(200);
  r.send("mobhit", { dmg: 20 }); await wait(250);  // in combat
  await r.leave(true); await wait(700);            // CONSENTED leave = a map switch / clean exit
  const r2 = await join("Switcher");               // rejoin (the new map)
  let inv2 = {}; r2.onMessage("econ", (s) => { inv2 = s.items || {}; });
  await wait(500); r2.send("econ_query"); await wait(250);
  assert.equal(inv2.wood || 0, 9, "loot kept across a map switch even while in combat");
  await r2.leave();
});

// The REAL map-switch path: the client joins the NEW map room first, which EVICTS the old seat
// (onLeave fires consented=false + client._evicted=true). That eviction must NOT be combat-logged,
// or you'd die just for crossing a map edge mid-fight. (Regression test for the _evicted exemption.)
test("a map-switch/relog that EVICTS the in-combat seat does NOT drop loot", async () => {
  store.saveAccount("Crosser", 500, { __init: true, seeds: {}, items: { wood: 7 } });
  const r1 = await join("Crosser");                  // seat A on map 1_0
  await wait(400);
  r1.send("mobhit", { dmg: 20 }); await wait(250);   // in combat on seat A
  // a SECOND connection of the SAME account on another map = how a map-switch works -> evicts seat A
  const r2 = await new Client(URL).joinOrCreate("mytharus", { name: "Crosser", token: sign("Crosser"), map: "1_1", x: 40, y: 36 });
  await wait(900);                                    // seat A evicted (4001) mid-combat — must be exempt, not combat-logged
  let inv2 = {}; r2.onMessage("econ", (s) => { inv2 = s.items || {}; });
  r2.send("econ_query"); await wait(300);
  assert.equal(inv2.wood || 0, 7, "loot kept when a map-switch/relog evicts the in-combat seat");
  await r2.leave();
});

test("a clean logout with NO recent combat keeps your loot", async () => {
  store.saveAccount("Calm", 500, { __init: true, seeds: {}, items: { wood: 8 } });
  const r = await join("Calm");
  await wait(400);
  await r.leave(); await wait(600);
  const r2 = await join("Calm");
  let inv2 = {}; r2.onMessage("econ", (s) => { inv2 = s.items || {}; });
  await wait(500); r2.send("econ_query"); await wait(250);
  assert.equal(inv2.wood || 0, 8, "loot kept on a safe logout");
  await r2.leave();
});
