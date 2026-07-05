// Adversarial regression tests for the GLOBAL (cross-world) Grand Exchange, added 2026-07-05.
// The GE moved from a per-world in-memory book to one shared DB row mutated through
// store.withExchange (row-locked read-modify-write). These tests attack the properties that
// change relies on: (1) withExchange must serialise concurrent mutators with NO lost update —
// the whole cross-world design is unsound without it; (2) an offer placed via one transaction
// must match + settle when a second, independent transaction reads the same row (the "two
// worlds share one book" path); (3) the engine must reject malformed input and never mint value
// on double-collect, cancel, or self-trade. They run on the SQLite backend, whose single
// exchange row has exactly the shared-row semantics every world sees in production.
process.env.MYTHARUS_DB = "/tmp/mytharus-exchange-global-test.db"; // set BEFORE store import (store._reset wipes DB_PATH — must not be the live DB)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as ge from "./exchange.js";
import * as econ from "./economy.js";
const store = await import("./store.js");

const acct = (coins = 100000, items = {}) => {
  const a = econ.ensureEcon({ name: "x", coins: 0, inv: { __init: true } });
  a.coins = coins;
  for (const k in items) a.inv.items[k] = items[k];
  return a;
};
// mutate the shared exchange row exactly like the server's runOnExchange: build a fresh book
// from the row-locked DB copy, apply op, persist the serialised result.
const onRow = (op) => store.withExchange(async (data) => {
  const x = ge.createExchange(data);
  const result = op(x);
  return { data: ge.serialize(x), result };
});

test("withExchange serialises concurrent mutators — NO lost update (the cross-world invariant)", async () => {
  store._reset();
  const N = 60;
  // 60 appenders fired at once, each yielding the event loop BETWEEN read and write — the classic
  // read-modify-write race. If withExchange didn't serialise, later writers would clobber earlier
  // ones and the final row would hold far fewer than N orders.
  await Promise.all(Array.from({ length: N }, (_, i) =>
    store.withExchange(async (d) => {
      const orders = Array.isArray(d.orders) ? d.orders : [];
      await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 6)));
      orders.push({ id: i, side: "buy", item: "wood", acct: "z" + i, remaining: 1, price: 1, qty: 1, ts: i });
      return { data: { ...d, orders }, result: orders.length };
    })
  ));
  const final = await store.loadExchange();
  assert.equal((final.orders || []).length, N, "every concurrent append must survive (no lost update)");
});

test("cross-world: a sell placed in one transaction fills a buy placed in another, both settle from the shared row", async () => {
  store._reset();
  const seller = acct(0, { wood: 8 });
  const buyer = acct(1000);
  // "World 1" places the sell.
  const sr = await onRow((x) => ge.placeOffer(x, seller, "cw_s", "S", { side: "sell", item: "wood", qty: 8, price: 10 }, 1));
  assert.equal(sr.ok, true);
  assert.equal(seller.inv.items.wood, 0, "seller's 8 wood escrowed into the shared book");
  // "World 2" — a fully independent read of the same row — places the matching buy and fills it.
  const br = await onRow((x) => ge.placeOffer(x, buyer, "cw_b", "B", { side: "buy", item: "wood", qty: 8, price: 10 }, 2));
  assert.equal(br.filled, 8, "the buy matches the resting sell across transactions");
  assert.equal(buyer.coins, 1000 - 80, "buyer paid 8*10");
  // Either world can settle the boxes from the shared row.
  const bc = await onRow((x) => ge.collect(x, buyer, "cw_b"));
  assert.equal(bc.items.wood, 8, "buyer collects the goods");
  const sc = await onRow((x) => ge.collect(x, seller, "cw_s"));
  assert.equal(sc.coins, 80, "seller collects the coins");
  assert.equal(buyer.inv.items.wood, 8, "goods actually landed on the buyer account");
});

test("cross-world conservation: value is only moved, never minted, across the transactional path", async () => {
  store._reset();
  const seller = acct(500, { wood: 20 });
  const buyer = acct(5000, {});
  const before = seller.coins + buyer.coins + (seller.inv.items.wood | 0) * 0 /* wood is not coins; track goods separately */;
  const goodsBefore = (seller.inv.items.wood | 0) + (buyer.inv.items.wood | 0);
  const coinsBefore = seller.coins + buyer.coins;
  await onRow((x) => ge.placeOffer(x, seller, "cs", "S", { side: "sell", item: "wood", qty: 20, price: 7 }, 1));
  await onRow((x) => ge.placeOffer(x, buyer, "cb", "B", { side: "buy", item: "wood", qty: 20, price: 7 }, 2));
  await onRow((x) => ge.collect(x, seller, "cs"));
  await onRow((x) => ge.collect(x, buyer, "cb"));
  const coinsAfter = seller.coins + buyer.coins;
  const goodsAfter = (seller.inv.items.wood | 0) + (buyer.inv.items.wood | 0);
  assert.equal(coinsAfter, coinsBefore, "total coins conserved (trade moves, never mints)");
  assert.equal(goodsAfter, goodsBefore, "total goods conserved");
  assert.equal(buyer.inv.items.wood | 0, 20, "buyer ends with the wood");
  assert.equal(seller.coins, 500 + 140, "seller ends with the sale proceeds");
  void before;
});

test("malformed offers are rejected without moving escrow", async () => {
  store._reset();
  const a = acct(1000, { wood: 10 });
  await onRow((x) => {
    assert.equal(ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: -5, price: 10 }, 1).error, "qty");
    assert.equal(ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 5, price: -10 }, 1).error, "price");
    assert.equal(ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 0, price: 10 }, 1).error, "qty");
    assert.equal(ge.placeOffer(x, a, "a", "A", { side: "sideways", item: "wood", qty: 5, price: 10 }, 1).error, "side");
    assert.equal(ge.placeOffer(x, a, "a", "A", { side: "buy", item: "not_a_real_item", qty: 5, price: 10 }, 1).error, "untradeable");
    return {};
  });
  assert.equal(a.coins, 1000, "no coins escrowed by any rejected buy");
  assert.equal(a.inv.items.wood, 10, "no items escrowed by any rejected sell");
});

test("a fractional qty is floored, not accepted whole (escrow matches the floored qty)", async () => {
  store._reset();
  const a = acct(1000);
  const r = await onRow((x) => ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 2.9, price: 10 }, 1));
  assert.equal(r.ok, true);
  assert.equal(a.coins, 1000 - 2 * 10, "2.9 floored to 2 -> only 20 escrowed (no fractional/overspend)");
});

test("a buy you can't afford is rejected and escrows nothing", async () => {
  store._reset();
  const a = acct(50);
  const r = await onRow((x) => ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 100, price: 100 }, 1));
  assert.equal(r.error, "coins");
  assert.equal(a.coins, 50, "balance untouched by the rejected buy");
});

test("double-collect can't dupe: the second collect yields nothing", async () => {
  store._reset();
  const seller = acct(0, { wood: 10 });
  const buyer = acct(1000);
  await onRow((x) => ge.placeOffer(x, seller, "s", "S", { side: "sell", item: "wood", qty: 10, price: 5 }, 1));
  await onRow((x) => ge.placeOffer(x, buyer, "b", "B", { side: "buy", item: "wood", qty: 10, price: 5 }, 2));
  const c1 = await onRow((x) => ge.collect(x, buyer, "b"));
  const c2 = await onRow((x) => ge.collect(x, buyer, "b"));
  assert.equal(c1.items.wood, 10, "first collect delivers the goods");
  assert.equal(c2.items.wood || 0, 0, "second collect delivers nothing (box already cleared)");
  assert.equal(buyer.inv.items.wood, 10, "buyer holds exactly one copy of the goods");
});

test("cancel refunds exactly the UNMATCHED escrow — no over-refund after a partial fill", async () => {
  store._reset();
  const buyer = acct(1000);
  const seller = acct(0, { wood: 4 });
  // buyer wants 10 @5 (escrows 50); seller fills 4 -> 6 remain open (30 escrow).
  await onRow((x) => ge.placeOffer(x, buyer, "b", "B", { side: "buy", item: "wood", qty: 10, price: 5 }, 1));
  const fill = await onRow((x) => ge.placeOffer(x, seller, "s", "S", { side: "sell", item: "wood", qty: 4, price: 5 }, 2));
  assert.equal(fill.filled, 4);
  assert.equal(buyer.coins, 950, "50 escrowed up front");
  // find the buyer's still-open order id from the shared row
  const row = await store.loadExchange();
  const openId = row.orders.find((o) => o.acct === "b").id;
  const cr = await onRow((x) => ge.cancelOffer(x, buyer, "b", openId));
  assert.equal(cr.ok, true);
  assert.equal(buyer.coins, 950 + 30, "refund is ONLY the 6 unmatched @5 = 30, not the whole 50");
});

test("self-trade is refused: an account cannot fill its own resting order", async () => {
  store._reset();
  const u = acct(100000, { wood: 100 });
  await onRow((x) => ge.placeOffer(x, u, "u", "U", { side: "sell", item: "wood", qty: 10, price: 5 }, 1));
  const r = await onRow((x) => ge.placeOffer(x, u, "u", "U", { side: "buy", item: "wood", qty: 10, price: 5 }, 2));
  assert.equal(r.filled, 0, "no self-match (would be a wash-trade / guide-price manipulation vector)");
});

test("open-offer cap holds across transactions (per-account anti-spam)", async () => {
  store._reset();
  const a = acct(100000);
  for (let i = 0; i < ge.GE_MAX_OPEN_PER_ACCT; i++) {
    const r = await onRow((x) => ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 1, price: 1 }, i + 1));
    assert.equal(r.ok, true, `offer ${i} within cap`);
  }
  const over = await onRow((x) => ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 1, price: 1 }, 999));
  assert.equal(over.error, "too_many", "the cap+1th open offer is rejected even though each was a separate transaction");
});
