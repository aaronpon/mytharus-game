// Regression tests for the 2026-07-01 security fixes that are unit-testable (pure functions + store).
// The handler-level fixes (teleport-on-join, move cap, escrow ordering, bond TOCTOU, friend/DM
// sanitize) are covered by the Colyseus integration tests in security.it.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.MYTHARUS_DB = "/tmp/mytharus-security-test.db";
const store = await import("./store.js");
const ge = await import("./exchange.js");
store._reset();

const BIG = 5_000_000_000; // > 2^31 (2,147,483,648): the old `| 0` wrapped this negative

test("coins above 2^31 survive a DB round-trip (no 32-bit truncation)", async () => {
  await store.saveAccount("whale", BIG, { items: {} });
  const a = await store.getAccount("whale");
  assert.equal(a.coins, BIG); // was: wrapped to -294967296, then clamped to 0 on next save = balance destroyed
});

test("GE collection-box reads don't truncate a large balance", () => {
  const x = ge.createExchange();
  x.boxes["whale"] = { coins: BIG, items: {} };
  assert.equal(ge.boxValue(x, "whale"), true);
  assert.equal(ge.viewMine(x, "whale").box.coins, BIG);
  const acct = { coins: 0, inv: { items: {} } };
  const got = ge.collect(x, acct, "whale");
  assert.equal(got.coins, BIG);
  assert.equal(acct.coins, BIG);
});

test("GE placeOffer lets a whale (coins > 2^31) place an affordable buy", () => {
  const x = ge.createExchange();
  const acct = { coins: BIG, inv: { items: {} } };
  const r = ge.placeOffer(x, acct, "whale", "Whale", { side: "buy", item: "wood", qty: 100, price: 1000 }, Date.now());
  assert.ok(r.ok, `expected the buy to place; got ${JSON.stringify(r)}`); // was: (acct.coins|0) wrapped negative -> "coins" error
  assert.equal(acct.coins, BIG - 100 * 1000);
});
