// Dead-reckoning: the player's movement INTENT (velocity) is synced so the server + other clients
// extrapolate position between sparse updates (instead of streaming x/y ~10x/sec).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-dr-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");

const PORT = 2606, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });
const join = (name, opts = {}) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), map: "1_1", x: 40, y: 36, ...opts });

test("a player's velocity intent is synced so others can extrapolate", async () => {
  const a = await join("Walker");
  const b = await join("Watcher");
  await wait(300);
  a.send("move", { x: 40, y: 36, vx: 5, vy: 0, moving: true });
  await wait(250);
  // the mover's own schema carries the intent
  const me = a.state.players.get(a.sessionId);
  assert.equal(me.vx, 5, "vx stored on the anchor");
  assert.equal(me.moving, true, "moving flag set");
  // a DIFFERENT client receives that velocity (it's what they extrapolate from)
  let seen; b.state.players.forEach((p, id) => { if (id === a.sessionId) seen = p; });
  assert.ok(seen, "other client sees the mover");
  assert.equal(seen.vx, 5, "velocity is replicated to other clients for dead-reckoning");
  await a.leave(); await b.leave();
});

test("server clamps a tampered velocity (no warp-speed extrapolation)", async () => {
  const a = await join("Speedy");
  await wait(250);
  a.send("move", { x: 40, y: 36, vx: 9999, vy: -9999, moving: true }); // hacked client
  await wait(250);
  const me = a.state.players.get(a.sessionId);
  assert.ok(me.vx <= 9 && me.vx >= -9, `vx clamped (got ${me.vx})`);
  assert.ok(me.vy <= 9 && me.vy >= -9, `vy clamped (got ${me.vy})`);
  await a.leave();
});

test("stopping clears the velocity (anchor becomes the exact position)", async () => {
  const a = await join("Stopper");
  await wait(250);
  a.send("move", { x: 42, y: 38, vx: 0, vy: 0, moving: false });
  await wait(250);
  const me = a.state.players.get(a.sessionId);
  assert.equal(me.vx, 0, "vx zeroed");
  assert.equal(me.moving, false, "not moving");
  await a.leave();
});
