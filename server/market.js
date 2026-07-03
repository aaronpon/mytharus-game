// Server-authoritative player marketplace. The room wires validated client intents
// to these pure functions; the marketplace owns the listing registry and decides
// every trade. Coins are server-authoritative and conserved (a sale only MOVES coins
// from buyer to seller — never mints them), so the currency can't be forged.
//
// Security model: listings, prices, quantities and the coin transfer are all decided
// here (clamped + ownership-checked). The remaining soft edge is that the *quantity a
// seller consigns* is asserted by their client (the per-item inventory is not yet
// server-authoritative — that's the pending inventory migration). Coins, trades and
// listing ownership are fully authoritative regardless.
import { CROPS, FISH } from "../js/world.js";

export const MATERIALS = ["wood", "stone", "coal", "iron", "gold", "flint", "berry", "meat", "cookedFish", "cookedMeat", "silk", "pelt", "venom", "ember", "ankh", "obsidian"]; // mob-drop mats + the two boss trophies trade on the marketplace/GE
export const MAX_LISTINGS_PER_SELLER = 12;
export const MAX_QTY = 9999;
export const MAX_PRICE = 10_000_000;

// is `id` a tradeable item? produce = "p_<crop>", fish = "f_<fish>", else a material id
export function isTradeable(id) {
  id = String(id);
  if (id.startsWith("p_")) return !!CROPS[id.slice(2)];
  if (id.startsWith("f_")) return !!FISH[id.slice(2)];
  return MATERIALS.includes(id);
}

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)));

export function createMarket(saved) {
  const ok = saved && typeof saved === "object";
  const listings = ok && Array.isArray(saved.listings) ? saved.listings : [];
  const nextId = ok && Number.isInteger(saved.nextId) && saved.nextId > 0 ? saved.nextId : 1;
  return { listings, nextId };
}
export function serialize(m) { return { listings: m.listings, nextId: m.nextId }; }
export function viewListings(m) {
  return m.listings.map((l) => ({ id: l.id, seller: l.seller, name: l.name, item: l.item, qty: l.qty, price: l.price }));
}

// create a listing (seller = lowercased account key, name = display name)
export function listItem(m, seller, name, id, qty, price) {
  if (!seller) return { error: "auth" };
  if (!isTradeable(id)) return { error: "untradeable" };
  qty = Math.floor(Number(qty));
  price = Math.floor(Number(price));
  if (!(qty >= 1)) return { error: "qty" };     // reject 0/negative/NaN (don't clamp up)
  if (!(price >= 1)) return { error: "price" };
  qty = Math.min(qty, MAX_QTY);
  price = Math.min(price, MAX_PRICE);
  if (m.listings.filter((l) => l.seller === seller).length >= MAX_LISTINGS_PER_SELLER) return { error: "too_many" };
  const listing = { id: m.nextId++, seller, name: String(name || seller).slice(0, 16), item: String(id), qty, price, ts: 0 };
  m.listings.push(listing);
  return { ok: true, listing };
}

// cancel a listing — only the owner can; returns the escrowed item+qty to give back
export function cancelListing(m, seller, lid) {
  const i = m.listings.findIndex((l) => l.id === (lid | 0));
  if (i < 0) return { error: "not_found" };
  const l = m.listings[i];
  if (l.seller !== seller) return { error: "not_owner" };
  m.listings.splice(i, 1);
  return { ok: true, item: l.item, qty: l.qty };
}

// buy (part of) a listing. Validates funds + ownership; the caller performs the actual
// coin mutation on the authoritative balances using the returned {cost, seller}.
export function buyListing(m, buyerKey, buyerCoins, lid, qty) {
  if (!buyerKey) return { error: "auth" };
  const l = m.listings.find((x) => x.id === (lid | 0));
  if (!l) return { error: "not_found" };
  if (l.seller === buyerKey) return { error: "self" };
  qty = clampInt(qty, 1, l.qty);
  if (qty < 1) return { error: "qty" };
  const cost = qty * l.price;
  if (buyerCoins < cost) return { error: "coins" }; // no `|0`: it wraps a whale's >2^31 balance negative -> can never buy (matches the GE)
  l.qty -= qty;
  if (l.qty <= 0) m.listings.splice(m.listings.indexOf(l), 1);
  return { ok: true, cost, item: l.item, qty, seller: l.seller, price: l.price };
}
