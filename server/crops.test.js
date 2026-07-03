// Crop coverage: every crop in CROPS must plant -> grow -> harvest through the server.
// Doubles as the answer to "are all seeds/crops working / any stuck?" — the integrity test
// catches a degenerate grow config (stages<2 / daysPerStage<1 => ripeAt==plantAt => the client
// stage calc divides by zero => the crop looks "stuck" + never shows a sane timer).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-crops-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_FAST_GROW = "1"; // 500ms per stage-day so a full grow runs in ms
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");
store._reset(); // clean DB each run — otherwise crops/produce from a prior run leak in and skew assertions
const { CROPS } = await import("../js/world.js");

const PORT = 2616, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (name, opts = {}) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), ...opts });
const GROW_UNIT = 500; // must mirror server GROW_UNIT under MYTHARUS_FAST_GROW
const ripenMs = (crop) => (CROPS[crop].stages - 1) * CROPS[crop].daysPerStage * GROW_UNIT;
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

// --- the fast verdict: no crop has a degenerate config that would make it "stuck" ---
test("CROPS config: every crop grows past plant time (no instant-ripe / divide-by-zero stuck)", () => {
  const ids = Object.keys(CROPS);
  assert.ok(ids.length >= 18, `expected >=18 crops, got ${ids.length}`);
  for (const id of ids) {
    const c = CROPS[id];
    assert.ok(c.stages >= 2, `${id}: stages must be >=2 (got ${c.stages}) — stages<2 makes ripeAt==plantAt`);
    assert.ok(c.daysPerStage >= 1, `${id}: daysPerStage must be >=1 (got ${c.daysPerStage})`);
    assert.ok((c.stages - 1) * c.daysPerStage > 0, `${id}: ripeAt would not advance past plantAt`);
    assert.ok(c.sell > 0, `${id}: sell price must be > 0`);
    assert.ok(c.seed > 0, `${id}: seed price must be > 0`);
    assert.ok(typeof c.name === "string" && c.name, `${id}: needs a display name`);
  }
});

// --- end-to-end every crop: split across 2 accounts so each stays under STARTING_COINS (500) of seeds ---
const ALL = Object.keys(CROPS);
const HALF = Math.ceil(ALL.length / 2);
const GROUPS = [ALL.slice(0, HALF), ALL.slice(HALF)];

for (let gi = 0; gi < GROUPS.length; gi++) {
  const group = GROUPS[gi];
  test(`every crop plants -> ripens -> harvests (batch ${gi + 1}/${GROUPS.length}: ${group.length} crops)`, async () => {
    const budget = group.reduce((s, c) => s + CROPS[c].seed, 0);
    assert.ok(budget <= 500, `batch seed budget ${budget} must fit STARTING_COINS`);
    const tile = { x: 40 + gi, y: 38 };           // each batch farms one tile (player stands on it; replant after harvest)
    const key = `${tile.x},${tile.y}`;
    const r = await join(`Cropper${gi}`, tile);
    let econ = null; r.onMessage("econ", (s) => { econ = s; });
    await wait(400);
    for (const crop of group) {
      const prod0 = (econ.produce && econ.produce[crop]) || 0;
      r.send("econ_buyseed", { crop }); await wait(160);
      assert.ok((econ.seeds && econ.seeds[crop]) > 0, `${crop}: a seed was bought`);
      r.send("econ_plant", { crop, x: tile.x, y: tile.y }); await wait(160);
      const c = econ.crops && econ.crops[key];
      assert.ok(c && c.crop === crop, `${crop}: planted (crop present in snapshot)`);
      assert.ok(c.ripeAt > Date.now(), `${crop}: has a FUTURE ripeAt (not instant/stuck)`);
      // harvesting before ripe must yield nothing
      r.send("econ_harvest", { crop, x: tile.x, y: tile.y }); await wait(120);
      assert.equal((econ.produce && econ.produce[crop]) || 0, prod0, `${crop}: not harvestable before it ripens`);
      // wait it out, then harvest for real
      await wait(ripenMs(crop) + 450);
      r.send("econ_harvest", { crop, x: tile.x, y: tile.y }); await wait(220);
      assert.equal((econ.produce && econ.produce[crop]) || 0, prod0 + 1, `${crop}: ripe crop harvested for +1 produce`);
      assert.ok(!(econ.crops && econ.crops[key]), `${crop}: tile cleared after harvest (ready to replant)`);
    }
    await r.leave();
  });
}

// --- guard rails: can't double-plant, can't harvest someone else's empty tile ---
test("crops: a tile already growing a crop rejects a second plant", async () => {
  const tile = { x: 43, y: 38 }, key = `${tile.x},${tile.y}`;
  const r = await join("Doubler", tile);
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  r.send("econ_buyseed", { crop: "carrot" }); await wait(150);
  r.send("econ_buyseed", { crop: "wheat" }); await wait(150);
  r.send("econ_plant", { crop: "carrot", x: tile.x, y: tile.y }); await wait(160);
  r.send("econ_plant", { crop: "wheat", x: tile.x, y: tile.y }); await wait(160); // tile occupied
  assert.equal(econ.crops[key].crop, "carrot", "the second plant did not overwrite the first");
  assert.ok((econ.seeds.wheat || 0) >= 1, "the rejected plant did not consume the wheat seed");
  await r.leave();
});
