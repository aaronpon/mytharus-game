// Server-authoritative Grand Exchange — RuneScape-style order-matching for in-game items.
// Pure functions over a global exchange state {orders, boxes, trades, guide, buys, nextId}.
//
// SECURITY (mirrors the marketplace/economy mandate — never trust the client):
//  - All matching, escrow and settlement decided HERE. The placer's account is escrowed up
//    front (coins for a buy, items for a sell); proceeds land in per-account COLLECTION BOXES
//    that the owner claims later (so an offline counterparty is paid without a cross-account
//    write at match time). Coins + items are CONSERVED — a trade only MOVES value, never mints.
//  - Self-trades (same account both sides) are rejected. Buy-limits cap how much one account
//    can acquire per item per rolling window (anti-cornering). Prices/qty are clamped ints.
import * as econ from "./economy.js";
import { isTradeable as mktTradeable } from "./market.js";
import * as mythbond from "./mythbond.js"; // the bond<->MYTH marketplace rides in the SAME row-locked exchange blob

export const GE_MAX_QTY = 100000;
export const GE_MAX_PRICE = 100_000_000;
export const GE_TRADE_LOG = 500;                 // keep the last N trades for history + the guide
export const GE_MAX_OPEN_PER_ACCT = 10;         // total GE SLOTS per account — SHARED by coin offers AND MYTH bond listings (anti-spam)
// how many GE slots `key` occupies: open coin offers + open MYTH bond listings (both count against the cap)
export function usedSlots(x, key) {
  const coins = x.orders.filter((o) => o.acct === key && o.remaining > 0).length;
  const myth = ((x.mythbook && x.mythbook.listings) || []).filter((l) => l.seller === key).length;
  return coins + myth;
}
export const GE_BUY_WINDOW_MS = 4 * 3600_000;    // 4h rolling buy-limit window
export const GE_BUY_LIMIT = Math.max(1, Math.floor(Number(process.env.MYTHARUS_GE_BUY_LIMIT) || 25000)); // per acct per item per window

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)));
export function geTradeable(id) { return String(id) === "bond" || mktTradeable(id); } // bond trades on the GE too

export function createExchange(saved) {
  const ok = saved && typeof saved === "object";
  return {
    orders: ok && Array.isArray(saved.orders) ? saved.orders : [],
    boxes:  ok && saved.boxes && typeof saved.boxes === "object" ? saved.boxes : {},   // key -> {coins, items{}}
    trades: ok && Array.isArray(saved.trades) ? saved.trades : [],                     // [{item,price,qty,at}]
    guide:  ok && saved.guide && typeof saved.guide === "object" ? saved.guide : {},   // item -> median recent price
    buys:   ok && saved.buys && typeof saved.buys === "object" ? saved.buys : {},      // "key|item" -> {since, qty}
    nextId: ok && Number.isInteger(saved.nextId) && saved.nextId > 0 ? saved.nextId : 1,
    migrated: !!(ok && saved.migrated),
    mythbook: mythbond.createMythBook(ok ? saved.mythbook : null), // bond<->MYTH listings (persisted in the same blob)
  };
}
export function serialize(x) {
  return { orders: x.orders, boxes: x.boxes, trades: x.trades.slice(-GE_TRADE_LOG), guide: x.guide, buys: x.buys, nextId: x.nextId, migrated: x.migrated,
    mythbook: mythbond.serializeMythBook(x.mythbook || mythbond.createMythBook()) };
}

function box(x, key) { return (x.boxes[key] = x.boxes[key] || { coins: 0, items: {} }); }
export function addBoxItem(x, key, item, qty) { const b = box(x, key); b.items[item] = (b.items[item] || 0) + qty; } // exported so the MYTH marketplace can deliver a bought/refunded bond into the collection box ATOMICALLY within the same row-locked exchange op (no cross-table dual-write)
function addBoxCoins(x, key, n) { box(x, key).coins += n; }
const pubOrder = (o) => ({ id: o.id, side: o.side, item: o.item, qty: o.qty, remaining: o.remaining, price: o.price });

// ---- buy-limit: how many of `item` `key` may still acquire in the current window ----
function buyAllow(x, key, item, now) {
  const r = x.buys[key + "|" + item];
  if (!r || now - r.since >= GE_BUY_WINDOW_MS) return GE_BUY_LIMIT; // fresh window
  return Math.max(0, GE_BUY_LIMIT - r.qty);
}
function buyBump(x, key, item, qty, now) {
  const k = key + "|" + item, r = x.buys[k];
  if (!r || now - r.since >= GE_BUY_WINDOW_MS) x.buys[k] = { since: now, qty };
  else r.qty += qty;
}

function logTrade(x, item, price, qty, now) {
  x.trades.push({ item, price, qty, at: now });
  if (x.trades.length > GE_TRADE_LOG * 2) x.trades = x.trades.slice(-GE_TRADE_LOG);
  const recent = x.trades.filter((t) => t.item === item).slice(-9).map((t) => t.price).sort((a, b) => a - b);
  x.guide[item] = recent.length ? recent[recent.length >> 1] : price; // rolling median
}

// match a freshly-placed order against the opposing book (best price, then oldest).
// Clears at the RESTING order's price; refunds the buyer the price-improvement on their escrow.
// Mutates boxes + books. Returns {filled, affected:Set<key>}.
function match(x, o, now) {
  const buying = o.side === "buy", affected = new Set();
  const opp = x.orders.filter((r) => r.item === o.item && r.side !== o.side && r.remaining > 0 && r.acct !== o.acct);
  opp.sort((a, b) => (buying ? (a.price - b.price || a.ts - b.ts) : (b.price - a.price || a.ts - b.ts)));
  let filled = 0;
  for (const r of opp) {
    if (o.remaining <= 0) break;
    if (buying ? o.price < r.price : o.price > r.price) break; // book is sorted — once it stops crossing, done
    const clear = r.price;                                      // clear at the resting (older) order's price
    const buyer = buying ? o : r, seller = buying ? r : o;
    let qty = Math.min(o.remaining, r.remaining);
    const allow = buyAllow(x, buyer.acct, o.item, now);         // cap the BUYER's acquisition this window
    qty = Math.min(qty, allow);
    if (qty <= 0) { if (buying) break; else continue; }         // our buyer capped -> stop; a resting buyer capped -> skip
    addBoxItem(x, buyer.acct, o.item, qty);                     // goods -> buyer's collection box
    addBoxCoins(x, seller.acct, qty * clear);                   // coins -> seller's collection box
    const refund = (buyer.price - clear) * qty;                 // buyer escrowed at buyer.price; return the improvement
    if (refund > 0) addBoxCoins(x, buyer.acct, refund);
    buyBump(x, buyer.acct, o.item, qty, now);
    o.remaining -= qty; r.remaining -= qty; filled += qty;
    affected.add(r.acct);
    logTrade(x, o.item, clear, qty, now);
  }
  x.orders = x.orders.filter((r) => r.remaining > 0); // drop fully-filled (incl. o if it filled completely)
  return { filled, affected };
}

// PLACE a buy/sell offer. Escrows from the placer's `acct` (coins for buy, items for sell),
// then matches. Returns {ok, order, filled, affected} or {error}.
export function placeOffer(x, acct, acctKey, name, m, now) {
  if (!acctKey) return { error: "auth" };
  const side = m && m.side === "buy" ? "buy" : m && m.side === "sell" ? "sell" : null;
  if (!side) return { error: "side" };
  const item = String((m && m.item) || "");
  if (!geTradeable(item)) return { error: "untradeable" };
  const qty = clampInt(m && m.qty, 0, GE_MAX_QTY), price = clampInt(m && m.price, 0, GE_MAX_PRICE);
  if (qty < 1) return { error: "qty" };
  if (price < 1) return { error: "price" };
  if (usedSlots(x, acctKey) >= GE_MAX_OPEN_PER_ACCT) return { error: "too_many" }; // combined slots: coin offers + MYTH listings
  // ESCROW up front from the placer's account
  if (side === "buy") {
    const cost = qty * price;
    if (acct.coins < cost) return { error: "coins" }; // no `|0`: it wraps a whale's balance negative -> can't place an affordable buy
    acct.coins -= cost;
  } else {
    if (!econ.take(acct, item, qty)) return { error: "no_items" };
  }
  const order = { id: x.nextId++, side, item, acct: acctKey, name: String(name || acctKey).slice(0, 16), qty, remaining: qty, price, ts: now };
  x.orders.push(order);
  const { filled, affected } = match(x, order, now);
  return { ok: true, order: pubOrder(order), filled, affected: [...affected] };
}

// CANCEL an open offer (owner only). Refunds the UNMATCHED escrow back to `acct`.
export function cancelOffer(x, acct, acctKey, id) {
  const o = x.orders.find((r) => r.id === (id | 0));
  if (!o) return { error: "not_found" };
  if (o.acct !== acctKey) return { error: "not_owner" };
  x.orders = x.orders.filter((r) => r !== o);
  if (o.remaining > 0) {
    if (o.side === "buy") acct.coins += o.remaining * o.price; // refund escrowed coins
    else econ.give(acct, o.item, o.remaining);                 // refund escrowed items
  }
  return { ok: true, side: o.side, item: o.item, refundCoins: o.side === "buy" ? o.remaining * o.price : 0, refundItems: o.side === "sell" ? o.remaining : 0 };
}

// CLAIM the collection box -> moves accrued coins + items onto the account.
export function collect(x, acct, acctKey) {
  const b = x.boxes[acctKey];
  if (!b || (!(b.coins > 0) && !Object.keys(b.items).some((k) => b.items[k] > 0))) return { ok: true, coins: 0, items: {} };
  const got = { coins: Math.floor(b.coins) || 0, items: {} };
  if (got.coins > 0) acct.coins += got.coins;
  for (const id in b.items) {
    let n = Number(b.items[id]) || 0; if (n <= 0) continue; // no `|0`: don't truncate a >2^31 box
    // econ.give clamps each grant to 1,000,000 — deliver the whole box in chunks so nothing is
    // silently destroyed, and report only what was actually credited.
    let delivered = 0;
    while (n > 0) { const chunk = Math.min(1_000_000, n); if (!econ.give(acct, id, chunk)) break; delivered += chunk; n -= chunk; }
    if (delivered > 0) got.items[id] = delivered;
  }
  delete x.boxes[acctKey];
  return { ok: true, coins: got.coins, items: got.items };
}

// ---- client-facing views ----
export function viewBook(x, item) {
  item = String(item);
  const agg = (side, dir) => {
    const m = new Map();
    for (const o of x.orders) if (o.item === item && o.side === side && o.remaining > 0) m.set(o.price, (m.get(o.price) || 0) + o.remaining);
    return [...m.entries()].map(([price, qty]) => ({ price, qty })).sort((a, b) => dir * (a.price - b.price)).slice(0, 10);
  };
  return { item, guide: x.guide[item] || 0, buys: agg("buy", -1), sells: agg("sell", 1),
    trades: x.trades.filter((t) => t.item === item).slice(-12).reverse() };
}
// Bulk snapshot for the marketplace grid: guide (median), best buy (highest bid), best sell (lowest ask) per item.
export function viewPrices(x, items) {
  const out = {};
  for (const item of items || []) {
    let buy = 0, sell = 0;
    for (const o of x.orders) {
      if (o.item !== item || o.remaining <= 0) continue;
      if (o.side === "buy") { if (o.price > buy) buy = o.price; }
      else if (!sell || o.price < sell) sell = o.price;
    }
    out[item] = { guide: x.guide[item] || 0, buy, sell };
  }
  return out;
}
export function viewMine(x, acctKey) {
  const b = x.boxes[acctKey] || { coins: 0, items: {} };
  return { orders: x.orders.filter((o) => o.acct === acctKey).map(pubOrder), box: { coins: Math.floor(b.coins) || 0, items: { ...b.items } } };
}
export function boxValue(x, acctKey) { // is there anything to collect? (for the badge)
  const b = x.boxes[acctKey]; if (!b) return false;
  return (b.coins || 0) > 0 || Object.keys(b.items).some((k) => b.items[k] > 0);
}

// One-time migration: fold legacy marketplace listings into GE SELL offers (items already escrowed
// when they were listed, so no re-escrow). Clears the old market. Returns the count migrated.
export function migrateMarket(x, market, now) {
  if (x.migrated) return 0;
  x.migrated = true;
  let n = 0;
  if (market && Array.isArray(market.listings)) {
    for (const l of market.listings) {
      if (!geTradeable(l.item)) continue;
      x.orders.push({ id: x.nextId++, side: "sell", item: String(l.item), acct: String(l.seller), name: String(l.name || l.seller).slice(0, 16), qty: l.qty | 0, remaining: l.qty | 0, price: l.price | 0, ts: now });
      n++;
    }
    market.listings.length = 0; // empty the old book (escrow now lives in the GE sell orders)
  }
  return n;
}
