// Multiplayer integration test: boot the real Colyseus room in-process and drive
// two clients through it. Run with `npm test` in this folder.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";
import { createServer } from "./index.js";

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
