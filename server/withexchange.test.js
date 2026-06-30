// Edge cases for store.withExchange — the transactional read-modify-write primitive the Grand
// Exchange order book will run on. Exercises the SQLite backend (always runs, no DB service needed).
// The Postgres backend's equivalent is in pg.test.js (gated on MYTHARUS_PG_TEST_URL).
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.MYTHARUS_DB = "/tmp/mytharus-withexchange-test.db";
const store = await import("./store.js");
store._reset();

test("withExchange persists a read-modify-write and returns the result", async () => {
  await store.saveExchange({ n: 0 });
  const r = await store.withExchange(async (data) => {
    data.n = (data.n || 0) + 1;
    return { data, result: data.n };
  });
  assert.equal(r, 1);
  assert.equal((await store.loadExchange()).n, 1);
});

test("withExchange starts from {} when the row is missing", async () => {
  store._reset(); // exchange row gone
  const seen = await store.withExchange(async (data) => ({ data: { ...data, touched: true }, result: data }));
  assert.deepEqual(seen, {}); // mutator saw an empty object, not undefined
  assert.equal((await store.loadExchange()).touched, true);
});

test("withExchange serialises concurrent callers — no lost update", async () => {
  await store.saveExchange({ items: [] });
  const N = 25;
  await Promise.all(Array.from({ length: N }, (_, i) =>
    store.withExchange(async (data) => {
      data.items = data.items || [];
      await Promise.resolve();        // the dangerous window: yield between read and write
      data.items.push(i);
      return { data, result: data.items.length };
    })
  ));
  const items = (await store.loadExchange()).items;
  assert.equal(items.length, N, `every concurrent write must survive (expected ${N}, got ${items.length})`);
  assert.deepEqual([...items].sort((a, b) => a - b), Array.from({ length: N }, (_, i) => i));
});

test("withExchange leaves the row unchanged when the mutator throws", async () => {
  await store.saveExchange({ keep: "yes" });
  await assert.rejects(() => store.withExchange(async () => { throw new Error("boom"); }), /boom/);
  assert.deepEqual(await store.loadExchange(), { keep: "yes" }); // no partial write
});

test("withExchange keeps serialising after a caller throws (chain not broken)", async () => {
  await store.saveExchange({ n: 0 });
  await assert.rejects(() => store.withExchange(async () => { throw new Error("x"); }));
  const r = await store.withExchange(async (data) => ({ data: { n: (data.n || 0) + 1 }, result: "ok" }));
  assert.equal(r, "ok");
  assert.equal((await store.loadExchange()).n, 1);
});
