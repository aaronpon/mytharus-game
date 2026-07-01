// Integration regression tests (real Colyseus room) for the handler-level security fixes:
//  - teleport-on-join is clamped (instanced danger maps force the safe entrance pocket)
//  - friend names / DM text are sanitized server-side (defense in depth)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-security-it-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
const { makeVolcanoWorld } = await import("../js/world.js");
store._reset(); __resetForTests();

const PORT = 2613, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pos = (r) => { let o; r.state.players.forEach((p, id) => { if (id === r.sessionId) o = { x: p.x, y: p.y }; }); return o; };
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("teleport-on-join: an instanced danger map ignores a client spawn outside the safe pocket", async () => {
  const sf = makeVolcanoWorld().safe; // deterministic gen -> same safe bounds the room uses
  // ask to spawn top-left (2,2) — well outside the bottom-centre safe pocket
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "sneak", token: sign("sneak"), map: "volcano", x: 2, y: 2 });
  await wait(250);
  const p = pos(r);
  assert.ok(p, "player should exist");
  assert.ok(!(p.x === 2 && p.y === 2), `spawn must not be the requested (2,2); got ${JSON.stringify(p)}`);
  assert.ok(p.x >= sf.x0 && p.x <= sf.x1 && p.y >= sf.y0 && p.y <= sf.y1, `spawn must be forced into the safe pocket ${JSON.stringify(sf)}; got ${JSON.stringify(p)}`);
  await r.leave();
});

test("teleport-on-join: an in-pocket spawn on an instanced map is preserved", async () => {
  const sf = makeVolcanoWorld().safe;
  const wantX = Math.round((sf.x0 + sf.x1) / 2), wantY = Math.round((sf.y0 + sf.y1) / 2);
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "legit", token: sign("legit"), map: "volcano", x: wantX, y: wantY });
  await wait(250);
  const p = pos(r);
  assert.ok(p.x >= sf.x0 && p.x <= sf.x1 && p.y >= sf.y0 && p.y <= sf.y1, `in-pocket spawn should be kept; got ${JSON.stringify(p)}`);
  await r.leave();
});

test("friend names are stripped to the username charset (no HTML)", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "adder", token: sign("adder") });
  r.send("set_username", { name: "adder" });
  await wait(200);
  let list = null;
  r.onMessage("friends", (m) => { list = m.list; });
  r.send("friend", { op: "add", name: "e<img src=x>vil" });
  await wait(250);
  assert.ok(list, "expected a friends response");
  assert.ok(list.some((f) => f.name === "eimgsrcxvil"), `friend name must be stripped of HTML; got ${JSON.stringify(list)}`);
  assert.ok(!list.some((f) => /[<>]/.test(f.name)), "no angle brackets may survive");
  await r.leave();
});
