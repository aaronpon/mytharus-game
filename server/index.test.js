// Multiplayer integration test: boot the real Colyseus room in-process and drive
// two clients through it. Run with `npm test` in this folder.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

// use a throwaway DB for the server-authoritative economy (set before importing)
process.env.MYTHARUS_DB = "/tmp/mytharus-room-test.db";
const { createServer } = await import("./index.js");
const store = await import("./store.js");
store._reset();

const PORT = 2599;
const URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gameServer;

before(async () => { gameServer = createServer(); await gameServer.listen(PORT); });
after(async () => { await gameServer.gracefullyShutdown(false); });

test("two clients join, see each other, and movement syncs", async () => {
  const r1 = await new Client(URL).joinOrCreate("mytharus", { name: "Alice", x: 40, y: 36 });
  const r2 = await new Client(URL).joinOrCreate("mytharus", { name: "Bob", x: 41, y: 36 });
  await wait(350);

  const names = (room, self) => { const o = []; room.state.players.forEach((p, id) => { if (id !== self) o.push(p.name); }); return o; };
  assert.deepEqual(names(r1, r1.sessionId), ["Bob"], "Alice should see Bob");
  assert.deepEqual(names(r2, r2.sessionId), ["Alice"], "Bob should see Alice");

  r1.send("move", { x: 50, y: 52, facing: 2, moving: true });
  await wait(250);
  let seen = null;
  r2.state.players.forEach((p, id) => { if (id === r1.sessionId) seen = { x: p.x, y: p.y, facing: p.facing }; });
  assert.deepEqual(seen, { x: 50, y: 52, facing: 2 }, "Bob sees Alice's new position");

  await r1.leave(); await r2.leave();
});

test("chat is broadcast to other clients with the sender's name", async () => {
  const r1 = await new Client(URL).joinOrCreate("mytharus", { name: "Sender" });
  const r2 = await new Client(URL).joinOrCreate("mytharus", { name: "Receiver" });
  await wait(250);

  const got = new Promise((resolve) => r2.onMessage("chat", resolve));
  r1.send("chat", { text: "hello valley" });
  const msg = await Promise.race([got, wait(1000).then(() => null)]);
  assert.ok(msg, "chat message should arrive");
  assert.equal(msg.name, "Sender");
  assert.equal(msg.text, "hello valley");

  await r1.leave(); await r2.leave();
});

test("economy is server-authoritative: coins load, buying deducts, persists across sessions", async () => {
  const r1 = await new Client(URL).joinOrCreate("mytharus", { name: "Farmer1" });
  await wait(250);
  const me = () => { let p; r1.state.players.forEach((pl, id) => { if (id === r1.sessionId) p = pl; }); return p; };
  assert.equal(me().coins, 500, "new account starts with 500 coins");

  r1.send("buyseed", { crop: "turnip" }); // turnip seed costs 20
  await wait(250);
  assert.equal(me().coins, 480, "buying a turnip seed deducts 20 (server-decided)");

  r1.send("buyseed", { crop: "pumpkin" }); r1.send("buyseed", { crop: "pumpkin" }); // 60 each
  await wait(250);
  assert.equal(me().coins, 360, "two pumpkin seeds deduct 120");

  await r1.leave(); // persist on leave
  await wait(300);
  const r2 = await new Client(URL).joinOrCreate("mytharus", { name: "Farmer1" });
  await wait(250);
  let p2; r2.state.players.forEach((pl, id) => { if (id === r2.sessionId) p2 = pl; });
  assert.equal(p2.coins, 360, "balance persisted across reconnect");
  await r2.leave();
});

test("server refuses a purchase you can't afford", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Broke" });
  await wait(250);
  const me = () => { let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; }); return p; };
  // drain coins by buying 25 pumpkin seeds (60 each = 1500 > 500) — most refused
  for (let i = 0; i < 25; i++) r.send("buyseed", { crop: "pumpkin" });
  await wait(400);
  assert.ok(me().coins >= 0 && me().coins < 60, `coins floored, server refused overspend (got ${me().coins})`);
  await r.leave();
});

test("a leaving player is removed from room state", async () => {
  const r1 = await new Client(URL).joinOrCreate("mytharus", { name: "A" });
  const r2 = await new Client(URL).joinOrCreate("mytharus", { name: "B" });
  await wait(250);
  const before = r2.state.players.size;
  await r1.leave();
  await wait(300);
  assert.equal(r2.state.players.size, before - 1, "player count drops when one leaves");
  await r2.leave();
});
