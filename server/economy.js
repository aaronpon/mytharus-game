// Server-authoritative economy — the ONLY place the player's coins, items and bank
// can change. Pure functions over an account `{ coins, inv }`; the room wires these
// to validated client intents (security mandate: never trust the frontend).
import { CROPS, FISH } from "../js/world.js";

export const STARTING_COINS = 500;
export const STARTER_SEEDS = {}; // new accounts start with NO seeds — Maren gifts the first turnip on her visit, the shop sells the rest
const MATERIALS = ["wood", "stone", "coal", "iron", "gold", "flint", "berry", "meat", "cookedFish", "cookedMeat", "bones", "silk", "pelt", "venom", "ember"];
const FLAT_SELL = { wood: 2, stone: 5, coal: 12, iron: 28, gold: 90, flint: 6, berry: 15, meat: 20, cookedFish: 6, cookedMeat: 60, bones: 4, silk: 18, venom: 45, pelt: 120, ember: 25, ankh: 500, obsidian: 220 };
// fixed yields per gather action — the client can ask, but the server decides the amount
const GATHER = {
  wood: { item: "wood", amt: 2 }, stone: { item: "stone", amt: 2 }, coal: { item: "coal", amt: 1 }, flint: { item: "flint", amt: 1 },
  berry: { item: "berry", amt: 1 }, meat: { item: "meat", amt: 2 },
};
export const WEAPONS = [{ price: 80 }, { price: 250 }, { price: 600 }];
export const ARMORS = [{ price: 100 }, { price: 350 }, { price: 700 }]; // legacy single-armor (migrates to BODIES)
export const HELMETS = [{ price: 60 }, { price: 200 }, { price: 420 }];
export const BODIES = [{ price: 100 }, { price: 350 }, { price: 700 }];  // chestplate (= old ARMORS)
export const LEGS = [{ price: 80 }, { price: 280 }, { price: 560 }];
export const PICKS = [{ price: 60 }, { price: 200 }, { price: 500 }]; // bronze/iron/steel -> pickTier 1/2/3 (faster mining)

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)));

// ---- Skills / XP (SERVER-AUTHORITATIVE — mirrors the client's formula EXACTLY so the gate agrees) ----
export const SKILL_IDS = ["combat", "defence", "mining", "woodcutting", "fishing", "cooking", "farming", "prayer"]; // defence (2026-07-10): levels by BLOCKING hits in combat
const SKILL_CAP = 99;
// OSRS XP curve: trivial early, exponential late (L2=83, L99=13,034,431). Precomputed L1..cap. MUST match client main.js.
const XP_TABLE = (() => { const t = [0, 0]; let s = 0; for (let i = 1; i < SKILL_CAP; i++) { s += Math.floor(i + 300 * Math.pow(2, i / 7)); t[i + 1] = Math.floor(s / 4); } return t; })();
export function xpForLevel(l) { return XP_TABLE[Math.max(1, Math.min(SKILL_CAP, l | 0))] || 0; }
export function skillLevel(xp) { let l = 1; while (l < SKILL_CAP && xp >= xpForLevel(l + 1)) l++; return l; }
export function skillLvl(acct, id) { const s = acct.inv.skills && acct.inv.skills[id]; return skillLevel(s ? s.xp : 0); }
// grant XP to one skill; returns {id, before, after} levels (or null if no-op) so the room can react to level-ups
export function grantXp(acct, id, amount) {
  const s = acct.inv.skills && acct.inv.skills[id], amt = Math.floor(Number(amount) || 0);
  if (!s || amt <= 0) return null;
  const before = skillLevel(s.xp); s.xp += amt; const after = skillLevel(s.xp);
  return { id, before, after };
}
// bury one Bone -> Prayer XP (RuneScape-style). Returns the grantXp result (level-up info) or null if no bones.
export function bury(acct) {
  if ((acct.inv.items.bones || 0) < 1) return null;
  acct.inv.items.bones -= 1;
  return grantXp(acct, "prayer", 15);
}
// Combat level: the Combat skill dominates (0.75); the 5 gathering skills contribute 0.25 of their AVERAGE.
// IDENTICAL to the client's combatLevel() — a balanced player (every skill at N) is exactly Combat N.
const COMBAT_SUPPORT = ["mining", "woodcutting", "fishing", "cooking", "farming"];
export function combatLevel(acct) {
  const support = COMBAT_SUPPORT.reduce((a, id) => a + skillLvl(acct, id), 0) / COMBAT_SUPPORT.length;
  return Math.max(1, Math.round(0.75 * skillLvl(acct, "combat") + 0.25 * support));
}

// normalise/upgrade an account record to the full economy shape
export function ensureEcon(acct) {
  if (typeof acct.coins !== "number") acct.coins = STARTING_COINS;
  const inv = (acct.inv = acct.inv && typeof acct.inv === "object" ? acct.inv : {});
  // a brand-new account (no __init flag) gets starting coins + seeds. store.getAccount
  // returns coins:0 for a missing row, so key the grant off __init, not the number.
  if (!inv.__init) { inv.__init = true; inv.seeds = { ...STARTER_SEEDS }; acct.coins = STARTING_COINS; }
  inv.items = inv.items || {};
  for (const k of MATERIALS) inv.items[k] = inv.items[k] || 0;
  inv.items.bond = inv.items.bond || 0; // Bond: a tradeable item (Grand Exchange + admin-minted); NOT in MATERIALS so sellAll/NPC-sell can never consume it
  inv.items.ankh = inv.items.ankh || 0;         // boss trophies (Pharaoh / Obsidian Golem): sellable + tradeable,
  inv.items.obsidian = inv.items.obsidian || 0; // but NOT in MATERIALS so sellAll can never vend one by accident
  inv.items.strengthPotion = inv.items.strengthPotion || 0; // potions: consumables (shop-bought, drunk for a buff); NOT in MATERIALS so sellAll never eats them
  inv.items.regenPotion = inv.items.regenPotion || 0;
  inv.items.healthPotion = inv.items.healthPotion || 0; // instant heal on drink (server-applied, ~1s cooldown)
  inv.items.speedPotion = inv.items.speedPotion || 0;   // temporary move-speed buff
  inv.items.antifirePotion = inv.items.antifirePotion || 0; // halves fire-mob damage for 60s (crafted: 2 ember + 1 venom)
  // ---- Bestiary (feature B): per-account kill counters + idempotent milestone claims ----
  inv.kills = inv.kills && typeof inv.kills === "object" ? inv.kills : {};                            // { mobType: count }
  inv.bestiaryClaims = inv.bestiaryClaims && typeof inv.bestiaryClaims === "object" ? inv.bestiaryClaims : {}; // { "type:N": true } — paid milestones (never repaid)
  inv.seeds = inv.seeds || {};
  inv.produce = inv.produce || {};
  inv.fish = inv.fish || {};
  inv.bank = inv.bank || {};
  inv.bankCoins = typeof inv.bankCoins === "number" && inv.bankCoins >= 0 ? Math.floor(inv.bankCoins) : 0; // SAFE-storage coins (never dropped on death); acct.coins is the CARRIED purse
  inv.crops = inv.crops || {};   // "x,y" -> { crop, plantAt, ripeAt } — server-authoritative real-time growth
  inv.tilled = inv.tilled || {}; // "x,y" -> 1 — tilled soil, persisted so it survives reloads/map switches
  inv.weaponsOwned = inv.weaponsOwned || [];
  inv.armorsOwned = inv.armorsOwned || [];
  inv.picksOwned = inv.picksOwned || [];
  inv.weaponTier = inv.weaponTier || 0;
  inv.armorTier = inv.armorTier || 0;
  inv.pickTier = inv.pickTier || 0;
  inv.helmetsOwned = inv.helmetsOwned || []; inv.bodiesOwned = inv.bodiesOwned || []; inv.legsOwned = inv.legsOwned || [];
  inv.helmetTier = inv.helmetTier || 0; inv.bodyTier = inv.bodyTier || 0; inv.legsTier = inv.legsTier || 0;
  if (!inv.__armorSplit) { // MIGRATION: the old single "armor" was the chestplate -> move it into the body slot (once)
    inv.__armorSplit = true;
    if (inv.armorTier && !inv.bodyTier) { inv.bodyTier = inv.armorTier; inv.armorTier = 0; }
    if (inv.armorsOwned && inv.armorsOwned.length && !inv.bodiesOwned.length) { inv.bodiesOwned = inv.armorsOwned.slice(); inv.armorsOwned = []; }
  }
  inv.tools = inv.tools || {}; // tools granted by NPC teachers (axe/pick/rod/…), persisted so they survive disconnects
  // skills/XP live under inv so saveAccount(coins, inv) persists them + snapshot() ships them to the client
  inv.skills = inv.skills && typeof inv.skills === "object" ? inv.skills : {};
  for (const s of SKILL_IDS) inv.skills[s] = inv.skills[s] && typeof inv.skills[s] === "object" ? { xp: Math.max(0, Math.floor(Number(inv.skills[s].xp) || 0)) } : { xp: 0 };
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
const EQUIP_FIELD = { weapon: "weaponTier", pick: "pickTier", helmet: "helmetTier", body: "bodyTier", legs: "legsTier", armor: "bodyTier" };
const OWNED_FIELD = { weapon: "weaponsOwned", pick: "picksOwned", helmet: "helmetsOwned", body: "bodiesOwned", legs: "legsOwned", armor: "bodiesOwned" };
const GEAR_TABLE = { weapon: WEAPONS, pick: PICKS, helmet: HELMETS, body: BODIES, legs: LEGS, armor: BODIES };
const equipField = (kind) => EQUIP_FIELD[kind] || "bodyTier";
const ownedField = (kind) => OWNED_FIELD[kind] || "bodiesOwned";
const gearTable = (kind) => GEAR_TABLE[kind] || BODIES;
// summed damage reduction across the three armor slots; full tier-3 set = 0.60 (= the old single-armor max)
export function armorReduce(inv) { return Math.min(0.6, (inv.helmetTier || 0) * 0.04 + (inv.bodyTier || 0) * 0.12 + (inv.legsTier || 0) * 0.04); }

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
export const BANK_SLOTS = 64; // the vault holds at most 64 distinct item stacks
export function deposit(acct, id, qty) {
  const r = ref(acct.inv, id), have = r.get(), n = clampInt(qty, 0, have);
  if (n <= 0) return 0;
  // a NEW stack needs a free slot; topping up an existing stack is always allowed
  if (!(acct.inv.bank[id] > 0) && Object.keys(acct.inv.bank).filter((k) => acct.inv.bank[k] > 0).length >= BANK_SLOTS) return 0;
  r.set(have - n); acct.inv.bank[id] = (acct.inv.bank[id] || 0) + n; return n;
}
export function withdraw(acct, id, qty) {
  const banked = acct.inv.bank[id] || 0, n = clampInt(qty, 0, banked);
  if (n <= 0) return 0;
  if (banked - n <= 0) delete acct.inv.bank[id]; else acct.inv.bank[id] = banked - n; // free the slot when a stack empties
  const r = ref(acct.inv, id); r.set(r.get() + n); return n;
}
// ---- coins in the bank: SAFE storage (never dropped on death). Moves between acct.coins (carried) and inv.bankCoins. ----
export function bankDepositCoins(acct, n) {
  ensureEcon(acct);
  if (!Number.isFinite(Number(n))) return 0;        // reject Infinity/NaN/garbage outright (clampInt would treat Infinity as "max")
  const amt = clampInt(n, 0, acct.coins);           // clamp to what you actually carry — no minting, no negatives
  if (amt <= 0) return 0;
  acct.coins -= amt; acct.inv.bankCoins += amt; return amt;
}
export function bankWithdrawCoins(acct, n) {
  ensureEcon(acct);
  if (!Number.isFinite(Number(n))) return 0;        // reject Infinity/NaN/garbage outright
  const amt = clampInt(n, 0, acct.inv.bankCoins || 0); // clamp to what's banked
  if (amt <= 0) return 0;
  acct.inv.bankCoins -= amt; acct.coins += amt; return amt;
}
export function buySeed(acct, crop, qty = 1) {
  const def = CROPS[String(crop)];
  const n = Math.max(1, Math.min(1000, Math.floor(Number(qty) || 1))); // bulk buy (shop ×10) — all-or-nothing
  if (!def || acct.coins < def.seed * n) return false;
  acct.coins -= def.seed * n; acct.inv.seeds[crop] = (acct.inv.seeds[crop] || 0) + n; return true;
}
export function buyGear(acct, kind, idx) {
  const table = gearTable(kind), item = table[idx];
  if (!item) return false;
  const owned = acct.inv[ownedField(kind)], tier = idx + 1;
  if (acct.coins < item.price) return false;
  acct.coins -= item.price; owned.push(tier); acct.inv[equipField(kind)] = tier; return true; // duplicates allowed — buy as many as you like (sellGear removes ONE instance); the new piece is worn
}
// ---- potions: buy at the shop, drink for a server-applied buff (effect lives on the room player, in index.js) ----
export const POTIONS = {
  strength: { price: 120, item: "strengthPotion", name: "Strength Potion" },
  regen: { price: 80, item: "regenPotion", name: "Regen Potion" },
  health: { price: 90, item: "healthPotion", name: "Health Potion" },
  speed: { price: 120, item: "speedPotion", name: "Speed Potion" },
  antifire: { price: 80, item: "antifirePotion", name: "Antifire Potion", craft: { ember: 2, venom: 1 } }, // crafted at the Apothecary from mob drops
};
export function buyPotion(acct, which) {
  const p = POTIONS[String(which)];
  if (!p || acct.coins < p.price) return false;
  if (p.craft) { // crafted potions ALSO consume ingredients — all-or-nothing (check everything BEFORE taking anything)
    for (const k in p.craft) if ((acct.inv.items[k] || 0) < p.craft[k]) return false;
    for (const k in p.craft) acct.inv.items[k] -= p.craft[k];
  }
  acct.coins -= p.price; acct.inv.items[p.item] = (acct.inv.items[p.item] || 0) + 1; return true;
}
export function drinkPotion(acct, which) { // consume one potion; the buff/heal is applied to the live player in index.js
  const p = POTIONS[String(which)];
  if (!p || (acct.inv.items[p.item] || 0) < 1) return false;
  acct.inv.items[p.item]--; return true;
}
export function sellGear(acct, kind, idx) {
  const table = gearTable(kind), item = table[idx];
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
const TOOL_IDS = new Set(["hoe", "can", "seed", "axe", "pick", "rod"]); // hand is the client default; these come from teachers
export function grantTool(acct, id) { // persist an NPC-given tool so it survives disconnects
  if (!TOOL_IDS.has(String(id))) return false;
  acct.inv.tools[id] = true; return true;
}
// ---- equipment as droppable items: on death ALL gear + tools drop into the tombstone ----
export const isEquipKey = (k) => typeof k === "string" && k[0] === "@"; // tombstone loot key for a gear/tool item
export function stripEquipment(acct) { // -> { lootKey: 1 }; also CLEARS the gear/tools from the account
  ensureEcon(acct); const inv = acct.inv, loot = {};
  for (const t of inv.weaponsOwned) loot["@w" + t] = 1;
  for (const t of inv.picksOwned) loot["@k" + t] = 1;
  for (const t of inv.helmetsOwned) loot["@h" + t] = 1;
  for (const t of inv.bodiesOwned) loot["@b" + t] = 1;
  for (const t of inv.legsOwned) loot["@l" + t] = 1;
  for (const id in inv.tools) if (inv.tools[id]) loot["@t" + id] = 1;
  inv.weaponsOwned = []; inv.picksOwned = []; inv.helmetsOwned = []; inv.bodiesOwned = []; inv.legsOwned = []; inv.armorsOwned = []; inv.tools = {};
  inv.weaponTier = 0; inv.pickTier = 0; inv.helmetTier = 0; inv.bodyTier = 0; inv.legsTier = 0; inv.armorTier = 0;
  return loot;
}
export function restoreEquipment(acct, key) { // looting one gear/tool item back onto the account (unequipped)
  ensureEcon(acct); const inv = acct.inv, c = key[1], rest = key.slice(2);
  if (c === "w") { const t = +rest; if (t && !inv.weaponsOwned.includes(t)) inv.weaponsOwned.push(t); }
  else if (c === "k") { const t = +rest; if (t && !inv.picksOwned.includes(t)) inv.picksOwned.push(t); }
  else if (c === "h") { const t = +rest; if (t && !inv.helmetsOwned.includes(t)) inv.helmetsOwned.push(t); }
  else if (c === "b" || c === "a") { const t = +rest; if (t && !inv.bodiesOwned.includes(t)) inv.bodiesOwned.push(t); } // @a = legacy armor tombstone -> body slot
  else if (c === "l") { const t = +rest; if (t && !inv.legsOwned.includes(t)) inv.legsOwned.push(t); }
  else if (c === "t" && TOOL_IDS.has(rest)) { inv.tools[rest] = true; }
}

// ---- generic item movement (gathering, loot, marketplace escrow) ----
export function give(acct, id, qty) {
  const n = clampInt(qty, 0, 1_000_000);
  if (n <= 0) return false;
  const r = ref(acct.inv, id); r.set(r.get() + n); return true;
}
export function take(acct, id, qty) { // all-or-nothing
  const r = ref(acct.inv, id), have = r.get(), n = Math.floor(Number(qty) || 0);
  if (n <= 0 || have < n) return false;
  r.set(have - n); return true;
}
export function count(acct, id) { return ref(acct.inv, id).get(); }

// ---- fixed-yield item SOURCES — the server decides the amount, never the client ----
export function harvest(acct, crop) {
  if (!CROPS[String(crop)]) return false;
  acct.inv.produce[crop] = (acct.inv.produce[crop] || 0) + 1; return true;
}
// Server rolls the caught species, weighted by rarity — the client NEVER picks it. Trusting a
// client-named species let a tampered client catch a 450-value Golden Fish every cast (a coin +
// XP faucet); rare fish must be earned by chance, mirroring how mining derives ore from the node.
export function rollFish() {
  const ids = Object.keys(FISH);
  let total = 0; for (const id of ids) total += (FISH[id].rarity || 0);
  let r = Math.random() * total;
  for (const id of ids) { r -= (FISH[id].rarity || 0); if (r <= 0) return id; }
  return ids[0];
}
export function catchFish(acct) {
  const fish = rollFish(); // ignore any client-supplied species
  acct.inv.fish[fish] = (acct.inv.fish[fish] || 0) + 1;
  return fish; // the server-decided species (for XP), never a client value
}
export function plantSeed(acct, crop) { return take(acct, "s_" + crop, 1); } // consumes one seed
export function cook(acct, id) {
  id = String(id);
  if (id.startsWith("f_")) { if (!take(acct, id, 1)) return false; acct.inv.items.cookedFish = (acct.inv.items.cookedFish || 0) + 1; return true; }
  if (id === "meat") { if (!take(acct, "meat", 1)) return false; acct.inv.items.cookedMeat = (acct.inv.items.cookedMeat || 0) + 1; return true; }
  return false;
}
export function makeFire(acct, flintCost, woodCost) {
  if ((acct.inv.items.flint || 0) < flintCost || (acct.inv.items.wood || 0) < woodCost) return false;
  acct.inv.items.flint -= flintCost; acct.inv.items.wood -= woodCost; return true;
}
// place a buildable structure: validate + deduct its cost, track a per-type count
export function build(acct, type, cost) {
  const inv = acct.inv; inv.structures = inv.structures || {};
  for (const k in cost) if ((inv.items[k] || 0) < cost[k]) return false;
  for (const k in cost) inv.items[k] -= cost[k];
  inv.structures[type] = (inv.structures[type] || 0) + 1; return true;
}
// pick a structure back up: only if you have one of that type, then refund
export function unbuild(acct, type, refund) {
  const inv = acct.inv; inv.structures = inv.structures || {};
  if (!(inv.structures[type] > 0)) return false;
  inv.structures[type]--; for (const k in refund) inv.items[k] = (inv.items[k] || 0) + refund[k];
  return true;
}
// ---- Bestiary (feature B): kill counters + ONE-TIME milestone rewards (coins + Combat XP) ----
// Normal mobs pay at 10/50/250 kills; bosses at 3/10/25 (scaled up x3). A milestone pays exactly
// once per account per mob type: the claim is recorded in inv.bestiaryClaims["type:N"] BEFORE the
// payout, so replays/re-checks are idempotent (the spec's anti-double-pay mandate).
export const BESTIARY_MILESTONES = {
  normal: { 10: { coins: 50, xp: 25 }, 50: { coins: 250, xp: 100 }, 250: { coins: 1500, xp: 400 } },
  boss: { 3: { coins: 150, xp: 75 }, 10: { coins: 750, xp: 300 }, 25: { coins: 4500, xp: 1200 } },
};
export function bestiaryKill(acct, type, isBoss) { // record one kill; pay any newly crossed milestones ONCE
  ensureEcon(acct);
  const t = String(type || "");
  if (!t) return null;
  const inv = acct.inv;
  inv.kills[t] = (inv.kills[t] | 0) + 1;
  const table = isBoss ? BESTIARY_MILESTONES.boss : BESTIARY_MILESTONES.normal;
  const paid = [];
  for (const nStr in table) {
    const n = Number(nStr), claim = t + ":" + n;
    if (inv.kills[t] < n || inv.bestiaryClaims[claim]) continue; // not reached yet, or already paid (idempotent)
    inv.bestiaryClaims[claim] = true; // mark claimed FIRST — a crash/retry can never pay twice
    acct.coins += table[n].coins;
    grantXp(acct, "combat", table[n].xp);
    paid.push({ n, coins: table[n].coins, xp: table[n].xp });
  }
  return { count: inv.kills[t], paid };
}

export function sellAll(acct) { // NPC stall: sell all produce + fish + sellable materials
  let total = 0;
  for (const c in acct.inv.produce) { const n = acct.inv.produce[c] || 0; if (n > 0) { total += n * ((CROPS[c] || {}).sell || 0); acct.inv.produce[c] = 0; } }
  for (const f in acct.inv.fish) { const n = acct.inv.fish[f] || 0; if (n > 0) { total += n * ((FISH[f] || {}).value || 0); acct.inv.fish[f] = 0; } }
  for (const k of MATERIALS) { const n = acct.inv.items[k] || 0; if (n > 0) { total += n * (FLAT_SELL[k] || 0); acct.inv.items[k] = 0; } }
  acct.coins += total; return total;
}

// the client-facing view of the authoritative economy
export function snapshot(acct) {
  const i = acct.inv;
  return { coins: acct.coins, bankCoins: i.bankCoins || 0, items: i.items, seeds: i.seeds, produce: i.produce, fish: i.fish, bank: i.bank, weaponTier: i.weaponTier, pickTier: i.pickTier, helmetTier: i.helmetTier, bodyTier: i.bodyTier, legsTier: i.legsTier, weaponsOwned: i.weaponsOwned, picksOwned: i.picksOwned, helmetsOwned: i.helmetsOwned, bodiesOwned: i.bodiesOwned, legsOwned: i.legsOwned, tools: i.tools, skills: i.skills, slotOrder: i.slotOrder || {}, crops: i.crops || {}, tilled: i.tilled || {}, kills: i.kills || {}, bestiaryClaims: i.bestiaryClaims || {}, quests: i.quests || null, mount: i.mount || null };
}

// Backpack slot positions are COSMETIC ONLY: this records which display slot each stack sits in and
// NEVER reads/writes counts or types. So a forged reorder packet can at most rearrange icons — it
// cannot dupe, mint, or convert anything (quantities stay 100% server-authoritative elsewhere).
export function reorder(acct, order) {
  if (!order || typeof order !== "object" || Array.isArray(order)) return false;
  const clean = {};
  let n = 0;
  for (const k in order) {
    if (++n > 64) break;                            // bound the map (backpack is 24 slots)
    if (typeof k !== "string" || !k || k.length > 40) continue;
    const slot = order[k] | 0;
    if (slot < 0 || slot > 23) continue;            // valid backpack slots only
    clean[k] = slot;
  }
  acct.inv.slotOrder = clean;
  return true;
}
