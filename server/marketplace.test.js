// Marketplace integration tests — drive real clients through the live Colyseus room and
// assert the player market is server-authoritative and exploit-resistant. Complements the
// unit tests in market.test.js and the two cases in index.test.js. Cases mirror the
// security audit: coin conservation, escrow, price/qty tampering, cross-shard trades.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-market-it-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset();
__resetForTests();

const PORT = 2611, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (name, opts = {}) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), ...opts });
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

// drive an authed client and track its latest econ snapshot + market view
async function player(name, opts) {
  const r = await join(name, opts);
  const st = { econ: null, market: [], errors: [], notes: [] };
  r.onMessage("econ", (s) => { st.econ = s; });
  r.onMessage("market", (m) => { st.market = m.listings || []; });
  r.onMessage("market_error", (m) => st.errors.push(m.error));
  r.onMessage("market_note", (m) => st.notes.push(m));
  await wait(300);
  return { r, st };
}
const coins = (r) => { let c; r.state.players.forEach((p, id) => { if (id === r.sessionId) c = p.coins; }); return c; };
async function gather(r, kind, n) { for (let i = 0; i < n; i++) { r.send("econ_gather", { kind }); await wait(300); } } // past 250ms cooldown
const MKT = 460; // wait long enough to cover the ~250ms market-broadcast debounce

test("full trade: list escrows goods, buy moves coins+items, coins are conserved (not minted)", async () => {
  const A = await player("MkSeller"), B = await player("MkBuyer");
  await gather(A.r, "wood", 4); // 8 wood
  assert.ok(A.st.econ.items.wood >= 8, "seller owns wood server-side");

  const totalBefore = coins(A.r) + coins(B.r);
  A.r.send("market_list", { item: "wood", qty: 6, price: 15 });
  await wait(MKT);
  assert.equal(A.st.econ.items.wood, 2, "6 wood escrowed out of seller inventory");
  const lst = A.st.market.find((l) => l.name === "MkSeller" && l.item === "wood");
  assert.ok(lst, "listing is visible to everyone");

  B.r.send("market_buy", { id: lst.id, qty: 4 }); // 4 * 15 = 60
  await wait(MKT);
  assert.equal(coins(B.r), 500 - 60, "buyer debited exactly qty*price");
  assert.equal(coins(A.r), 500 + 60, "seller credited the same amount");
  assert.equal(totalBefore, coins(A.r) + coins(B.r), "coins conserved — none minted or destroyed");
  assert.equal(B.st.econ.items.wood, 4, "buyer received the goods server-side");
  const after = A.st.market.find((l) => l.id === lst.id);
  assert.equal(after && after.qty, 2, "listing quantity decremented by the amount bought");
  await A.r.leave(); await B.r.leave();
});

test("escrow: cannot list goods you don't own, and cannot list more than you hold", async () => {
  const A = await player("MkEscrow");
  A.r.send("market_list", { item: "coal", qty: 3, price: 50 }); // owns no coal
  await wait(MKT);
  assert.ok(A.st.errors.includes("no_items"), "listing unowned goods refused");
  assert.equal(A.st.market.filter((l) => l.name === "MkEscrow").length, 0, "no phantom listing");

  await gather(A.r, "wood", 2); // 4 wood
  A.r.send("market_list", { item: "wood", qty: 999, price: 5 }); // more than owned
  await wait(MKT);
  assert.ok(A.st.errors.includes("no_items"), "listing more than held is refused");
  assert.equal(A.st.econ.items.wood, 4, "inventory untouched after the failed over-list");
  await A.r.leave();
});

test("buyer cannot dictate price or dupe via tampered qty (server clamps both)", async () => {
  const A = await player("MkPrice"), B = await player("MkPriceB");
  await gather(A.r, "stone", 3); // 6 stone
  A.r.send("market_list", { item: "stone", qty: 5, price: 30 });
  await wait(MKT);
  const lst = A.st.market.find((l) => l.name === "MkPrice");
  assert.ok(lst, "listing created"); assert.equal(lst.price, 30);

  // market_buy has no price field — buyer always pays the LISTING price. A crafted price is ignored.
  B.r.send("market_buy", { id: lst.id, qty: 2, price: 1 });
  await wait(MKT);
  assert.equal(coins(B.r), 500 - 60, "charged 2*30 (listing price), the crafted price:1 was ignored");

  // qty beyond what's listed is clamped to the remaining quantity, not an overflow/dupe
  B.r.send("market_buy", { id: lst.id, qty: 99999 });
  await wait(MKT);
  assert.equal(B.st.econ.items.stone, 5, "got the full 5 listed (3 remaining clamped), not 99999");
  assert.equal(coins(B.r), 500 - 60 - 90, "charged only for the 3 actually bought");
  await A.r.leave(); await B.r.leave();
});

test("list quantity/price are clamped against negative / NaN / overflow inputs", async () => {
  const A = await player("MkClamp");
  await gather(A.r, "wood", 3); // 6 wood
  A.r.send("market_list", { item: "wood", qty: -5, price: 10 });   // negative qty
  await wait(MKT);
  A.r.send("market_list", { item: "wood", qty: 2, price: -100 });  // negative price
  await wait(MKT);
  A.r.send("market_list", { item: "wood", qty: 1e308, price: 1e308 }); // overflow
  await wait(MKT);
  for (const l of A.st.market.filter((l) => l.name === "MkClamp")) {
    assert.ok(Number.isInteger(l.qty) && l.qty >= 1, `listing qty is a sane positive int (${l.qty})`);
    assert.ok(Number.isInteger(l.price) && l.price >= 0 && l.price <= 10_000_000, `listing price clamped (${l.price})`);
  }
  assert.ok((A.st.econ.items.wood || 0) >= 0, "inventory never went negative");
  await A.r.leave();
});

test("self-buy, overspend, and foreign-cancel are all refused", async () => {
  const A = await player("MkGuard"), B = await player("MkGuardB");
  await gather(A.r, "stone", 2); // 4 stone
  A.r.send("market_list", { item: "stone", qty: 1, price: 9_000_000 });
  await wait(MKT);
  const lst = A.st.market.find((l) => l.name === "MkGuard");
  assert.ok(lst, "expensive listing created");

  A.r.send("market_buy", { id: lst.id, qty: 1 }); // can't buy own listing
  B.r.send("market_buy", { id: lst.id, qty: 1 }); // only has 500 coins
  B.r.send("market_cancel", { id: lst.id });       // not the owner
  await wait(MKT);
  assert.ok(A.st.errors.includes("self"), "self-buy refused");
  assert.ok(B.st.errors.includes("coins"), "overspend refused");
  assert.ok(B.st.errors.includes("not_owner"), "foreign cancel refused");
  assert.equal(coins(A.r), 500, "no coins moved");
  assert.equal(coins(B.r), 500, "no coins moved");
  await A.r.leave(); await B.r.leave();
});

test("cancel returns the exact escrowed remainder; double-cancel is refused", async () => {
  const A = await player("MkCancel"), B = await player("MkCancelB");
  await gather(A.r, "wood", 4); // 8 wood
  A.r.send("market_list", { item: "wood", qty: 8, price: 10 });
  await wait(MKT);
  assert.equal(A.st.econ.items.wood, 0, "all 8 escrowed");
  const lst = A.st.market.find((l) => l.name === "MkCancel");

  B.r.send("market_buy", { id: lst.id, qty: 3 });
  await wait(MKT);
  A.r.send("market_cancel", { id: lst.id });
  await wait(MKT);
  assert.equal(A.st.econ.items.wood, 5, "cancel refunded exactly the 5 unsold (not the original 8)");

  A.r.errors = []; A.r.send("market_cancel", { id: lst.id }); // already gone
  await wait(MKT);
  assert.ok(A.st.errors.includes("not_found") || A.st.errors.includes("not_owner"), "double-cancel refused (no second refund)");
  assert.equal(A.st.econ.items.wood, 5, "no phantom second refund");
  await A.r.leave(); await B.r.leave();
});

test("cross-shard: a seller on another map is still credited when their listing sells", async () => {
  const A = await player("MkFar", { map: "1_0" });   // seller in the Wilderness
  const B = await player("MkNear", { map: "1_1" });  // buyer in Town
  await gather(A.r, "wood", 3); // 6 wood
  A.r.send("market_list", { item: "wood", qty: 4, price: 25 });
  await wait(MKT);
  const lst = B.st.market.find((l) => l.name === "MkFar"); // buyer sees the global market
  assert.ok(lst, "listing from another realm is visible globally");

  B.r.send("market_buy", { id: lst.id, qty: 2 }); // 50
  await wait(MKT);
  assert.equal(coins(B.r), 500 - 50, "buyer charged");
  assert.equal(coins(A.r), 500 + 50, "seller credited across realms");
  assert.equal(B.st.econ.items.wood, 2, "buyer got the goods");
  await A.r.leave(); await B.r.leave();
});
