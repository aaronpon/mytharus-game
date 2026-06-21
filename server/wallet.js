// Pluggable wallet layer. Mytharus Coins are an internal, server-authoritative
// currency (persisted in store). An external wallet (GTA cash now via RCON; a
// crypto wallet later) plugs in behind one interface, so swapping it out is a
// single-module change.
//
// SAFETY: external (GTA) cash movement is DISABLED by default. It must stay off
// until coin-earning is fully server-authoritative, otherwise a client-side coin
// hack would convert into real GTA cash. Enable only with WALLET_EXTERNAL=1 once
// the economy is locked down.
import * as store from "./store.js";

export const config = {
  // how many Mytharus Coins one unit of GTA cash is worth (separate currency w/ a rate)
  rate: Number(process.env.MYTHARUS_GTA_RATE || 10),
  externalEnabled: process.env.WALLET_EXTERNAL === "1",
};

// ---- internal Mytharus Coins (authoritative) ----
// NOTE: these do a direct DB read-modify-write. The store API is async, so they're async too.
// Before enabling the external wallet (WALLET_EXTERNAL=1) these MUST route through the room's
// per-account lock + shared in-memory account (index.js), otherwise (a) concurrent converts can
// race to a lost update, and (b) writing the DB directly would clobber an ONLINE player's
// in-memory balance. Off by default, so not yet live.
export async function getCoins(name) { return (await store.getAccount(name)).coins; }
export async function addCoins(name, delta) {
  const a = await store.getAccount(name);
  a.coins = Math.max(0, a.coins + Math.floor(delta));
  await store.saveAccount(a.name, a.coins, a.inv);
  return a.coins;
}
export async function spendCoins(name, amount) {
  amount = Math.floor(amount);
  const a = await store.getAccount(name);
  if (amount <= 0 || a.coins < amount) return false;
  a.coins -= amount;
  await store.saveAccount(a.name, a.coins, a.inv);
  return true;
}

// ---- external wallet adapter (GTA cash) ----
// Stubbed until wired to the GTA RCON economy; throws while disabled so nothing
// can move real cash by accident.
const external = {
  async balance(_name) { return null; },
  async credit(_name, _amount) { throw new Error("external wallet disabled"); },
  async debit(_name, _amount) { throw new Error("external wallet disabled"); },
};

// dir: "in" = external cash -> coins, "out" = coins -> external cash
export async function convert(name, dir, amount) {
  amount = Math.floor(amount);
  if (!(amount > 0)) return { ok: false, error: "Enter a positive amount" };
  if (!config.externalEnabled) {
    return { ok: false, error: "Conversion is not live yet — it unlocks once the economy is fully server-side." };
  }
  // Real flow (only when enabled and the economy is authoritative):
  if (dir === "in") {
    await external.debit(name, amount);
    const coins = await addCoins(name, amount * config.rate);
    return { ok: true, coins };
  } else if (dir === "out") {
    const cashOut = Math.floor(amount / config.rate);
    if (cashOut <= 0) return { ok: false, error: `Need at least ${config.rate} coins` };
    if (!(await spendCoins(name, cashOut * config.rate))) return { ok: false, error: "Not enough coins" };
    await external.credit(name, cashOut);
    return { ok: true, cashOut, coins: await getCoins(name) };
  }
  return { ok: false, error: "bad direction" };
}
