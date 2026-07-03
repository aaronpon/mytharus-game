// Integration test (real Colyseus room) for the new consumables:
//  - Health Potion: instant +50 HP (server-authoritative, capped at 100), with a ~1s drink cooldown
//    so it can't be chain-spammed to full in a fight.
//  - Speed Potion: sets a server-tracked speedUntil buff timer.
// Uses the mobhit TEST HOOK to apply damage first (so the heal is observable).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-potions-it-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_TEST_HOOKS = "1"; // enable the mobhit self-damage hook to set up the heal test
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset(); __resetForTests?.();

const PORT = 2617, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const health = (r) => { let h; r.state.players.forEach((p, id) => { if (id === r.sessionId) h = p.health; }); return h; };
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("Health Potion: instant +50 HP, capped at 100, with a ~1s drink cooldown", async () => {
  store.saveAccount("Medic", 1000, { __init: true, seeds: {}, items: { healthPotion: 3 } });
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Medic", token: sign("Medic"), map: "1_0", x: 30, y: 10 });
  await wait(300);
  assert.equal(health(r), 100, "starts full");

  // take 60 damage -> 40 HP
  r.send("mobhit", { dmg: 40 }); await wait(120); r.send("mobhit", { dmg: 20 }); await wait(250);
  assert.equal(health(r), 40, "took 60 damage");

  // drink one health potion -> +50 -> 90
  r.send("econ_drinkpotion", { which: "health" }); await wait(300);
  assert.equal(health(r), 90, "instant +50 HP");

  // a second drink WITHIN 1s is rejected by the server cooldown -> still 90 (potion not consumed)
  r.send("econ_drinkpotion", { which: "health" }); await wait(300);
  assert.equal(health(r), 90, "second drink within 1s is blocked by the cooldown");

  // after the cooldown, drinking again heals and CAPS at 100 (not 140)
  await wait(900);
  r.send("econ_drinkpotion", { which: "health" }); await wait(300);
  assert.equal(health(r), 100, "heal caps at 100");
  r.leave().catch(() => {});
});

test("eating food restores server-authoritative health (+cooked meat heals in combat)", async () => {
  store.saveAccount("Eater", 100, { __init: true, seeds: {}, items: { cookedMeat: 2 } });
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Eater", token: sign("Eater"), map: "1_0", x: 40, y: 10 });
  await wait(300);
  r.send("mobhit", { dmg: 40 }); await wait(250); // -> 60 HP
  assert.equal(health(r), 60, "took damage");
  r.send("econ_consume", { id: "cookedMeat" }); await wait(300); // cooked meat heals 48 -> capped at 100
  assert.equal(health(r), 100, "eating cooked meat restored HP server-side (48, capped at 100)");
  r.leave().catch(() => {});
});
