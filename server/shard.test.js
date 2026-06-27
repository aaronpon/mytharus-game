// Sharding test — players on different quadrant maps are isolated (separate rooms),
// but the economy is global: a buyer on one map can buy a listing from a seller on
// another map, and the seller (on their own map) still gets paid.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-shard-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset(); __resetForTests();

const PORT = 2603, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });
const join = async (name, map) => { const r = await new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), map, x: 5, y: 5 }); try { r.send("set_username", { name }); } catch {} return r; };

test("different maps are isolated rooms; the marketplace is global across them", async () => {
  store.saveAccount("Trader", 500, { __init: true, seeds: {}, items: { wood: 6 } }); // pre-seed (gathering is world-verified)
  const a = await join("Trader", "1_0");
  const b = await join("Buyer", "0_1");
  await wait(400);
  assert.equal(a.state.players.size, 1, "Trader's map only contains Trader");
  assert.equal(b.state.players.size, 1, "Buyer's map only contains Buyer (isolated)");

  const coins = (room) => { let c; room.state.players.forEach((p, id) => { if (id === room.sessionId) c = p.coins; }); return c; };
  let bList = []; b.onMessage("market", (m) => { bList = m.listings; });

  a.send("market_list", { item: "wood", qty: 4, price: 25 }); // Trader lists the wood it owns
  await wait(460); // market broadcast is debounced (~250ms)
  const lst = bList.find((l) => l.item === "wood" && l.name === "Trader");
  assert.ok(lst, "buyer on a DIFFERENT map sees the global listing");

  const aBefore = coins(a), bBefore = coins(b);
  b.send("market_buy", { id: lst.id, qty: 2 }); // 2 * 25 = 50
  await wait(400);
  assert.equal(coins(b), bBefore - 50, "buyer charged");
  assert.equal(coins(a), aBefore + 50, "seller on another map still got paid (cross-map credit)");
  await a.leave(); await b.leave();
});
