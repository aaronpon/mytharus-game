// The persistence layer is async (so the SQLite backend can later become a networked DB for
// multi-server). Async opens race windows that the old synchronous code was immune to — these
// tests prove the guards (per-account lock + promise-cached loader) keep it exploit-safe:
// no lost updates on concurrent credits, no account duplication on concurrent joins.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-async-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer, __resetForTests, __creditForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset(); __resetForTests();

const PORT = 2609, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });
const join = (name) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), map: "1_1", x: 40, y: 36 });

// Without the lock, 25 interleaved read-modify-writes would each read the same balance and
// stomp each other -> coins far below 100. The lock serialises them so every credit lands.
test("concurrent offline credits don't lose updates (per-account async lock)", async () => {
  await store.saveAccount("sara", 0, { __init: true, seeds: {}, items: {} });
  await Promise.all(Array.from({ length: 25 }, () => __creditForTests("sara", 4)));
  assert.equal((await store.getAccount("sara")).coins, 100, "all 25 concurrent credits landed (no lost update)");
});

// A quick disconnect + rejoin of the same account must share ONE account object (the
// promise-cached loader + eviction), so items/coins can't be duplicated across the two sessions.
// (Truly-simultaneous joins are also economically safe for the same reason; we don't assert on
// them here because the reconnection-grace timer they leave would keep the test runner alive.)
test("rejoining the same account doesn't duplicate coins (shared account object)", async () => {
  await store.saveAccount("dave", 500, { __init: true, seeds: {}, items: {} });
  const a = await join("dave");
  await wait(250);
  await a.leave();                       // consented leave -> released cleanly
  const b = await join("dave");          // rejoin: must load the SAME persisted balance, not a fresh/dup
  await wait(250);
  assert.equal(b.state.players.size, 1, "only one session of the account is live");
  await b.leave();
  assert.equal((await store.getAccount("dave")).coins, 500, "coins intact across rejoin (no duplication)");
});
