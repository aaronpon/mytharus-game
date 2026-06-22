// Anti-combat-log: disconnecting within 10s of taking/dealing damage is treated as a death (your loot
// drops), so you can't log out to escape a fight or to heal on reconnect.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-clog-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");

const PORT = 2607, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });
const join = (name) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), map: "1_0", x: 30, y: 10 });

test("combat-logging (leaving within 10s of damage) drops your loot — no escaping a fight", async () => {
  store.saveAccount("Logger", 500, { __init: true, seeds: {}, items: { wood: 12 } });
  const r = await join("Logger");
  let inv = {}; r.onMessage("econ", (s) => { inv = s.items || {}; });
  await wait(400); r.send("econ_query"); await wait(200);
  assert.ok((inv.wood || 0) >= 6, `has wood before (got ${inv.wood})`);
  r.send("mobhit", { dmg: 20 }); await wait(250); // take damage -> now "in combat"
  await r.leave(); await wait(600);              // combat-log out
  const r2 = await join("Logger");               // reconnect (same account)
  let inv2 = {}; r2.onMessage("econ", (s) => { inv2 = s.items || {}; });
  await wait(500); r2.send("econ_query"); await wait(250);
  assert.equal(inv2.wood || 0, 0, "loot was dropped by the combat-log (can't carry it away by disconnecting)");
  await r2.leave();
});

test("a clean logout with NO recent combat keeps your loot", async () => {
  store.saveAccount("Calm", 500, { __init: true, seeds: {}, items: { wood: 8 } });
  const r = await join("Calm");
  await wait(400);
  await r.leave(); await wait(600);              // no damage -> clean logout
  const r2 = await join("Calm");
  let inv2 = {}; r2.onMessage("econ", (s) => { inv2 = s.items || {}; });
  await wait(500); r2.send("econ_query"); await wait(250);
  assert.equal(inv2.wood || 0, 8, "loot kept on a safe (non-combat) logout");
  await r2.leave();
});
