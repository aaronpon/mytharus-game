// The mine is its own Colyseus room with its own world (makeCaveWorld). Ore there is
// server-verified by TYPE: standing next to a coal vein and mining it yields coal, exactly
// like surface rock — no client-only interior, so it can't be faked.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-cave-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset(); __resetForTests();

const PORT = 2608, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("the mine is its own room and ore is mined server-side by type", async () => {
  store.saveAccount("Miner", 500, { __init: true, seeds: {}, items: {} });
  // join the cave standing next to a coal vein at (11,1) — deterministic makeCaveWorld layout
  const c = await new Client(URL).joinOrCreate("mytharus", { name: "Miner", token: sign("Miner"), map: "cave", x: 11, y: 2 });
  let snap = null; c.onMessage("econ", (s) => { snap = s; });
  await wait(300);
  assert.equal(c.state.players.size, 1, "the mine is an isolated room");
  c.send("econ_gather", { kind: "stone", x: 11, y: 1 }); // mine the coal vein
  await wait(300);
  assert.ok(snap, "got an econ snapshot after mining");
  assert.ok(snap.items.coal === 1 || snap.items.coal === 2, "the coal vein yields 1-2 coal (typed ore)");
  assert.equal(snap.items.iron || 0, 0, "no iron from a coal vein");
  const coal1 = snap.items.coal;
  // mining the same vein again immediately is blocked by depletion (no infinite faucet)
  c.send("econ_gather", { kind: "stone", x: 11, y: 1 });
  await wait(300);
  assert.equal(snap.items.coal, coal1, "depleted vein mints nothing more");
  await c.leave();
});
