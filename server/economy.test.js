// Unit tests for the server-authoritative economy (pure functions, no Colyseus).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

const fresh = () => econ.ensureEcon({});

test("fishing species is SERVER-rolled, not client-chosen (no goldfish coin faucet)", () => {
  const a = fresh();
  const counts = {};
  // the client asks for the 450-value Golden Fish every cast; catchFish must ignore that and roll.
  for (let i = 0; i < 300; i++) { const f = econ.catchFish(a, "goldfish"); counts[f] = (counts[f] || 0) + 1; }
  assert.ok((counts.goldfish || 0) < 60, `goldfish must stay rare despite the client asking (got ${counts.goldfish || 0}/300, expect ~4)`);
  assert.ok((counts.sardine || 0) + (counts.minnow || 0) > 100, "common fish must dominate a fair roll");
  assert.equal(Object.values(counts).reduce((s, n) => s + n, 0), 300, "every cast still yields exactly one fish");
});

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
  assert.equal(got, 3 * 2, "paid for only the 3 owned at 2 each");
  assert.equal(a.inv.items.wood, 0);
  assert.equal(a.coins, econ.STARTING_COINS + 6);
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

test("new mob-drop items give/take/sell at the spec prices (incl. boss trophies)", () => {
  const a = fresh();
  for (const [id, price] of [["silk", 18], ["venom", 45], ["pelt", 120], ["ember", 25], ["ankh", 500], ["obsidian", 220]]) {
    assert.equal(a.inv.items[id], 0, `${id} is zero-initialised by ensureEcon`);
    assert.ok(econ.give(a, id, 2), `give 2 ${id}`);
    assert.equal(econ.count(a, id), 2);
    assert.ok(econ.take(a, id, 1), `take 1 ${id}`);
    assert.ok(!econ.take(a, id, 5), `take is all-or-nothing (only 1 ${id} left)`);
    const coins = a.coins;
    assert.equal(econ.sell(a, id, 1), price, `${id} sells for ${price}`);
    assert.equal(a.coins, coins + price);
    assert.equal(econ.count(a, id), 0);
  }
});

test("sellAll vends silk/pelt/venom/ember but NEVER the boss trophies (ankh/obsidian)", () => {
  const a = fresh();
  a.inv.items.silk = 2; a.inv.items.pelt = 1; a.inv.items.venom = 1; a.inv.items.ember = 2;
  a.inv.items.ankh = 1; a.inv.items.obsidian = 3;
  const got = econ.sellAll(a);
  assert.equal(got, 2 * 18 + 1 * 120 + 1 * 45 + 2 * 25, "paid for silk+pelt+venom+ember only");
  assert.equal(a.inv.items.silk, 0); assert.equal(a.inv.items.pelt, 0);
  assert.equal(a.inv.items.venom, 0); assert.equal(a.inv.items.ember, 0);
  assert.equal(a.inv.items.ankh, 1, "sellAll must not vend an Ankh (explicit-init like bond)");
  assert.equal(a.inv.items.obsidian, 3, "sellAll must not vend Obsidian");
});

test("antifire potion craft is all-or-nothing (2 ember + 1 venom + 80c; partial takes NOTHING)", () => {
  const a = fresh();
  a.coins = 1000;
  assert.equal(a.inv.items.antifirePotion, 0, "antifirePotion is zero-initialised by ensureEcon");
  assert.equal(econ.buyPotion(a, "antifire"), false, "no ingredients -> refused");
  assert.equal(a.coins, 1000, "refusal spends no coins");
  a.inv.items.ember = 2; // venom still missing
  assert.equal(econ.buyPotion(a, "antifire"), false, "partial ingredients -> refused");
  assert.equal(a.inv.items.ember, 2, "all-or-nothing: the embers were NOT consumed on refusal");
  assert.equal(a.coins, 1000);
  a.inv.items.venom = 1;
  a.coins = 50; // ingredients complete but broke
  assert.equal(econ.buyPotion(a, "antifire"), false, "can't afford the 80c fee -> refused");
  assert.equal(a.inv.items.ember, 2, "broke refusal consumed no ingredients either");
  assert.equal(a.inv.items.venom, 1);
  a.coins = 100; // now everything is in place
  assert.equal(econ.buyPotion(a, "antifire"), true);
  assert.equal(a.coins, 20, "charged the 80c craft fee");
  assert.equal(a.inv.items.ember, 0, "consumed 2 ember");
  assert.equal(a.inv.items.venom, 0, "consumed 1 venom");
  assert.equal(a.inv.items.antifirePotion, 1, "crafted one Antifire Potion");
  assert.equal(econ.drinkPotion(a, "antifire"), true, "drinkable like any potion");
  assert.equal(a.inv.items.antifirePotion, 0);
});

test("antifire potion survives sellAll (consumable, not a material)", () => {
  const a = fresh();
  a.coins = 200; a.inv.items.ember = 2; a.inv.items.venom = 1;
  assert.ok(econ.buyPotion(a, "antifire"));
  econ.sellAll(a);
  assert.equal(a.inv.items.antifirePotion, 1, "sellAll never vends a potion");
});

test("buySeed refuses when broke", () => {
  const a = fresh();
  a.coins = 0;
  assert.ok(!econ.buySeed(a, "turnip"));
  a.coins = 100;
  assert.ok(econ.buySeed(a, "turnip"));
  assert.equal(a.coins, 80); // turnip seed = 20
});
