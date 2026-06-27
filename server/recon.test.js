// Reconnection test — an unexpected drop holds the player's seat + state for a grace
// window, and client.reconnect(token) resumes the same session.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-recon-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_RECON_GRACE = "3"; // short reconnection grace so the test process exits promptly
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");
store._reset(); // fresh DB so accounts don't accumulate across runs

const PORT = 2602, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("unexpected disconnect holds the seat; reconnect restores session + inventory", async () => {
  store.saveAccount("Recon", 500, { __init: true, seeds: {}, items: { wood: 2 } }); // pre-seed (gathering is world-verified)
  const client = new Client(URL);
  const room = await client.joinOrCreate("mytharus", { name: "Recon", token: sign("Recon") });
  const sid = room.sessionId;
  let econ = null; room.onMessage("econ", (s) => econ = s);
  await wait(350);
  assert.equal(econ.items.wood, 2, "owns the seeded wood before the drop");
  const token = room.reconnectionToken;

  await room.leave(false); // simulate an UNEXPECTED drop (not consented)
  await wait(500);

  const room2 = await client.reconnect(token); // resume within the grace window
  assert.equal(room2.sessionId, sid, "same session resumed");
  let econ2 = null; room2.onMessage("econ", (s) => econ2 = s);
  room2.send("econ_query");
  await wait(350);
  assert.equal(econ2 && econ2.items.wood, 2, "inventory preserved across reconnect");
  await room2.leave();
});

test("a fresh rejoin evicts a held session — the player isn't shown twice", async () => {
  const a = await new Client(URL).joinOrCreate("mytharus", { name: "Dup", token: sign("Dup"), map: "1_1" });
  await wait(300);
  await a.leave(false);          // UNEXPECTED drop -> server holds the seat (reconnection grace)
  await wait(200);
  // a quick FRESH join (not a token reconnect) for the same account
  const b = await new Client(URL).joinOrCreate("mytharus", { name: "Dup", token: sign("Dup"), map: "1_1" });
  b.send("set_username", { name: "Dup" }); // wallet accounts have a display username; set it so the name shows
  await wait(450);
  let dup = 0; b.state.players.forEach((p) => { if (p.name === "Dup") dup++; });
  assert.equal(dup, 1, "only one Dup in the room — the held ghost was evicted");
  await b.leave();
});
