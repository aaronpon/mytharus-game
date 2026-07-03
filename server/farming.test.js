// Farming is server-owned (Stage 3 world-ownership): harvest only pays out for a REAL,
// RIPE crop the player actually planted — so it can't be spammed to mint produce.
// MYTHARUS_FAST_GROW shrinks the ripen time so the grow can be tested in milliseconds.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-farming-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_FAST_GROW = "1"; // 500ms per stage-day -> turnip (4 stages) ripens in ~1500ms (wide margin for parallel-suite latency)
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");
store._reset(); // start from a clean DB so a crop planted in a prior run can't be harvested "early"

const PORT = 2615, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (name, opts = {}) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), ...opts });
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("EXPLOIT farming: harvest mints nothing without a planted crop", async () => {
  const r = await join("NoFarm", { x: 40, y: 38 });
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  r.send("econ_harvest", { crop: "turnip", x: 40, y: 38 }); await wait(300); // never planted here
  assert.equal((econ.produce && econ.produce.turnip) || 0, 0, "no produce conjured without a crop");
  await r.leave();
});

test("EXPLOIT farming: a freshly-planted crop can't be harvested before it ripens", async () => {
  const r = await join("Hasty", { x: 40, y: 38 });
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  r.send("econ_tool", { id: "seed" }); await wait(250); // Maren's gift -> 1 turnip seed (STARTER_SEEDS is now empty)
  const seeds0 = (econ.seeds && econ.seeds.turnip) || 0;
  assert.ok(seeds0 > 0, "received a turnip seed from the seed-tool gift");
  r.send("econ_plant", { crop: "turnip", x: 40, y: 38 });
  r.send("econ_harvest", { crop: "turnip", x: 40, y: 38 }); // immediately, before the ~450ms ripen
  await wait(200);
  assert.equal((econ.produce && econ.produce.turnip) || 0, 0, "unripe crop yields nothing");
  assert.equal((econ.seeds && econ.seeds.turnip) || 0, seeds0 - 1, "but the seed was really consumed (planted)");
  await r.leave();
});

test("farming: plant -> wait to ripen -> harvest yields produce", async () => {
  const r = await join("Patient", { x: 41, y: 38 });
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  r.send("econ_tool", { id: "seed" }); await wait(250); // Maren's gift -> 1 turnip seed
  r.send("econ_plant", { crop: "turnip", x: 41, y: 38 }); await wait(300);
  r.send("econ_harvest", { crop: "turnip", x: 41, y: 38 }); await wait(150); // too soon (well before the ~1500ms ripen)
  assert.equal((econ.produce && econ.produce.turnip) || 0, 0, "still not ripe early");
  await wait(1700); // now past the ~1500ms ripen
  r.send("econ_harvest", { crop: "turnip", x: 41, y: 38 }); await wait(250);
  assert.equal((econ.produce && econ.produce.turnip) || 0, 1, "ripe crop harvested for produce");
  await r.leave();
});

test("farming: tilled soil + planted crops are server-authoritative and persist across a rejoin", async () => {
  const r = await join("Tiller", { x: 40, y: 38 });
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  r.send("econ_tool", { id: "seed" }); await wait(250);            // Maren's seed
  r.send("econ_till", { x: 40, y: 38 }); await wait(250);
  assert.ok(econ.tilled && econ.tilled["40,38"], "tilled tile is shipped in the snapshot");
  r.send("econ_plant", { crop: "turnip", x: 40, y: 38 }); await wait(250);
  const c = econ.crops && econ.crops["40,38"];
  assert.ok(c && c.crop === "turnip" && c.ripeAt > Date.now(), "planted crop is in the snapshot with a future ripeAt");
  await r.leave();
  // rejoin -> farm state restored from the account (not lost like the old client-local tilling)
  const r2 = await join("Tiller", { x: 40, y: 38 });
  let econ2 = null; r2.onMessage("econ", (s) => { econ2 = s; });
  await wait(500);
  assert.ok(econ2.tilled && econ2.tilled["40,38"], "tilled soil persisted across the rejoin");
  assert.ok(econ2.crops && econ2.crops["40,38"], "planted crop persisted across the rejoin");
  await r2.leave();
});
