// Lifecycle tests for the bond⇄MYTH marketplace (server/mythbond.js): escrow, the
// reserve→settle→finalize saga, bond conservation, idempotency, cancel, and reservation TTL.
// Uses real econ over minimal accounts (bond lives at acct.inv.items.bond).
import test from "node:test";
import assert from "node:assert/strict";
import * as mb from "./mythbond.js";

const acct = (bond) => ({ inv: { items: { bond } } });
const NOW = 1_000_000;
const P = "1000000000000000000"; // 1 MYTH (1e18 base units)
const SELLER = "0xseller", BUYER = "0xbuyer";

test("listBond escrows the seller's bonds and creates a listing", () => {
  const b = mb.createMythBook();
  const s = acct(5);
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

test("reserve → finalize(ok) delivers bonds to the buyer and closes the listing (conserved)", () => {
  const b = mb.createMythBook();
  const s = acct(3), buyer = acct(0);
  mb.listBond(b, s, SELLER, { qty: 3, priceUnits: P }, NOW);
  const rv = mb.reserveFill(b, BUYER, 1, NOW);
  assert.equal(rv.ok, true);
  assert.equal(rv.priceUnits, P);
  assert.equal(rv.sellerAddr, SELLER);
  assert.equal(rv.buyerAddr, BUYER);
  const fin = mb.finalizeFill(b, buyer, BUYER, 1, rv.tradeId, true, NOW + 1000);
  assert.equal(fin.ok, true);
  assert.equal(buyer.inv.items.bond, 3, "buyer received the 3 bonds");
  assert.equal(b.listings.length, 0, "listing closed");
  assert.equal(s.inv.items.bond + buyer.inv.items.bond, 3, "bonds conserved end-to-end");
});

test("finalize is idempotent — a repeat does NOT double-deliver", () => {
  const b = mb.createMythBook();
  const buyer = acct(0);
  mb.listBond(b, acct(3), SELLER, { qty: 3, priceUnits: P }, NOW);
  const rv = mb.reserveFill(b, BUYER, 1, NOW);
  mb.finalizeFill(b, buyer, BUYER, 1, rv.tradeId, true, NOW);
  const again = mb.finalizeFill(b, buyer, BUYER, 1, rv.tradeId, true, NOW);
  assert.equal(again.already, true);
  assert.equal(buyer.inv.items.bond, 3, "still only 3 bonds — no double delivery");
});

test("finalize(ok=false) releases the reservation and delivers nothing", () => {
  const b = mb.createMythBook();
  const buyer = acct(0);
  mb.listBond(b, acct(3), SELLER, { qty: 3, priceUnits: P }, NOW);
  const rv = mb.reserveFill(b, BUYER, 1, NOW);
  const fin = mb.finalizeFill(b, buyer, BUYER, 1, rv.tradeId, false, NOW);
  assert.equal(fin.released, true);
  assert.equal(buyer.inv.items.bond, 0, "no bonds delivered on a failed settle");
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

test("a stale reservation frees up after the TTL", () => {
  const b = mb.createMythBook();
  mb.listBond(b, acct(3), SELLER, { qty: 3, priceUnits: P }, NOW);
  mb.reserveFill(b, BUYER, 1, NOW);
  assert.equal(mb.reserveFill(b, "0xother", 1, NOW + 1000).error, "busy");
  assert.equal(mb.reserveFill(b, "0xother", 1, NOW + mb.MB_RESERVE_TTL_MS + 1).ok, true, "freed after TTL");
});

test("cancelListing returns escrowed bonds to the seller (owner only, not mid-settle)", () => {
  const b = mb.createMythBook();
  const s = acct(3);
  mb.listBond(b, s, SELLER, { qty: 3, priceUnits: P }, NOW);
  assert.equal(s.inv.items.bond, 0);
  assert.equal(mb.cancelListing(b, s, "0xnot", 1, NOW).error, "not_owner");
  mb.reserveFill(b, BUYER, 1, NOW);
  assert.equal(mb.cancelListing(b, s, SELLER, 1, NOW).error, "busy", "can't cancel mid-settlement");
  const r = mb.cancelListing(b, s, SELLER, 1, NOW + mb.MB_RESERVE_TTL_MS + 1);
  assert.equal(r.ok, true);
  assert.equal(s.inv.items.bond, 3, "bonds returned");
});

test("serialize/create round-trips the book", () => {
  const b = mb.createMythBook();
  mb.listBond(b, acct(3), SELLER, { qty: 2, priceUnits: P }, NOW);
  const b2 = mb.createMythBook(JSON.parse(JSON.stringify(mb.serializeMythBook(b))));
  assert.equal(b2.listings.length, 1);
  assert.equal(b2.listings[0].priceUnits, P);
});
