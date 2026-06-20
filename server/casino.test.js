// Casino spinner test — one free spin pays a server-decided prize, the next is on cooldown.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-casino-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const { World } = await import("../js/world.js");

const PORT = 2607, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("spinner: a free spin pays out, a second spin is on cooldown", async () => {
  const sp = new World(80, 80, 1337).spinner; // same deterministic town
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Gambler", token: sign("Gambler"), map: "1_1", x: sp.x, y: sp.y + 1 });
  let coins = 0; r.onMessage("econ", (s) => { coins = s.coins; });
  const results = []; r.onMessage("spin", (m) => results.push(m));
  await wait(400);
  r.send("move", { x: sp.x, y: sp.y + 1 }); await wait(150);
  r.send("econ_query"); await wait(150);
  const before = coins;
  r.send("spin", {}); await wait(300);
  assert.equal(results[0] && results[0].ok, true, "first spin pays out");
  assert.ok(coins > before, "coins increased by the prize");
  r.send("spin", {}); await wait(300);
  assert.equal(results[1] && results[1].ok, false, "second spin is rejected (12h cooldown)");
  await r.leave();
});

test("spinner: must stand by the wheel", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "FarAway", token: sign("FarAway"), map: "1_1", x: 24, y: 50 });
  const results = []; r.onMessage("spin", (m) => results.push(m));
  await wait(300);
  r.send("move", { x: 24, y: 50 }); await wait(150);
  r.send("spin", {}); await wait(300);
  assert.equal(results[0] && results[0].ok, false, "no spin away from the wheel");
  await r.leave();
});
