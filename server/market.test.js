import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createMarket, serialize, viewListings, listItem, cancelListing, buyListing,
  isTradeable, MAX_LISTINGS_PER_SELLER,
} from "./market.js";

test("isTradeable accepts produce/fish/materials, rejects junk", () => {
  assert.equal(isTradeable("p_turnip"), true);
  assert.equal(isTradeable("f_bass"), true);
  assert.equal(isTradeable("wood"), true);
  assert.equal(isTradeable("cookedMeat"), true);
  assert.equal(isTradeable("p_nonsense"), false);
  assert.equal(isTradeable("f_dragon"), false);
  assert.equal(isTradeable("coins"), false);
  assert.equal(isTradeable("__proto__"), false);
});

test("the 6 new mob-drop items are marketplace-tradeable", () => {
  for (const id of ["silk", "pelt", "venom", "ember", "ankh", "obsidian"]) {
    assert.equal(isTradeable(id), true, `${id} is tradeable`);
  }
});

test("listItem validates, clamps, and assigns incrementing ids", () => {
  const m = createMarket();
  const a = listItem(m, "alice", "Alice", "p_turnip", 5, 100);
  assert.ok(a.ok);
  assert.equal(a.listing.id, 1);
  assert.equal(a.listing.seller, "alice");
  const b = listItem(m, "alice", "Alice", "wood", 3, 10);
  assert.equal(b.listing.id, 2);
  // clamps fractional/negative
  const c = listItem(m, "alice", "Alice", "f_bass", 2.9, 50.7);
  assert.equal(c.listing.qty, 2);
  assert.equal(c.listing.price, 50);
  // rejects untradeable + non-positive
  assert.equal(listItem(m, "alice", "Alice", "diamond", 1, 1).error, "untradeable");
  assert.equal(listItem(m, "alice", "Alice", "wood", 0, 10).error, "qty");
  assert.equal(listItem(m, "alice", "Alice", "wood", 5, 0).error, "price");
  assert.equal(listItem(m, "", "", "wood", 1, 1).error, "auth");
});

test("listItem enforces per-seller listing cap", () => {
  const m = createMarket();
  for (let i = 0; i < MAX_LISTINGS_PER_SELLER; i++) {
    assert.ok(listItem(m, "bob", "Bob", "wood", 1, 1).ok);
  }
  assert.equal(listItem(m, "bob", "Bob", "wood", 1, 1).error, "too_many");
  assert.ok(listItem(m, "carol", "Carol", "wood", 1, 1).ok); // other seller unaffected
});

test("cancelListing only by owner; returns the escrowed goods", () => {
  const m = createMarket();
  const { listing } = listItem(m, "alice", "Alice", "p_turnip", 5, 100);
  assert.equal(cancelListing(m, "bob", listing.id).error, "not_owner");
  const r = cancelListing(m, "alice", listing.id);
  assert.deepEqual({ item: r.item, qty: r.qty }, { item: "p_turnip", qty: 5 });
  assert.equal(m.listings.length, 0);
  assert.equal(cancelListing(m, "alice", listing.id).error, "not_found");
});

test("buyListing: funds + self + partial/full semantics", () => {
  const m = createMarket();
  const { listing } = listItem(m, "alice", "Alice", "p_turnip", 10, 50); // total 500
  assert.equal(buyListing(m, "alice", 9999, listing.id, 1).error, "self");
  assert.equal(buyListing(m, "bob", 49, listing.id, 1).error, "coins"); // 1*50 > 49
  // partial buy of 4 -> cost 200, listing qty drops to 6, still present
  const p = buyListing(m, "bob", 1000, listing.id, 4);
  assert.ok(p.ok);
  assert.equal(p.cost, 200);
  assert.equal(p.seller, "alice");
  assert.equal(m.listings[0].qty, 6);
  // buy the rest -> listing removed
  const f = buyListing(m, "bob", 1000, listing.id, 6);
  assert.equal(f.cost, 300);
  assert.equal(m.listings.length, 0);
  assert.equal(buyListing(m, "bob", 1000, listing.id, 1).error, "not_found");
});

test("buy qty is clamped to what's available", () => {
  const m = createMarket();
  const { listing } = listItem(m, "alice", "Alice", "wood", 3, 10);
  const r = buyListing(m, "bob", 1000, listing.id, 999); // asks more than 3
  assert.equal(r.qty, 3);
  assert.equal(r.cost, 30);
});

test("serialize/createMarket round-trips listings + nextId", () => {
  const m = createMarket();
  listItem(m, "alice", "Alice", "wood", 1, 1);
  listItem(m, "bob", "Bob", "stone", 2, 2);
  const restored = createMarket(JSON.parse(JSON.stringify(serialize(m))));
  assert.equal(restored.nextId, m.nextId);
  assert.deepEqual(viewListings(restored), viewListings(m));
  // next listing id continues past the restored max
  const n = listItem(restored, "carol", "Carol", "flint", 1, 1);
  assert.equal(n.listing.id, m.nextId);
});
