// Server-authoritative mob integration test — boots a room WITH mobs enabled (this
// file's process does NOT set MYTHARUS_NO_MOBS) and drives a client through it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-mob-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");

const PORT = 2601, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gameServer;
before(async () => { gameServer = createServer(); await gameServer.listen(PORT); });
after(async () => { await gameServer.gracefullyShutdown(false); });

test("mobs are server-spawned and synced to clients", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Hunter", token: sign("Hunter"), map: "1_0" });
  await wait(500);
  assert.ok(r.state.mobs.size > 0, "client sees the shared server mobs");
  await r.leave();
});

test("attacking a mob: in-range damages (server-decided), out-of-range is ignored", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Hunter2", token: sign("Hunter2"), map: "1_0" });
  await wait(500);
  // pick a hostile mob (passive ones flee, complicating range)
  let id, mob;
  r.state.mobs.forEach((m, k) => { if (!id && ["wolf", "boar", "bear", "slime", "snake"].includes(m.type)) { id = k; mob = m; } });
  assert.ok(mob, "found a hostile mob to test");

  // far away -> attack should be refused (no damage)
  r.send("move", { x: 2, y: 2 });
  await wait(200);
  const hpFar = mob.hp;
  r.send("attackmob", { id });
  await wait(200);
  assert.equal(mob.hp, hpFar, "no damage from out of range");

  // walk onto the mob (server speed-clamps movement now), then attack -> it must take damage
  for (let i = 0; i < 40; i++) {
    let p; r.state.players.forEach((pl, k) => { if (k === r.sessionId) p = pl; });
    if (p && Math.hypot(p.x - mob.x, p.y - mob.y) <= 1.5) break;
    r.send("move", { x: Math.round(mob.x), y: Math.round(mob.y) });
    await wait(200);
  }
  const hpNear = mob.hp;
  r.send("attackmob", { id });
  await wait(200);
  assert.ok(mob.hp < hpNear || !r.state.mobs.has(id), "mob took damage (or died) when adjacent");
  await r.leave();
});

test("a hostile mob bites a player in range (server applies the damage)", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Victim", token: sign("Victim"), map: "1_0" });
  await wait(400);
  let mob;
  r.state.mobs.forEach((m) => { if (!mob && ["wolf", "boar", "bear", "slime", "snake"].includes(m.type)) mob = m; });
  assert.ok(mob, "found a hostile mob");
  const me = () => { let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; }); return p; };
  // walk onto the mob (server speed-clamps movement now), then wait for it to attack
  for (let i = 0; i < 40; i++) {
    let p; r.state.players.forEach((pl, k) => { if (k === r.sessionId) p = pl; });
    if (p && Math.hypot(p.x - mob.x, p.y - mob.y) <= 1.5) break;
    r.send("move", { x: Math.round(mob.x), y: Math.round(mob.y) });
    await wait(200);
  }
  await wait(2000); // attack cooldowns are ~1-1.5s
  assert.ok(me().health < 100, "the mob damaged the player server-side");
  await r.leave();
});
