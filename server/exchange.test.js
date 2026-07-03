// Grand Exchange engine tests — matching, escrow, collection boxes, buy limits, self-trade
// rejection, and the CONSERVATION invariant (a trade only moves value; never mints).
process.env.MYTHARUS_DB = "/tmp/mytharus-exchange-test.db"; // MUST set before store loads — store._reset() wipes the DB at DB_PATH; this was MISSING and wiped the LIVE DB on every npm test run
import { test } from "node:test";
import assert from "node:assert/strict";
import * as ge from "./exchange.js";
import * as econ from "./economy.js";
const store = await import("./store.js"); // dynamic import AFTER the env is set (static import would bind to the default/live DB path)

// fresh account WITHOUT ensureEcon resetting coins to STARTING (set __init first, then coins)
const acct = (coins = 100000, items = {}) => {
  const a = econ.ensureEcon({ name: "x", coins: 0, inv: { __init: true } });
  a.coins = coins;
  for (const k in items) a.inv.items[k] = items[k];
  return a;
};
const X = () => ge.createExchange();
const now = 1_000_000;

test("sell escrows items; buy escrows coins", () => {
  const x = X();
  const s = acct(0, { wood: 10 });
  assert.equal(ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 10, price: 5 }, now).ok, true);
  assert.equal(s.inv.items.wood, 0, "10 wood escrowed out of the seller");
  const b = acct(1000);
  assert.equal(ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 4, price: 5 }, now + 1).ok, true);
  assert.equal(b.coins, 980, "4*5 coins escrowed out of the buyer");
});

test("buy crosses a resting sell -> fills at the RESTING price into collection boxes", () => {
  const x = X();
  const s = acct(0, { wood: 10 });
  ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 10, price: 5 }, now);
  const b = acct(1000);
  const r = ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 4, price: 5 }, now + 1);
  assert.equal(r.filled, 4);
  assert.equal(x.boxes["b"].items.wood, 4, "buyer's box gets the goods");
  assert.equal(x.boxes["s"].coins, 20, "seller's box gets the coins");
  assert.equal(x.orders.find((o) => o.acct === "s").remaining, 6, "resting sell partially filled");
});

test("buyer is refunded the price improvement (clear at the older/resting price)", () => {
  const x = X();
  const s = acct(0, { wood: 5 });
  ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 5, price: 4 }, now); // resting sell @4
  const b = acct(1000);
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 1, price: 6 }, now + 1); // willing to pay 6
  assert.equal(x.boxes["s"].coins, 4, "seller gets the clearing (resting) price");
  assert.equal(x.boxes["b"].coins, 2, "buyer refunded (6-4) on the improvement");
  assert.equal(x.boxes["b"].items.wood, 1);
});

test("partial fill leaves the remainder resting with escrow held", () => {
  const x = X();
  const s = acct(0, { wood: 3 });
  ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 3, price: 5 }, now);
  const b = acct(1000);
  const r = ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 10, price: 5 }, now + 1);
  assert.equal(r.filled, 3, "only 3 available");
  const rest = x.orders.find((o) => o.acct === "b");
  assert.equal(rest.remaining, 7, "7 still wanted, resting");
  assert.equal(b.coins, 1000 - 50, "all 50 escrowed (10*5); 3 cleared, 35 still held for the resting 7");
});

test("self-trade is rejected (same account both sides does not match)", () => {
  const x = X();
  const a = acct(1000, { wood: 10 });
  ge.placeOffer(x, a, "me", "Me", { side: "sell", item: "wood", qty: 5, price: 5 }, now);
  const r = ge.placeOffer(x, a, "me", "Me", { side: "buy", item: "wood", qty: 5, price: 5 }, now + 1);
  assert.equal(r.filled, 0, "cannot fill against your own order");
  assert.equal(x.orders.length, 2, "both rest");
});

test("cancel refunds the unmatched escrow (coins for buy, items for sell)", () => {
  const x = X();
  const s = acct(0, { wood: 10 });
  const so = ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 10, price: 5 }, now).order;
  ge.cancelOffer(x, s, "s", so.id);
  assert.equal(s.inv.items.wood, 10, "items refunded");
  const b = acct(1000);
  const bo = ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 4, price: 5 }, now).order;
  ge.cancelOffer(x, b, "b", bo.id);
  assert.equal(b.coins, 1000, "coins refunded");
});

test("only the owner can cancel an offer", () => {
  const x = X();
  const s = acct(0, { wood: 5 });
  const so = ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 5, price: 5 }, now).order;
  const other = acct(0);
  assert.equal(ge.cancelOffer(x, other, "other", so.id).error, "not_owner");
});

test("collection box accrues and collect() moves it to the account", () => {
  const x = X();
  const s = acct(0, { wood: 4 });
  ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 4, price: 5 }, now);
  const b = acct(1000);
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 4, price: 5 }, now + 1);
  const cb = ge.collect(x, b, "b");
  assert.equal(cb.items.wood, 4); assert.equal(b.inv.items.wood, 4);
  const cs = ge.collect(x, s, "s");
  assert.equal(cs.coins, 20); assert.equal(s.coins, 20);
  assert.equal(x.boxes["b"], undefined, "box cleared after collect");
});

test("CONSERVATION: coins + items are conserved across a full trade", () => {
  const x = X();
  const s = acct(0, { wood: 10 });
  const b = acct(1000);
  const total0 = { coins: s.coins + b.coins, wood: (s.inv.items.wood || 0) + (b.inv.items.wood || 0) };
  ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: 10, price: 7 }, now);
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 10, price: 9 }, now + 1);
  ge.collect(x, s, "s"); ge.collect(x, b, "b");
  const total1 = { coins: s.coins + b.coins, wood: (s.inv.items.wood || 0) + (b.inv.items.wood || 0) };
  assert.equal(total1.coins, total0.coins, "no coins minted or destroyed");
  assert.equal(total1.wood, total0.wood, "no items minted or destroyed");
  assert.equal(b.inv.items.wood, 10, "buyer got the goods");
  assert.equal(s.coins, 70, "seller paid at the resting price (7)");
  assert.equal(b.coins, 1000 - 70, "buyer paid 70, refunded the (9-7) improvement");
});

test("buy-limit caps acquisition per item per window", () => {
  const x = X();
  const lim = ge.GE_BUY_LIMIT;
  const s = acct(0, { wood: lim + 100 });
  ge.placeOffer(x, s, "s", "S", { side: "sell", item: "wood", qty: lim + 100, price: 1 }, now);
  const b = acct(10_000_000);
  ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: lim + 100, price: 1 }, now + 1);
  assert.equal((x.boxes["b"].items.wood || 0), lim, "buyer can acquire at most the window limit");
});

test("bond is GE-tradeable", () => {
  assert.equal(ge.geTradeable("bond"), true);
  const x = X();
  const s = acct(0, { bond: 3 });
  assert.equal(ge.placeOffer(x, s, "s", "S", { side: "sell", item: "bond", qty: 3, price: 1000 }, now).ok, true);
  assert.equal(s.inv.items.bond, 0, "bonds escrowed");
});

test("the 6 new mob-drop items are GE-tradeable", () => {
  for (const id of ["silk", "pelt", "venom", "ember", "ankh", "obsidian"]) {
    assert.equal(ge.geTradeable(id), true, `${id} trades on the GE`);
  }
  const x = X();
  const s = acct(0, { ankh: 1 });
  assert.equal(ge.placeOffer(x, s, "s", "S", { side: "sell", item: "ankh", qty: 1, price: 5000 }, now).ok, true, "a boss trophy can be listed");
  assert.equal(s.inv.items.ankh, 0, "trophy escrowed");
});

test("rejects untradeable / bad qty / bad price", () => {
  const x = X();
  const a = acct(1000, { wood: 5 });
  assert.equal(ge.placeOffer(x, a, "a", "A", { side: "buy", item: "nonsense", qty: 1, price: 1 }, now).error, "untradeable");
  assert.equal(ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 0, price: 1 }, now).error, "qty");
  assert.equal(ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 1, price: 0 }, now).error, "price");
  assert.equal(ge.placeOffer(x, a, "a", "A", { side: "buy", item: "wood", qty: 1, price: -5 }, now).error, "price");
});

test("buy with insufficient coins is rejected (no escrow)", () => {
  const x = X();
  const b = acct(10);
  assert.equal(ge.placeOffer(x, b, "b", "B", { side: "buy", item: "wood", qty: 5, price: 5 }, now).error, "coins");
  assert.equal(b.coins, 10, "no coins taken on a rejected offer");
});

// ---- admin Bond-mint audit (append-only) — the supply lever's accounting ----
test("bond mint audit: log + per-window sum", async () => {
  store._reset();
  await store.logBondMint("admin", "alice", 100, 10_000);
  await store.logBondMint("admin", "bob", 250, 20_000);
  assert.equal(await store.bondMintedSince(0), 350, "all mints summed");
  assert.equal(await store.bondMintedSince(15_000), 250, "only mints at/after the cutoff");
  const rows = await store.listBondMints(10);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].target, "bob", "most-recent first");
  store._reset();
});
