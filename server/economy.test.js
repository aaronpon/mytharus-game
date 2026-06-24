// Unit tests for the server-authoritative economy (pure functions, no Colyseus).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

const fresh = () => econ.ensureEcon({});

test("ensureEcon provisions starting coins, seeds, and zeroed materials", () => {
  const a = fresh();
  assert.equal(a.coins, econ.STARTING_COINS);
  assert.equal(a.inv.seeds.turnip, econ.STARTER_SEEDS.turnip);
  assert.equal(a.inv.items.wood, 0);
  assert.ok(a.inv.bank && a.inv.weaponsOwned);
});

test("gather adds a server-fixed amount (client can't dictate it)", () => {
  const a = fresh();
  const r = econ.gather(a, "wood");
  assert.deepEqual(r, { item: "wood", amt: 2 });
  assert.equal(a.inv.items.wood, 2);
  assert.equal(econ.gather(a, "nonsense"), null, "unknown gather kind is ignored");
});

test("sell removes items and pays coins, clamped to what you own", () => {
  const a = fresh();
  a.inv.items.wood = 3;
  const got = econ.sell(a, "wood", 999); // asking for more than owned
  assert.equal(got, 3 * 8, "paid for only the 3 owned at 8 each");
  assert.equal(a.inv.items.wood, 0);
  assert.equal(a.coins, econ.STARTING_COINS + 24);
});

test("deposit/withdraw move items between backpack and bank, never creating any", () => {
  const a = fresh();
  a.inv.items.stone = 10;
  econ.deposit(a, "stone", 6);
  assert.equal(a.inv.items.stone, 4);
  assert.equal(a.inv.bank.stone, 6);
  econ.withdraw(a, "stone", 100); // clamp to banked
  assert.equal(a.inv.bank.stone || 0, 0);
  assert.ok(!("stone" in a.inv.bank), "an emptied vault stack is removed so its slot frees up");
  assert.equal(a.inv.items.stone, 10);
});

test("bank is capped at 64 distinct stacks; topping up an existing stack still works", () => {
  const a = fresh();
  for (let i = 0; i < econ.BANK_SLOTS; i++) a.inv.bank["k" + i] = 1; // vault already full (64 stacks)
  a.inv.items.stone = 10;
  assert.equal(econ.deposit(a, "stone", 5), 0, "a NEW stack is refused when the vault is full");
  assert.equal(a.inv.items.stone, 10, "the refused deposit took nothing");
  delete a.inv.bank.k0; a.inv.bank.stone = 2; // stone now holds a slot -> topping it up is allowed even at the cap
  assert.ok(econ.deposit(a, "stone", 5) > 0, "can add to an existing stack when the vault is full");
  assert.equal(a.inv.bank.stone, 7);
});

test("buyGear charges coins once and equips; sellGear refunds half", () => {
  const a = fresh();
  a.coins = 1000;
  assert.ok(econ.buyGear(a, "weapon", 0)); // wooden sword, 80
  assert.equal(a.coins, 920);
  assert.deepEqual(a.inv.weaponsOwned, [1]);
  assert.equal(a.inv.weaponTier, 1);
  assert.ok(!econ.buyGear({ ...a, coins: 10, inv: { ...a.inv, weaponsOwned: [] } }, "weapon", 2), "can't afford -> refused");
  econ.sellGear(a, "weapon", 0);
  assert.equal(a.coins, 960, "refunded 40 (half of 80)");
  assert.equal(a.inv.weaponTier, 0);
});

test("buyGear handles pickaxes (bronze/iron/steel -> pickTier, server-authoritative)", () => {
  const a = fresh();
  a.coins = 1000;
  assert.ok(econ.buyGear(a, "pick", 1)); // iron pickaxe = 200
  assert.equal(a.coins, 800, "charged 200 for the iron pickaxe");
  assert.deepEqual(a.inv.picksOwned, [2]);
  assert.equal(a.inv.pickTier, 2, "iron pickaxe -> pickTier 2");
  assert.equal(econ.snapshot(a).pickTier, 2, "pickTier is in the client snapshot");
  econ.sellGear(a, "pick", 1);
  assert.equal(a.inv.pickTier, 0, "selling the equipped pickaxe unequips it");
});

test("grantTool persists NPC tools (survive disconnect) + rides the snapshot", () => {
  const a = fresh();
  assert.ok(econ.grantTool(a, "axe"));
  assert.ok(econ.grantTool(a, "pick"));
  assert.ok(!econ.grantTool(a, "wand"), "unknown tool id refused");
  assert.equal(a.inv.tools.axe, true);
  assert.deepEqual(econ.snapshot(a).tools, { axe: true, pick: true }, "granted tools are in the client snapshot");
});

test("equipment drops on death (stripEquipment) and loots back (restoreEquipment)", () => {
  const a = fresh();
  a.inv.weaponsOwned = [1, 2]; a.inv.weaponTier = 2;
  a.inv.picksOwned = [1]; a.inv.pickTier = 1;
  a.inv.tools = { axe: true, pick: true };
  const loot = econ.stripEquipment(a);
  assert.deepEqual(a.inv.weaponsOwned, [], "weapons cleared on death");
  assert.equal(a.inv.weaponTier, 0, "weapon unequipped on death");
  assert.deepEqual(a.inv.tools, {}, "tools cleared on death");
  assert.ok(loot["@w1"] && loot["@w2"] && loot["@k1"] && loot["@taxe"] && loot["@tpick"], "all gear+tools are in the loot");
  for (const k in loot) { assert.ok(econ.isEquipKey(k)); econ.restoreEquipment(a, k); }
  assert.deepEqual(a.inv.weaponsOwned.sort(), [1, 2], "weapons restored on loot");
  assert.deepEqual(a.inv.picksOwned, [1], "picks restored on loot");
  assert.ok(a.inv.tools.axe && a.inv.tools.pick, "tools restored on loot");
});

test("buySeed refuses when broke", () => {
  const a = fresh();
  a.coins = 0;
  assert.ok(!econ.buySeed(a, "turnip"));
  a.coins = 100;
  assert.ok(econ.buySeed(a, "turnip"));
  assert.equal(a.coins, 80); // turnip seed = 20
});
