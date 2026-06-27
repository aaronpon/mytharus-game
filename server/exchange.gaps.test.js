// Grand Exchange engine — ADVERSARIAL + edge-case suites (gaps beyond exchange.test.js):
// open-offer cap, price-time priority, multi-fill, buy-limit WINDOW reset, migrateMarket,
// serialize round-trip, a 200-op STRESS conservation check, and exploit attempts.
// Pure engine (imports ONLY exchange.js + economy.js — NO store, so no DB / no wipe risk).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as ge from "./exchange.js";
import * as econ from "./economy.js";

// fresh account WITHOUT ensureEcon resetting coins to STARTING (set __init first, then coins)
const acct = (coins = 100000, items = {}) => {
  const a = econ.ensureEcon({ name: "x", coins: 0, inv: { __init: true } });
  a.coins = coins;
  for (const k in items) a.inv.items[k] = items[k];
  return a;
};
const X = () => ge.createExchange();
const now = 1_000_000;

test("GE_MAX_OPEN_PER_ACCT: the (cap+1)th open offer is rejected; cancelling frees a slot", () => {
  const x = X();
  const b = acct(100000);
  const ids = [];
  for (let i = 0; i < ge.GE_MAX_OPEN_PER_ACCT; i++) {
    const r = ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 1, price: 1 }, now + i);
    assert.equal(r.ok, true, `offer ${i + 1} accepted`);
    ids.push(r.order.id);
  }
  const over = ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 1, price: 99 }, now + 99);
  assert.equal(over.error, "too_many", "one past the cap is rejected");
  assert.equal(b.coins, 100000 - ge.GE_MAX_OPEN_PER_ACCT, "rejected offer escrowed nothing");
  ge.cancelOffer(x, b, "b", ids[0]);
  const after = ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 1, price: 7 }, now + 100);
  assert.equal(after.ok, true, "a slot freed up -> accepted");
});

test("price-time priority: cheapest sell fills first, then OLDEST (FIFO) at equal price", () => {
  const x = X();
  const s1 = acct(0, { wood: 1 }); ge.placeOffer(x, s1, "s1", "S1", { side: "sell", item: "wood", qty: 1, price: 5 }, now);     // @5 oldest
  const s2 = acct(0, { wood: 1 }); ge.placeOffer(x, s2, "s2", "S2", { side: "sell", item: "wood", qty: 1, price: 3 }, now + 1); // @3 cheapest
  const s3 = acct(0, { wood: 1 }); ge.placeOffer(x, s3, "s3", "S3", { side: "sell", item: "wood", qty: 1, price: 5 }, now + 2); // @5 newer
  const b = acct(100000);
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 1, price: 5 }, now + 10);
  assert.equal(x.boxes["s2"].coins, 3, "cheapest (@3) filled first");
  assert.equal(x.boxes["s1"], undefined, "neither @5 touched yet");
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 1, price: 5 }, now + 11);
  assert.equal(x.boxes["s1"].coins, 5, "OLDER @5 filled before newer @5 (FIFO)");
  assert.equal(x.boxes["s3"], undefined, "newer @5 still resting");
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 1, price: 5 }, now + 12);
  assert.equal(x.boxes["s3"].coins, 5, "newer @5 filled last");
});

test("one buy crosses MULTIPLE resting sells (multi-fill: per-fill clear + improvement refund)", () => {
  const x = X();
  const s1 = acct(0, { wood: 5 }); ge.placeOffer(x, s1, "s1", "S1", { side: "sell", item: "wood", qty: 5, price: 4 }, now);
  const s2 = acct(0, { wood: 5 }); ge.placeOffer(x, s2, "s2", "S2", { side: "sell", item: "wood", qty: 5, price: 6 }, now + 1);
  const b = acct(100000);
  const r = ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 8, price: 6 }, now + 2);
  assert.equal(r.filled, 8, "8 filled across the two sells");
  assert.equal(x.boxes["s1"].coins, 20, "s1: 5 @4");
  assert.equal(x.boxes["s2"].coins, 18, "s2: 3 @6");
  assert.equal(x.boxes["b"].items.wood, 8, "buyer got 8 wood");
  assert.equal(x.boxes["b"].coins, 10, "buyer refunded (6-4)*5 on the cheaper fill");
  assert.equal(20 + 18 + 10, 8 * 6, "escrow (48) conserved: seller coins + buyer refund");
});

test("buy-limit WINDOW resets after GE_BUY_WINDOW_MS", () => {
  const x = X();
  const lim = ge.GE_BUY_LIMIT;
  const s = acct(0, { wood: lim * 3 });
  ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: lim * 3, price: 1 }, now);
  const b = acct(100_000_000);
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: lim, price: 1 }, now);            // fills the window allowance
  assert.equal(x.boxes["b"].items.wood, lim, "acquired up to the limit");
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 100, price: 1 }, now + ge.GE_BUY_WINDOW_MS - 1);
  assert.equal(x.boxes["b"].items.wood, lim, "just inside the window: still capped (no more acquired)");
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 100, price: 1 }, now + ge.GE_BUY_WINDOW_MS);
  assert.equal(x.boxes["b"].items.wood, lim + 100, "window elapsed -> fresh allowance, can buy again");
});

test("migrateMarket folds legacy listings into GE sell offers (no re-escrow; once only)", () => {
  const x = X();
  const market = { listings: [
    { item: "wood", seller: "sx", name: "Sx", qty: 5, price: 10 },
    { item: "stone", seller: "sy", name: "Sy", qty: 3, price: 20 },
    { item: "nonsense", seller: "sz", name: "Sz", qty: 1, price: 1 }, // untradeable -> skipped
  ] };
  const n = ge.migrateMarket(x, market, now);
  assert.equal(n, 2, "two tradeable listings migrated (untradeable skipped)");
  assert.equal(market.listings.length, 0, "old market emptied");
  const wood = x.orders.find((o) => o.item === "wood");
  assert.equal(wood.side, "sell"); assert.equal(wood.acct, "sx");
  assert.equal(wood.qty, 5); assert.equal(wood.remaining, 5); assert.equal(wood.price, 10);
  assert.equal(ge.migrateMarket(x, { listings: [{ item: "wood", seller: "s2", qty: 1, price: 1 }] }, now), 0, "migrated flag blocks a second migration");
});

test("serialize round-trip rebuilds an identical exchange (persistence integrity)", () => {
  const x = X();
  const s = acct(0, { wood: 10 }); ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 10, price: 5 }, now);
  const b = acct(1000); ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 4, price: 6 }, now + 1); // partial fill -> boxes + buy-window + a trade
  const r = acct(1000); ge.placeOffer(x, r, "r", "R", { side: "buy", item: "stone", qty: 2, price: 3 }, now + 2); // a resting buy
  const snap = ge.serialize(x);
  const x2 = ge.createExchange(snap);
  assert.deepEqual(ge.serialize(x2), snap, "serialize -> createExchange -> serialize is byte-identical");
});

test("STRESS: coins + every item conserved across 200 randomized ops (deterministic)", () => {
  const x = X();
  const A = ["a", "b", "c", "d"];
  const accts = {};
  for (const k of A) accts[k] = acct(50000, { wood: 500, stone: 500 });
  const items = ["wood", "stone"];
  let seed = 987654321; // deterministic LCG (no Math.random -> reproducible)
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

  // TOTAL value = accounts + collection boxes + escrow still locked in OPEN orders
  const total = () => {
    const t = { coins: 0, wood: 0, stone: 0 };
    for (const k of A) { t.coins += accts[k].coins; t.wood += accts[k].inv.items.wood || 0; t.stone += accts[k].inv.items.stone || 0; }
    for (const k in x.boxes) { t.coins += x.boxes[k].coins | 0; t.wood += x.boxes[k].items.wood || 0; t.stone += x.boxes[k].items.stone || 0; }
    for (const o of x.orders) { if (o.side === "buy") t.coins += o.remaining * o.price; else t[o.item] += o.remaining; }
    return t;
  };
  const start = total();
  let t = now;
  for (let i = 0; i < 200; i++) {
    t += 1000;
    const k = pick(A), a = accts[k], item = pick(items), action = Math.floor(rnd() * 4);
    if (action === 0) ge.placeOffer(x, a, k, k.toUpperCase(), { side: "buy", item, qty: 1 + Math.floor(rnd() * 20), price: 1 + Math.floor(rnd() * 10) }, t);
    else if (action === 1) ge.placeOffer(x, a, k, k.toUpperCase(), { side: "sell", item, qty: 1 + Math.floor(rnd() * 20), price: 1 + Math.floor(rnd() * 10) }, t);
    else if (action === 2) { const mine = x.orders.filter((o) => o.acct === k); if (mine.length) ge.cancelOffer(x, a, k, pick(mine).id); }
    else ge.collect(x, a, k);
    const cur = total();
    assert.equal(cur.coins, start.coins, `coins conserved after op ${i}`);
    assert.equal(cur.wood, start.wood, `wood conserved after op ${i}`);
    assert.equal(cur.stone, start.stone, `stone conserved after op ${i}`);
  }
  // drain every box -> still conserved
  for (const k of A) ge.collect(x, accts[k], k);
  const end = total();
  assert.equal(end.coins, start.coins); assert.equal(end.wood, start.wood); assert.equal(end.stone, start.stone);
});

test("exploit attempts: bad inputs rejected with NO escrow leak; no double-refund; empty collect is safe", () => {
  const x = X();
  const b = acct(1000, { wood: 5 });
  const coins0 = b.coins, wood0 = b.inv.items.wood;
  for (const bad of [
    { side: "buy", item: "wood", qty: 0, price: 5 },
    { side: "buy", item: "wood", qty: -5, price: 5 },
    { side: "buy", item: "wood", qty: NaN, price: 5 },
    { side: "buy", item: "wood", qty: 5, price: 0 },
    { side: "buy", item: "wood", qty: 5, price: -1 },
    { side: "buy", item: "wood", qty: Infinity, price: 5 },   // clamps to GE_MAX_QTY -> cost > coins -> "coins"
    { side: "buy", item: "wood", qty: 1, price: Infinity },   // clamps to GE_MAX_PRICE -> cost > coins -> "coins"
    { side: "buy", item: "wood", qty: 999999, price: 5 },     // over GE_MAX_QTY -> clamps -> cost > coins -> "coins"
    { side: "sell", item: "wood", qty: 0, price: 5 },
    { side: "buy", item: "nonsense", qty: 1, price: 1 },
  ]) {
    const r = ge.placeOffer(x, b, "b", "B", bad, now);
    assert.ok(r.error, `rejected: ${JSON.stringify(bad)}`);
  }
  assert.equal(b.coins, coins0, "no coins escrowed on ANY rejected offer");
  assert.equal(b.inv.items.wood, wood0, "no items escrowed on ANY rejected offer");

  const empty = ge.collect(x, b, "b");
  assert.equal(empty.coins, 0); assert.deepEqual(empty.items, {}); // empty box -> no-op, no crash

  assert.equal(ge.cancelOffer(x, b, "b", 99999).error, "not_found", "cancel a non-existent offer");

  // cancel an already-FILLED offer -> not_found, no double refund
  const s = acct(0, { wood: 3 }); ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 3, price: 5 }, now);
  const buy = ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 3, price: 5 }, now + 1); // fully fills -> order gone
  const coinsAfterFill = b.coins;
  assert.equal(ge.cancelOffer(x, b, "b", buy.order.id).error, "not_found", "the filled order is gone");
  assert.equal(b.coins, coinsAfterFill, "no double refund from cancelling a filled order");
});
