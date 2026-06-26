// Unit tests for the 3-slot armor system (helmet / body / legs), server-authoritative.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

const fresh = () => econ.ensureEcon({});

test("buy each of the 9 armor pieces: coins deducted, owned, equipped", () => {
  const a = fresh(); a.coins = 100000;
  for (const kind of ["helmet", "body", "legs"]) {
    for (let idx = 0; idx < 3; idx++) {
      const before = a.coins;
      assert.ok(econ.buyGear(a, kind, idx), `buy ${kind} tier ${idx + 1}`);
      assert.ok(a.coins < before, `${kind} tier ${idx + 1} costs coins`);
    }
  }
  assert.deepEqual(a.inv.helmetsOwned.slice().sort(), [1, 2, 3]);
  assert.deepEqual(a.inv.bodiesOwned.slice().sort(), [1, 2, 3]);
  assert.deepEqual(a.inv.legsOwned.slice().sort(), [1, 2, 3]);
  assert.equal(a.inv.helmetTier, 3);
  assert.equal(a.inv.bodyTier, 3);
  assert.equal(a.inv.legsTier, 3);
});

test("armorReduce sums the slots; full tier-3 = 0.60, body-only tier-3 = 0.36, capped at 0.6", () => {
  const a = fresh();
  assert.equal(econ.armorReduce(a.inv), 0, "no armor = 0");
  a.inv.bodyTier = 3;
  assert.ok(Math.abs(econ.armorReduce(a.inv) - 0.36) < 1e-9, "body-only tier3 = 0.36");
  a.inv.helmetTier = 3; a.inv.legsTier = 3;
  assert.equal(econ.armorReduce(a.inv), 0.6, "full tier-3 set = 0.60");
  a.inv.helmetTier = 9; a.inv.bodyTier = 9; a.inv.legsTier = 9;
  assert.equal(econ.armorReduce(a.inv), 0.6, "capped at 0.6");
});

test("equip toggles, and selling refunds + unequips", () => {
  const a = fresh(); a.coins = 100000;
  econ.buyGear(a, "helmet", 1); // iron helmet, auto-equipped
  assert.equal(a.inv.helmetTier, 2);
  econ.equipGear(a, "helmet", 1); // tap again -> unequip
  assert.equal(a.inv.helmetTier, 0);
  const before = a.coins;
  assert.ok(econ.sellGear(a, "helmet", 1));
  assert.ok(a.coins > before, "selling refunds coins");
  assert.ok(!a.inv.helmetsOwned.includes(2), "no longer owned");
});

test("migration: old single armorTier/armorsOwned -> body slot (once)", () => {
  const a = econ.ensureEcon({ inv: { armorTier: 3, armorsOwned: [1, 2, 3] } });
  assert.equal(a.inv.bodyTier, 3, "armorTier -> bodyTier");
  assert.deepEqual(a.inv.bodiesOwned.slice().sort(), [1, 2, 3], "armorsOwned -> bodiesOwned");
  assert.equal(a.inv.armorTier, 0, "legacy armorTier cleared");
  assert.deepEqual(a.inv.armorsOwned, [], "legacy armorsOwned cleared");
});

test("snapshot ships the 3 tiers + owned arrays (no single armorTier)", () => {
  const a = fresh(); a.inv.helmetTier = 1; a.inv.bodyTier = 2; a.inv.legsTier = 3;
  const s = econ.snapshot(a);
  assert.equal(s.helmetTier, 1);
  assert.equal(s.bodyTier, 2);
  assert.equal(s.legsTier, 3);
  assert.ok(Array.isArray(s.helmetsOwned) && Array.isArray(s.bodiesOwned) && Array.isArray(s.legsOwned));
});

test("death strip drops all 3 pieces + restore puts them back", () => {
  const a = fresh(); a.coins = 100000;
  econ.buyGear(a, "helmet", 0); // tier 1
  econ.buyGear(a, "body", 1);   // tier 2
  econ.buyGear(a, "legs", 2);   // tier 3
  const loot = econ.stripEquipment(a);
  assert.ok(loot["@h1"] && loot["@b2"] && loot["@l3"], "all 3 pieces drop into the tombstone");
  assert.equal(a.inv.helmetTier, 0);
  assert.equal(a.inv.bodyTier, 0);
  assert.equal(a.inv.legsTier, 0);
  econ.restoreEquipment(a, "@h1");
  econ.restoreEquipment(a, "@b2");
  econ.restoreEquipment(a, "@l3");
  assert.ok(a.inv.helmetsOwned.includes(1) && a.inv.bodiesOwned.includes(2) && a.inv.legsOwned.includes(3), "restored to the right slots");
  econ.restoreEquipment(a, "@a3"); // legacy armor tombstone -> body slot
  assert.ok(a.inv.bodiesOwned.includes(3), "legacy @a restores to body");
});
