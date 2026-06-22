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
  const seeds0 = (econ.seeds && econ.seeds.turnip) || 0;
  assert.ok(seeds0 > 0, "starts with turnip seeds");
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
  r.send("econ_plant", { crop: "turnip", x: 41, y: 38 }); await wait(300);
  r.send("econ_harvest", { crop: "turnip", x: 41, y: 38 }); await wait(150); // too soon (well before the ~1500ms ripen)
  assert.equal((econ.produce && econ.produce.turnip) || 0, 0, "still not ripe early");
  await wait(1700); // now past the ~1500ms ripen
  r.send("econ_harvest", { crop: "turnip", x: 41, y: 38 }); await wait(250);
  assert.equal((econ.produce && econ.produce.turnip) || 0, 1, "ripe crop harvested for produce");
  await r.leave();
});
