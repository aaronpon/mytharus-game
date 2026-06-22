// Backpack reorder is COSMETIC: it stores slot positions only and can NEVER change item counts/types.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";
process.env.MYTHARUS_DB = "/tmp/mytharus-reorder-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");
const PORT = 2619, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs; before(async () => { gs = createServer(); await gs.listen(PORT); }); after(async () => { await gs.gracefullyShutdown(false); });
const join = (n) => new Client(URL).joinOrCreate("mytharus", { name: n, token: sign(n), map: "1_0", x: 30, y: 10 });

test("reorder stores positions only; counts/types are never affected (no exploit)", async () => {
  store.saveAccount("Sorter", 500, { __init: true, seeds: {}, items: { wood: 10 } });
  const r = await join("Sorter");
  let snap = null; r.onMessage("econ", (s) => { snap = s; });
  await wait(400); r.send("econ_query"); await wait(250);
  const wood0 = (snap.items && snap.items.wood) || 0;
  assert.ok(wood0 >= 5, `has wood (${wood0})`);
  // valid reorder
  r.send("econ_reorder", { order: { "material:wood": 5, "tool:axe": 0 } }); await wait(250);
  assert.equal(snap.slotOrder["material:wood"], 5, "valid position stored");
  assert.equal((snap.items && snap.items.wood) || 0, wood0, "count unchanged by a valid reorder");
  // malicious: out-of-range slots + injected count/item fields -> rejected, counts untouched
  r.send("econ_reorder", { order: { "material:wood": 999, "evil": -7 }, items: { wood: 999999 }, coins: 999999 }); await wait(250);
  assert.notEqual(snap.slotOrder["material:wood"], 999, "out-of-range slot not stored");
  assert.equal((snap.items && snap.items.wood) || 0, wood0, "count STILL unchanged — reorder can't inject items");
  await r.leave();
});
