// Lifecycle tests for the bond⇄MYTH marketplace (server/mythbond.js): escrow, the
// reserve→settle→finalize saga, bond conservation, idempotency, cancel, reservation TTL vs the
// "settling" lock, the per-buyer reservation cap, and settled pruning.
// finalize/cancel now return DELIVER intents (the handler puts bonds in the GE collection box);
// `deliver()` below simulates that box delivery so conservation can be checked.
import test from "node:test";
import assert from "node:assert/strict";
import * as mb from "./mythbond.js";

const acct = (bond) => ({ inv: { items: { bond } } });
const NOW = 1_000_000;
const P = "1000000000000000000"; // 1 MYTH (1e18 base units)
const SELLER = "0xseller", BUYER = "0xbuyer";
function deliver(r, boxes) { if (r && r.deliver) boxes[r.buyer || r.seller] = (boxes[r.buyer || r.seller] || 0) + r.qty; return r; }

test("listBond escrows the seller's bonds and creates a listing", () => {
  const b = mb.createMythBook(); const s = acct(5);
  const r = mb.listBond(b, s, SELLER, { qty: 3, priceUnits: P }, NOW);
  assert.equal(r.ok, true);
  assert.equal(s.inv.items.bond, 2, "3 bonds escrowed out of the seller");
  assert.equal(b.listings.length, 1);
  assert.equal(r.listing.priceUnits, P);
});

test("listBond validates qty/price and refuses without enough bonds (no partial take)", () => {
  const b = mb.createMythBook();
  assert.equal(mb.listBond(b, acct(5), SELLER, { qty: 0, priceUnits: P }, NOW).error, "qty");
  assert.equal(mb.listBond(b, acct(5), SELLER, { qty: 1, priceUnits: "0" }, NOW).error, "price");
  assert.equal(mb.listBond(b, acct(5), SELLER, { qty: 1, priceUnits: "1.5" }, NOW).error, "price");
  const poor = acct(1);
  assert.equal(mb.listBond(b, poor, SELLER, { qty: 2, priceUnits: P }, NOW).error, "no_bond");
  assert.equal(poor.inv.items.bond, 1, "no bonds taken on a failed list");
});

test("reserve → finalize(ok) closes the listing and delivers `qty` bonds to the BUYER's box (conserved)", () => {
  const b = mb.createMythBook(); const s = acct(3); const boxes = {};
  mb.listBond(b, s, SELLER, { qty: 3, priceUnits: P }, NOW);
  const rv = mb.reserveFill(b, BUYER, 1, NOW);
  assert.equal(rv.ok, true); assert.equal(rv.priceUnits, P); assert.equal(rv.sellerAddr, SELLER); assert.equal(rv.buyerAddr, BUYER);
  const fin = deliver(mb.finalizeFill(b, BUYER, 1, rv.tradeId, true, NOW + 1000), boxes);
  assert.equal(fin.ok, true); assert.equal(fin.deliver, true); assert.equal(fin.buyer, BUYER); assert.equal(fin.qty, 3);
  assert.equal(b.listings.length, 0, "listing closed");
  assert.equal(boxes[BUYER], 3, "3 bonds delivered to the buyer's box");
  assert.equal(s.inv.items.bond + (boxes[BUYER] || 0), 3, "bonds conserved end-to-end");
});

test("finalize is idempotent — a repeat neither re-closes nor double-delivers", () => {
  const b = mb.createMythBook(); const boxes = {};
  mb.listBond(b, acct(3), SELLER, { qty: 3, priceUnits: P }, NOW);
  const rv = mb.reserveFill(b, BUYER, 1, NOW);
  deliver(mb.finalizeFill(b, BUYER, 1, rv.tradeId, true, NOW), boxes);
  const again = deliver(mb.finalizeFill(b, BUYER, 1, rv.tradeId, true, NOW), boxes);
  assert.equal(again.already, true); assert.equal(again.deliver, false);
  assert.equal(boxes[BUYER], 3, "still only 3 — no double delivery");
});

test("finalize(ok=false) releases the reservation and delivers nothing", () => {
  const b = mb.createMythBook(); const boxes = {};
  mb.listBond(b, acct(3), SELLER, { qty: 3, priceUnits: P }, NOW);
  const rv = mb.reserveFill(b, BUYER, 1, NOW);
  const fin = deliver(mb.finalizeFill(b, BUYER, 1, rv.tradeId, false, NOW), boxes);
  assert.equal(fin.released, true); assert.equal(fin.deliver, false);
  assert.equal(boxes[BUYER], undefined, "no delivery on a failed settle");
  assert.equal(b.listings.length, 1, "listing still open");
  assert.equal(mb.reserveFill(b, "0xother", 1, NOW).ok, true, "reservable again");
});

test("reserve rejects self-buy and a second concurrent buyer (busy)", () => {
  const b = mb.createMythBook();
  mb.listBond(b, acct(3), SELLER, { qty: 3, priceUnits: P }, NOW);
  assert.equal(mb.reserveFill(b, SELLER, 1, NOW).error, "self");
  assert.equal(mb.reserveFill(b, BUYER, 1, NOW).ok, true);
  assert.equal(mb.reserveFill(b, "0xother", 1, NOW).error, "busy");
});

test("a PRE-settlement reservation frees after the TTL, but a SETTLING one NEVER does", () => {
  const b = mb.createMythBook();
  mb.listBond(b, acct(3), SELLER, { qty: 3, priceUnits: P }, NOW);
  mb.listBond(b, acct(1), SELLER, { qty: 1, priceUnits: P }, NOW);
  mb.reserveFill(b, BUYER, 1, NOW); // not settling -> frees after TTL
  assert.equal(mb.reserveFill(b, "0xo", 1, NOW + mb.MB_RESERVE_TTL_MS + 1).ok, true, "pre-settlement reservation freed after TTL");
  const rv = mb.reserveFill(b, BUYER, 2, NOW); mb.markSettling(b, 2, rv.tradeId, "0xabc", NOW); // settling -> locked
  assert.equal(mb.reserveFill(b, "0xo", 2, NOW + mb.MB_RESERVE_TTL_MS * 100).error, "busy", "settling reservation never expires");
  const s = mb.settlingReservations(b);
  assert.equal(s.length, 1); assert.equal(s[0].sellerTx, "0xabc"); assert.equal(s[0].buyer, BUYER); assert.equal(s[0].tradeId, rv.tradeId);
});

test("a buyer can't hold more than MB_MAX_RESERVE_PER_ACCT reservations (anti-grief)", () => {
  const b = mb.createMythBook();
  const N = mb.MB_MAX_RESERVE_PER_ACCT + 2;
  for (let i = 0; i < N; i++) mb.listBond(b, acct(1), "0xs" + i, { qty: 1, priceUnits: P }, NOW);
  let ok = 0, capped = 0;
  for (let id = 1; id <= N; id++) { const r = mb.reserveFill(b, BUYER, id, NOW); if (r.ok) ok++; else if (r.error === "too_many_reserves") capped++; }
  assert.equal(ok, mb.MB_MAX_RESERVE_PER_ACCT, "only the cap number of reservations succeed");
  assert.ok(capped >= 1, "extras are capped");
});

test("cancelListing is owner-only and blocked while settling", () => {
  const b = mb.createMythBook();
  mb.listBond(b, acct(3), SELLER, { qty: 3, priceUnits: P }, NOW);
  assert.equal(mb.cancelListing(b, "0xnot", 1, NOW).error, "not_owner");
  const rv = mb.reserveFill(b, BUYER, 1, NOW); mb.markSettling(b, 1, rv.tradeId, "0xabc", NOW);
  assert.equal(mb.cancelListing(b, SELLER, 1, NOW).error, "busy", "can't cancel while a settlement is in flight");
});

test("cancelListing (not settling) returns escrowed bonds to the SELLER's box", () => {
  const b = mb.createMythBook(); const s = acct(3); const boxes = {};
  mb.listBond(b, s, SELLER, { qty: 3, priceUnits: P }, NOW);
  assert.equal(s.inv.items.bond, 0);
  const r = deliver(mb.cancelListing(b, SELLER, 1, NOW), boxes);
  assert.equal(r.ok, true); assert.equal(r.deliver, true); assert.equal(r.seller, SELLER); assert.equal(r.qty, 3);
  assert.equal(boxes[SELLER], 3, "3 bonds returned to the seller's box");
  assert.equal(b.listings.length, 0);
});

test("pruneSettled drops old records and keeps recent ones", () => {
  const b = mb.createMythBook();
  b.settled["old"] = { at: NOW, listingId: 1, buyer: BUYER, qty: 1 };
  b.settled["new"] = { at: NOW + mb.MB_SETTLED_KEEP_MS, listingId: 2, buyer: BUYER, qty: 1 };
  const n = mb.pruneSettled(b, NOW + mb.MB_SETTLED_KEEP_MS + 1);
  assert.equal(n, 1); assert.ok(!b.settled["old"]); assert.ok(b.settled["new"]);
});

test("serialize/create round-trips the book incl. settling state", () => {
  const b = mb.createMythBook();
  mb.listBond(b, acct(3), SELLER, { qty: 2, priceUnits: P }, NOW);
  const rv = mb.reserveFill(b, BUYER, 1, NOW); mb.markSettling(b, 1, rv.tradeId, "0xabc", NOW);
  const b2 = mb.createMythBook(JSON.parse(JSON.stringify(mb.serializeMythBook(b))));
  assert.equal(b2.listings.length, 1);
  assert.equal(b2.listings[0].priceUnits, P);
  assert.equal(mb.settlingReservations(b2).length, 1, "settling state survives a serialize round-trip");
});
