// Server-authoritative persistence + wallet tests.
import { test } from "node:test";
import assert from "node:assert/strict";

// point at a throwaway DB before importing the modules (they read the path at load)
process.env.MYTHARUS_DB = "/tmp/mytharus-store-test.db";
const store = await import("./store.js");
const wallet = await import("./wallet.js");

store._reset();

test("account coins + inventory round-trip through SQLite", async () => {
  let a = await store.getAccount("Alice");
  assert.equal(a.coins, 0);
  assert.deepEqual(a.inv, {});
  await store.saveAccount("Alice", 250, { seeds: { turnip: 5 }, wood: 3 });
  a = await store.getAccount("ALICE"); // case-insensitive key
  assert.equal(a.coins, 250);
  assert.equal(a.inv.seeds.turnip, 5);
  assert.equal(a.inv.wood, 3);
});

test("world mutations persist per seed", async () => {
  await store.saveWorld(1337, { "100": { g: 4 }, "101": { crop: "turnip,0,0,0" } }, 3);
  const w = await store.loadWorld(1337);
  assert.equal(w.day, 3);
  assert.equal(w.mutations["100"].g, 4);
  assert.equal((await store.loadWorld(999)).day, 1); // unknown seed -> fresh
});

test("Mytharus coins are server-side: add/spend with a floor at zero", async () => {
  await store.saveAccount("Bob", 0, {});
  assert.equal(await wallet.addCoins("Bob", 100), 100);
  assert.equal(await wallet.spendCoins("Bob", 30), true);
  assert.equal(await wallet.getCoins("Bob"), 70);
  assert.equal(await wallet.spendCoins("Bob", 999), false, "can't overspend");
  assert.equal(await wallet.getCoins("Bob"), 70);
  assert.equal(await wallet.addCoins("Bob", -1000), 0, "never goes negative");
});

test("GTA conversion is gated off until the economy is server-authoritative", async () => {
  const r = await wallet.convert("Bob", "in", 50);
  assert.equal(r.ok, false);
  assert.match(r.error, /not live yet|server-side/i);
});
