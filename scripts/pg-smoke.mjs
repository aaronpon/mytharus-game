// Postgres parity smoke-test for the store backend. NOT part of `npm test` (which stays SQLite-only,
// so CI needs no database). Run manually against a *test* Postgres to confirm the pg backend behaves
// identically to SQLite:
//
//   DATABASE_URL=postgres://mytharus:mytharus_local_dev@127.0.0.1:5432/mytharus_test node scripts/pg-smoke.mjs
//
// The URL must contain "test" or _reset() refuses (prod-wipe safety).
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL || "";
assert.ok(/postgres/i.test(url), "set DATABASE_URL to a Postgres test DB first");
const store = await import("../server/store.js");
assert.equal(store.backendName, "postgres", "expected the Postgres backend");

let pass = 0;
const ok = (label) => { console.log("  ok -", label); pass++; };

await store._reset();

// accounts: upsert + case-insensitive key + jsonb inv round-trip + big coin values (no 32-bit truncation)
let a = await store.getAccount("Alice");
assert.deepEqual({ coins: a.coins, inv: a.inv }, { coins: 0, inv: {} });
await store.saveAccount("Alice", 3_000_000_000, { seeds: { turnip: 5 }, wood: 3 });
a = await store.getAccount("ALICE");
assert.equal(a.coins, 3_000_000_000);          // > 2^31 survives (would truncate under |0)
assert.deepEqual(a.inv, { seeds: { turnip: 5 }, wood: 3 });
ok("accounts upsert + case-insensitive + jsonb + bigint coins");

// leaderboard ordering
await store.saveAccount("Bob", 50, {});
await store.saveAccount("Cara", 999, {});
const top = await store.topAccounts(2);
assert.deepEqual(top.map((r) => r.name), ["alice", "cara"]);
ok("topAccounts ordered by wealth");

// world blob
await store.saveWorld(1337, { "100": { g: 4 } }, 3);
const w = await store.loadWorld(1337);
assert.deepEqual(w, { mutations: { "100": { g: 4 } }, day: 3 });
assert.equal((await store.loadWorld(999)).day, 1);
ok("world mutations + day round-trip");

// market + exchange blobs
await store.saveExchange({ orders: [{ id: 1, side: "sell", item: "wood", price: 5 }], nextId: 2 });
assert.deepEqual(await store.loadExchange(), { orders: [{ id: 1, side: "sell", item: "wood", price: 5 }], nextId: 2 });
ok("exchange blob round-trip");

// transactional withExchange: read-modify-write under row lock
const placed = await store.withExchange(async (data) => {
  data.orders = data.orders || [];
  data.orders.push({ id: data.nextId || 2, side: "buy", item: "wood", price: 4 });
  data.nextId = (data.nextId || 2) + 1;
  return { data, result: data.orders.length };
});
assert.equal(placed, 2);
assert.equal((await store.loadExchange()).orders.length, 2);
ok("withExchange transactional RMW");

// bond mints audit
await store.logBondMint("0xAdmin", "alice", 100, 1000);
await store.logBondMint("0xAdmin", "bob", 50, 2000);
assert.equal(await store.bondMintedSince(1500), 50);
assert.equal(await store.bondMintedSince(0), 150);
assert.equal((await store.listBondMints(10)).length, 2);
ok("bond mint audit log");

// usernames: validation + case-insensitive uniqueness + change
assert.equal((await store.setUsername("0xa", "Doran")).ok, true);
assert.equal((await store.setUsername("0xa", "ab")).ok, false);        // too short
assert.equal((await store.setUsername("0xa", "admin")).ok, false);     // reserved
assert.equal((await store.setUsername("0xb", "doran")).ok, false);     // taken (case-insensitive)
assert.equal((await store.setUsername("0xa", "Doran")).ok, true);      // same addr re-set OK
assert.equal((await store.setUsername("0xa", "Greer")).ok, true);      // change name
assert.equal(await store.usernameOwner("greer"), "0xa");
ok("usernames validation + uniqueness + change");

await store._reset();
await store.close();
console.log(`\nPG smoke: ${pass}/7 groups passed ✔`);
