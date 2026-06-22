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
    if (p && Math.hypot(p.x - mob.ax, p.y - mob.ay) <= 1.5) break;
    r.send("move", { x: Math.round(mob.ax), y: Math.round(mob.ay) });
    await wait(200);
  }
  const hpNear = mob.hp;
  for (let i = 0; i < 8; i++) { r.send("attackmob", { id }); await wait(110); } // several hits (damage is now a 0..max roll, so one could miss)
  await wait(150);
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
    if (p && Math.hypot(p.x - mob.ax, p.y - mob.ay) <= 1.5) break;
    r.send("move", { x: Math.round(mob.ax), y: Math.round(mob.ay) });
    await wait(200);
  }
  for (let i = 0; i < 30 && me().health >= 100; i++) await wait(200); // wait for a bite to land (damage is a 0..max roll, so some miss)
  assert.ok(me().health < 100, "the mob damaged the player server-side");
  await r.leave();
});

test("damage is a server-side random roll (0..maxHit), reported via hitsplat", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Roller", token: sign("Roller"), map: "1_0" });
  await wait(400);
  let mob, id;
  r.state.mobs.forEach((m, k) => { if (!mob) { mob = m; id = k; } });
  assert.ok(mob, "found a mob");
  for (let i = 0; i < 40; i++) { let p; r.state.players.forEach((pl, k) => { if (k === r.sessionId) p = pl; }); if (p && Math.hypot(p.x - mob.ax, p.y - mob.ay) <= 1.5) break; r.send("move", { x: Math.round(mob.ax), y: Math.round(mob.ay) }); await wait(200); }
  const dmgs = []; r.onMessage("hitsplat", (m) => dmgs.push(m.dmg));
  for (let i = 0; i < 24 && r.state.mobs.has(id); i++) { r.send("attackmob", { id }); await wait(110); } // bare-hand maxHit = 4 (fists are weak)
  await wait(150);
  assert.ok(dmgs.length >= 3, `server reported hit-splat damage (${dmgs.length} rolls)`);
  assert.ok(dmgs.every((d) => d >= 0 && d <= 4), "every bare-fist roll is within 0..4");
  assert.ok(Math.max(...dmgs) > Math.min(...dmgs), "damage varies between hits (random roll, not fixed)");
  await r.leave();
});

test("the Volcano is its own world north of the Wilderness, with tough mobs", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Diver", token: sign("Diver"), map: "volcano" });
  await wait(500);
  assert.ok(r.state.mobs.size > 0, "the volcano spawned mobs");
  let tough = false; r.state.mobs.forEach((m) => { if (["demon", "giant", "golem", "dragon"].includes(m.type)) tough = true; });
  assert.ok(tough, "the volcano has demons/giants/golems/a dragon");
  await r.leave();
});
