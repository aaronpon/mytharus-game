// server/mythbond.js
// Server-authoritative bond ⇄ MYTH marketplace (Grand Exchange). A SELLER escrows BONDs and lists
// them for a MYTH price; a BUYER pays in MYTH via on-chain settlement (server/myth.js). This module
// owns only the LISTING lifecycle + the reserve→settle→finalize saga; it never touches the chain
// itself — index.js runs myth.settle() BETWEEN reserve() and finalize() (off the DB lock, since the
// on-chain call is async and slow).
//
// The account KEY is the player's wallet address (SIWE login), so it doubles as the on-chain
// buyer/seller address for settlement.
//
// CONSERVATION: a listed bond LEAVES the seller's account (escrow) and only lands in a buyer's
// account on a settled fill, else returns to the seller on cancel. Idempotent per tradeId so a
// retried finalize never double-delivers.
//
// KNOWN v1 CAVEAT (acceptable for the MYTH test token): if settlement succeeds on-chain but the
// process dies before finalize(), the reservation expires after MB_RESERVE_TTL_MS and the listing can
// be re-sold — the first buyer would have paid without receiving the bond. Hardening = persist the
// tradeId at reserve time + reconcile via myth.settledResult on restart before freeing a reservation.
import * as econ from "./economy.js";

export const MB_MAX_QTY = 100000;
export const MB_MAX_OPEN_PER_ACCT = 12;       // open MYTH listings per seller (anti-spam)
export const MB_RESERVE_TTL_MS = 90_000;      // a PRE-settlement reservation frees after this; a "settling" one never auto-expires
export const MB_MAX_RESERVE_PER_ACCT = 3;     // concurrent reservations one buyer may hold (anti-grief, audit M3)
export const MB_SETTLED_KEEP_MS = 24 * 3600_000; // prune settled records older than this (audit M4)
const MB_MAX_PRICE_UNITS = 10n ** 36n;        // sanity cap on the MYTH base-unit price

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)));
// MYTH price in base units (wei-scale), validated to a positive integer string
function parsePriceUnits(v) {
  let s; try { s = BigInt(String(v)); } catch { return null; }
  if (s <= 0n || s > MB_MAX_PRICE_UNITS) return null;
  return s.toString();
}
// active while the pre-settlement TTL holds OR — once "settling" (the buyer's MYTH is moving) — forever:
// a settling listing is NEVER re-sold or auto-expired (fail-closed). Only finalize() or on-chain
// reconciliation may clear it (audit C1/C2).
const activeReserve = (l, now) => (l.reserved && (l.reserved.settling || now - l.reserved.at < MB_RESERVE_TTL_MS)) ? l.reserved : null;
const pub = (l, now) => ({ id: l.id, seller: l.seller, qty: l.qty, priceUnits: l.priceUnits, ts: l.ts, reserved: !!activeReserve(l, now) });

export function createMythBook(saved) {
  const ok = saved && typeof saved === "object";
  return {
    listings:  ok && Array.isArray(saved.listings) ? saved.listings : [],                              // [{id, seller, qty, priceUnits, ts, reserved?}]
    settled:   ok && saved.settled && typeof saved.settled === "object" ? saved.settled : {},          // tradeId -> {at, listingId, buyer, qty}
    nextId:    ok && Number.isInteger(saved.nextId) && saved.nextId > 0 ? saved.nextId : 1,
    nextTrade: ok && Number.isInteger(saved.nextTrade) && saved.nextTrade > 0 ? saved.nextTrade : 1,
  };
}
export function serializeMythBook(b) { return { listings: b.listings, settled: b.settled, nextId: b.nextId, nextTrade: b.nextTrade }; }

// SELLER lists `qty` bonds for `priceUnits` MYTH (base units). Escrows the bonds up front (the buyer
// who fills pays the full priceUnits; the seller nets 95%, 5% is the platform fee — see myth.settle).
export function listBond(b, acct, key, m, now) {
  if (!key) return { error: "auth" };
  const qty = clampInt(m && m.qty, 0, MB_MAX_QTY);
  const priceUnits = parsePriceUnits(m && m.priceUnits);
  if (qty < 1) return { error: "qty" };
  if (!priceUnits) return { error: "price" };
  if (b.listings.filter((l) => l.seller === key).length >= MB_MAX_OPEN_PER_ACCT) return { error: "too_many" };
  if (!econ.take(acct, "bond", qty)) return { error: "no_bond" }; // escrow the bonds (all-or-nothing)
  const l = { id: b.nextId++, seller: key, qty, priceUnits, ts: now };
  b.listings.push(l);
  return { ok: true, listing: pub(l, now) };
}

// BUYER reserves a listing for settlement. Returns the on-chain params + a stable tradeId. The caller
// then runs myth.settle() OFF the DB lock and calls finalize() with the result.
export function reserveFill(b, buyerKey, listingId, now) {
  if (!buyerKey) return { error: "auth" };
  const l = b.listings.find((x) => x.id === (listingId | 0));
  if (!l) return { error: "gone" };
  if (l.seller === buyerKey) return { error: "self" };
  if (activeReserve(l, now)) return { error: "busy" };   // another buyer is settling this listing
  const held = b.listings.reduce((n, x) => { const r = activeReserve(x, now); return n + (r && r.by === buyerKey ? 1 : 0); }, 0);
  if (held >= MB_MAX_RESERVE_PER_ACCT) return { error: "too_many_reserves" }; // anti-grief (audit M3)
  const tradeId = "mb-" + (b.nextTrade++);
  l.reserved = { by: buyerKey, at: now, tradeId };
  return { ok: true, tradeId, listingId: l.id, seller: l.seller, sellerAddr: l.seller, buyerAddr: buyerKey, priceUnits: l.priceUnits, qty: l.qty };
}

// Mark a reservation "settling" — called BEFORE the on-chain settle (sellerTx null), then again from
// settle's onSent with the seller-leg tx hash. Once settling, the reservation can't be re-sold or expire;
// reconciliation resolves it from the chain. Keeps the original timestamp; only fills in the tx hash.
export function markSettling(b, listingId, tradeId, sellerTx, now) {
  const l = b.listings.find((x) => x.id === (listingId | 0));
  if (!l || !l.reserved || l.reserved.tradeId !== tradeId) return { error: "gone" };
  const prev = l.reserved.settling || {};
  l.reserved.settling = { at: prev.at || now, sellerTx: sellerTx || prev.sellerTx || null };
  return { ok: true };
}

// Finalize the saga. ok=true (MYTH settled on-chain): deliver the bonds + close the listing.
// ok=false: release the reservation so the listing can be filled again.
export function finalizeFill(b, buyerKey, listingId, tradeId, ok, now) {
  if (b.settled[tradeId]) return { ok: true, already: true, deliver: false };  // already delivered
  const l = b.listings.find((x) => x.id === (listingId | 0));
  if (!l) return { error: "gone" };
  const r = l.reserved;
  if (!r || r.tradeId !== tradeId || r.by !== buyerKey) return { error: "not_reserver" };
  if (!ok) { delete l.reserved; return { ok: true, released: true, deliver: false }; }
  b.settled[tradeId] = { at: now, listingId: l.id, buyer: buyerKey, qty: l.qty };
  b.listings = b.listings.filter((x) => x !== l);
  return { ok: true, deliver: true, buyer: buyerKey, qty: l.qty };             // caller: addBoxItem(x, buyer, "bond", qty) atomically in the same op
}

// SELLER cancels a listing (owner only, not mid-settlement). Tells the caller to return `qty` bonds to
// the seller's GE collection box in the same exchange op (atomic — same H1 fix as finalize).
export function cancelListing(b, key, listingId, now) {
  const l = b.listings.find((x) => x.id === (listingId | 0));
  if (!l) return { error: "gone" };
  if (l.seller !== key) return { error: "not_owner" };
  if (activeReserve(l, now)) return { error: "busy" };          // a settlement is in flight; try again shortly
  b.listings = b.listings.filter((x) => x !== l);
  return { ok: true, deliver: true, seller: l.seller, qty: l.qty }; // caller: addBoxItem(x, seller, "bond", qty)
}

// ---- reconciliation + maintenance ----
// reservations whose settlement is in flight — the boot reconciler resolves each against the chain
export function settlingReservations(b) {
  return b.listings.filter((l) => l.reserved && l.reserved.settling).map((l) => ({
    listingId: l.id, tradeId: l.reserved.tradeId, buyer: l.reserved.by, sellerAddr: l.seller,
    priceUnits: l.priceUnits, sellerTx: l.reserved.settling.sellerTx || null, at: l.reserved.settling.at,
  }));
}
// drop settled records past the reconciliation horizon (they only guard finalize idempotency) — audit M4
export function pruneSettled(b, now, keepMs = MB_SETTLED_KEEP_MS) {
  let n = 0;
  for (const id in b.settled) if (now - (b.settled[id].at || 0) > keepMs) { delete b.settled[id]; n++; }
  return n;
}

// ---- views ----
export function viewListings(b, now) { return b.listings.slice().sort((a, c) => a.id - c.id).map((l) => pub(l, now)); }
export function viewMyListings(b, key, now) { return b.listings.filter((l) => l.seller === key).map((l) => pub(l, now)); }
