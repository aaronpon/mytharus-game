// Server-authoritative economy — the ONLY place the player's coins, items and bank
// can change. Pure functions over an account `{ coins, inv }`; the room wires these
// to validated client intents (security mandate: never trust the frontend).
import { CROPS, FISH } from "../js/world.js";

export const STARTING_COINS = 500;
export const STARTER_SEEDS = { turnip: 8, potato: 5, carrot: 5, strawberry: 3 };
const MATERIALS = ["wood", "stone", "flint", "berry", "meat", "cookedFish", "cookedMeat"];
const FLAT_SELL = { wood: 8, stone: 5, flint: 6, berry: 15, meat: 20, cookedFish: 55, cookedMeat: 60 };
// fixed yields per gather action — the client can ask, but the server decides the amount
const GATHER = {
  wood: { item: "wood", amt: 2 }, stone: { item: "stone", amt: 2 }, flint: { item: "flint", amt: 1 },
  berry: { item: "berry", amt: 1 }, meat: { item: "meat", amt: 2 },
};
export const WEAPONS = [{ price: 80 }, { price: 250 }, { price: 600 }];
export const ARMORS = [{ price: 100 }, { price: 350 }, { price: 700 }];

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)));

// normalise/upgrade an account record to the full economy shape
export function ensureEcon(acct) {
  acct.coins = typeof acct.coins === "number" ? acct.coins : STARTING_COINS;
  const inv = (acct.inv = acct.inv && typeof acct.inv === "object" ? acct.inv : {});
  if (!inv.__init) { inv.__init = true; inv.seeds = { ...STARTER_SEEDS }; }
  inv.items = inv.items || {};
  for (const k of MATERIALS) inv.items[k] = inv.items[k] || 0;
  inv.seeds = inv.seeds || {};
  inv.produce = inv.produce || {};
  inv.fish = inv.fish || {};
  inv.bank = inv.bank || {};
  inv.weaponsOwned = inv.weaponsOwned || [];
  inv.armorsOwned = inv.armorsOwned || [];
  inv.weaponTier = inv.weaponTier || 0;
  inv.armorTier = inv.armorTier || 0;
  return acct;
}

// resolve an item id ("wood", "p_turnip", "f_bass", "s_potato") to a get/set pair
function ref(inv, id) {
  id = String(id);
  if (id.startsWith("p_")) { const c = id.slice(2); return { get: () => inv.produce[c] || 0, set: (v) => { inv.produce[c] = v; } }; }
  if (id.startsWith("f_")) { const f = id.slice(2); return { get: () => inv.fish[f] || 0, set: (v) => { inv.fish[f] = v; } }; }
  if (id.startsWith("s_")) { const s = id.slice(2); return { get: () => inv.seeds[s] || 0, set: (v) => { inv.seeds[s] = v; } }; }
  return { get: () => inv.items[id] || 0, set: (v) => { inv.items[id] = v; } };
}
function sellPrice(id) {
  id = String(id);
  if (id.startsWith("p_")) return (CROPS[id.slice(2)] || {}).sell || 0;
  if (id.startsWith("f_")) return (FISH[id.slice(2)] || {}).value || 0;
  return FLAT_SELL[id] || 0;
}
const equipField = (kind) => (kind === "weapon" ? "weaponTier" : "armorTier");
const ownedField = (kind) => (kind === "weapon" ? "weaponsOwned" : "armorsOwned");

export function gather(acct, kind) {
  const g = GATHER[String(kind)];
  if (!g) return null;
  acct.inv.items[g.item] = (acct.inv.items[g.item] || 0) + g.amt;
  return { item: g.item, amt: g.amt };
}
export function sell(acct, id, qty) {
  const r = ref(acct.inv, id), have = r.get(), n = clampInt(qty, 0, have), price = sellPrice(id);
  if (n <= 0 || price <= 0) return 0;
  r.set(have - n); acct.coins += n * price; return n * price;
}
export function deposit(acct, id, qty) {
  const r = ref(acct.inv, id), have = r.get(), n = clampInt(qty, 0, have);
  if (n <= 0) return 0;
  r.set(have - n); acct.inv.bank[id] = (acct.inv.bank[id] || 0) + n; return n;
}
export function withdraw(acct, id, qty) {
  const banked = acct.inv.bank[id] || 0, n = clampInt(qty, 0, banked);
  if (n <= 0) return 0;
  acct.inv.bank[id] = banked - n; const r = ref(acct.inv, id); r.set(r.get() + n); return n;
}
export function buySeed(acct, crop) {
  const def = CROPS[String(crop)];
  if (!def || acct.coins < def.seed) return false;
  acct.coins -= def.seed; acct.inv.seeds[crop] = (acct.inv.seeds[crop] || 0) + 1; return true;
}
export function buyGear(acct, kind, idx) {
  const table = kind === "weapon" ? WEAPONS : ARMORS, item = table[idx];
  if (!item) return false;
  const owned = acct.inv[ownedField(kind)], tier = idx + 1;
  if (owned.includes(tier)) { acct.inv[equipField(kind)] = tier; return true; } // already own -> just equip
  if (acct.coins < item.price) return false;
  acct.coins -= item.price; owned.push(tier); acct.inv[equipField(kind)] = tier; return true;
}
export function sellGear(acct, kind, idx) {
  const table = kind === "weapon" ? WEAPONS : ARMORS, item = table[idx];
  if (!item) return false;
  const owned = acct.inv[ownedField(kind)], tier = idx + 1, i = owned.indexOf(tier);
  if (i < 0) return false;
  owned.splice(i, 1); acct.coins += Math.floor(item.price * 0.5);
  if (acct.inv[equipField(kind)] === tier) acct.inv[equipField(kind)] = owned.length ? Math.max(...owned) : 0;
  return true;
}
export function equipGear(acct, kind, idx) {
  const owned = acct.inv[ownedField(kind)], tier = idx + 1;
  if (!owned.includes(tier)) return false;
  acct.inv[equipField(kind)] = acct.inv[equipField(kind)] === tier ? 0 : tier; return true;
}

// the client-facing view of the authoritative economy
export function snapshot(acct) {
  const i = acct.inv;
  return { coins: acct.coins, items: i.items, seeds: i.seeds, produce: i.produce, fish: i.fish, bank: i.bank, weaponTier: i.weaponTier, armorTier: i.armorTier, weaponsOwned: i.weaponsOwned, armorsOwned: i.armorsOwned };
}
