// Regression: health AND prayer points must CARRY across a map switch — switching maps must not
// heal you or refill your prayer points (both were/are persisted to the account, restored on join).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-mapswitch-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_TEST_HOOKS = "1"; // mobhit (self-damage) + econ_testxp (grant prayer XP)
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");
store._reset();

const PORT = 2634, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("health + prayer points carry across a map switch (no free heal / refill)", async () => {
  const token = sign("Switcher");
  const a = await new Client(URL).joinOrCreate("mytharus", { name: "Switcher", token, map: "1_1" });
  const meA = () => { let p; a.state.players.forEach((pl, id) => { if (id === a.sessionId) p = pl; }); return p; };
  await wait(400);

  // raise the Prayer level so prayerMax rises well above the level-1 join pool (points stay at 1) —
  // this makes a "refill on switch" bug unmistakable (points would jump 1 -> max).
  a.send("econ_testxp", { id: "prayer", xp: 6000 });
  await wait(400);
  // take 40 damage: health 100 -> 60
  a.send("mobhit", { dmg: 40 });
  await wait(300);

  const pA = meA();
  assert.equal(pA.health, 60, "took 40 dmg in room A (health 60)");
  assert.ok(pA.prayerMax > 1, `prayer XP raised prayerMax above 1 (got ${pA.prayerMax})`);
  assert.ok(pA.prayerPoints < pA.prayerMax, `points sit below max, not auto-topped (${pA.prayerPoints}/${pA.prayerMax})`);
  const savedHealth = pA.health, savedPoints = pA.prayerPoints, savedMax = pA.prayerMax;

  // SWITCH MAPS: join a different map with the SAME token (the real client joins-before-leaving;
  // the new join evicts the old session and shares the same refcounted account).
  const b = await new Client(URL).joinOrCreate("mytharus", { name: "Switcher", token, map: "0_1" });
  const meB = () => { let p; b.state.players.forEach((pl, id) => { if (id === b.sessionId) p = pl; }); return p; };
  await wait(600);

  const pB = meB();
  assert.equal(pB.health, savedHealth, "health CARRIED across the map switch (NOT reset to 100)");
  assert.equal(pB.prayerMax, savedMax, "prayerMax carried (same Prayer level)");
  assert.equal(pB.prayerPoints, savedPoints, "prayer points CARRIED across the switch (NOT refilled to max)");
  await b.leave();
});
