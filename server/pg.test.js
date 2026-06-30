// Edge-case coverage for the PostgreSQL store backend (server/db/pg.js).
//
// OPT-IN: set MYTHARUS_PG_TEST_URL to a *test* Postgres (the URL must contain "test", so we can never
// truncate a real DB). Plain `npm test` leaves it unset -> every test skips, keeping CI Postgres-free:
//
//   MYTHARUS_PG_TEST_URL=postgres://mytharus:mytharus_local_dev@127.0.0.1:5432/mytharus_test \
//     node --test server/pg.test.js
import { test } from "node:test";
import assert from "node:assert/strict";

const TEST_URL = process.env.MYTHARUS_PG_TEST_URL || "";
const enabled = /^postgres/i.test(TEST_URL) && /test/i.test(TEST_URL);
const skip = enabled ? false : "set MYTHARUS_PG_TEST_URL to a test Postgres (URL must contain 'test')";
if (enabled) process.env.DATABASE_URL = TEST_URL; // make db/pg.js + store.js target the test DB

const pg = enabled ? await import("./db/pg.js") : null;
const reset = async () => { if (enabled) await pg._reset(); };

test("dispatcher selects the Postgres backend when DATABASE_URL is set", { skip }, async () => {
  const store = await import("./store.js");
  assert.equal(store.backendName, "postgres");
});

test("missing account reads as zero coins + empty inventory", { skip }, async () => {
  await reset();
  assert.deepEqual(await pg.getAccount("ghost"), { name: "ghost", coins: 0, inv: {} });
});

test("coins survive past 2^31 (bigint, no 32-bit truncation)", { skip }, async () => {
  await reset();
  await pg.saveAccount("rich", 5_000_000_000, {});
  assert.equal((await pg.getAccount("rich")).coins, 5_000_000_000); // |0 would wrap this to a small/negative int
});

test("coins are clamped to >=0 and floored to an int", { skip }, async () => {
  await reset();
  await pg.saveAccount("a", -50, {});
  assert.equal((await pg.getAccount("a")).coins, 0);
  await pg.saveAccount("b", 12.9, {});
  assert.equal((await pg.getAccount("b")).coins, 12);
});

test("inventory jsonb round-trips nested objects + case-insensitive key", { skip }, async () => {
  await reset();
  const inv = { seeds: { turnip: 5, wheat: 0 }, items: { wood: 3 }, weaponTier: 2 };
  await pg.saveAccount("Alice", 10, inv);
  const got = await pg.getAccount("ALICE"); // key is lowercased
  assert.equal(got.name, "alice");
  assert.deepEqual(got.inv, inv);
});

test("topAccounts orders by wealth and clamps the limit to 1..50", { skip }, async () => {
  await reset();
  await pg.saveAccount("low", 1, {});
  await pg.saveAccount("high", 999, {});
  await pg.saveAccount("mid", 50, {});
  assert.deepEqual((await pg.topAccounts(2)).map((r) => r.name), ["high", "mid"]);
  assert.ok((await pg.topAccounts(0)).length >= 1);   // 0 -> clamped to 1
  assert.ok((await pg.topAccounts(9999)).length <= 50);
});

test("world: unknown seed reads day 1; round-trips mutations + day", { skip }, async () => {
  await reset();
  assert.deepEqual(await pg.loadWorld(42), { mutations: {}, day: 1 });
  await pg.saveWorld(42, { "9": { g: 1 } }, 7);
  assert.deepEqual(await pg.loadWorld(42), { mutations: { "9": { g: 1 } }, day: 7 });
});

test("market + exchange blobs: missing reads {}, then round-trip", { skip }, async () => {
  await reset();
  assert.deepEqual(await pg.loadExchange(), {});
  assert.deepEqual(await pg.loadMarket(), {});
  await pg.saveExchange({ orders: [{ id: 1, price: 5 }], nextId: 2 });
  assert.deepEqual(await pg.loadExchange(), { orders: [{ id: 1, price: 5 }], nextId: 2 });
});

test("withExchange serialises concurrent callers via SELECT ... FOR UPDATE (no lost update)", { skip }, async () => {
  await reset();
  await pg.saveExchange({ items: [] });
  const N = 20;
  await Promise.all(Array.from({ length: N }, (_, i) =>
    pg.withExchange(async (data) => {
      data.items = data.items || [];
      await Promise.resolve();
      data.items.push(i);
      return { data, result: data.items.length };
    })
  ));
  assert.equal((await pg.loadExchange()).items.length, N);
});

test("withExchange rolls back (COMMIT skipped) when the mutator throws", { skip }, async () => {
  await reset();
  await pg.saveExchange({ keep: "yes" });
  await assert.rejects(() => pg.withExchange(async () => { throw new Error("boom"); }), /boom/);
  assert.deepEqual(await pg.loadExchange(), { keep: "yes" });
});

test("bond mints: window sum is inclusive of the boundary; list is newest-first + limited", { skip }, async () => {
  await reset();
  await pg.logBondMint("0xAdmin", "alice", 100, 1000);
  await pg.logBondMint("0xAdmin", "bob", 50, 2000);
  assert.equal(await pg.bondMintedSince(2000), 50);  // >= boundary inclusive
  assert.equal(await pg.bondMintedSince(0), 150);
  const list = await pg.listBondMints(1);
  assert.equal(list.length, 1);
  assert.equal(list[0].target, "bob");               // newest first
});

test("usernames: validation, case-insensitive uniqueness, change frees the old name", { skip }, async () => {
  await reset();
  assert.equal((await pg.setUsername("0xa", "Doran")).ok, true);
  assert.equal((await pg.setUsername("0xa", "ab")).ok, false);       // too short
  assert.equal((await pg.setUsername("0xa", "admin")).ok, false);    // reserved
  assert.equal((await pg.setUsername("0xa", "nigger")).ok, false);   // slur
  assert.equal((await pg.setUsername("0xa", "Draper")).ok, true);    // NOT a false positive ('rape')
  assert.equal((await pg.setUsername("0xb", "draper")).ok, false);   // taken (case-insensitive) by 0xa
  assert.equal((await pg.setUsername("0xa", "Draper")).ok, true);    // same addr re-set ok
  assert.equal((await pg.setUsername("0xa", "Greer")).ok, true);     // change name...
  assert.equal((await pg.setUsername("0xb", "Draper")).ok, true);    // ...frees "Draper" for 0xb
  assert.equal(await pg.usernameOwner("greer"), "0xa");
  assert.equal(await pg.usernameOwner("nobody"), null);
});

test.after(async () => { if (enabled) { await reset(); await pg.close(); } });
