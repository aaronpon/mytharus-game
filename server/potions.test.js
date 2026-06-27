// Potion economy tests — buy/drink + the sellAll exclusion. Imports only economy.js (pure,
// no store) so there is NO DB and NO wipe risk (see the 2026-06-26 prod-wipe incident).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

const acct = (coins = 1000) => { const a = econ.ensureEcon({ coins: 0, inv: { __init: true } }); a.coins = coins; return a; };

test("buyPotion deducts coins + gives the potion", () => {
  const a = acct(1000);
  assert.equal(econ.buyPotion(a, "strength"), true);
  assert.equal(a.coins, 880); // 1000 - 120
  assert.equal(a.inv.items.strengthPotion, 1);
  assert.equal(econ.buyPotion(a, "regen"), true);
  assert.equal(a.coins, 800); // 880 - 80
  assert.equal(a.inv.items.regenPotion, 1);
});

test("buyPotion rejects when broke or invalid (no coins spent, no item)", () => {
  const a = acct(50);
  assert.equal(econ.buyPotion(a, "strength"), false); // 50 < 120
  assert.equal(a.coins, 50);
  assert.equal(a.inv.items.strengthPotion, 0);
  assert.equal(econ.buyPotion(a, "bogus"), false);
});

test("drinkPotion consumes exactly one; no-op when none left", () => {
  const a = acct(1000); econ.buyPotion(a, "strength");
  assert.equal(econ.drinkPotion(a, "strength"), true);
  assert.equal(a.inv.items.strengthPotion, 0);
  assert.equal(econ.drinkPotion(a, "strength"), false); // empty -> no-op
});

test("potions survive sellAll (consumables, not MATERIALS)", () => {
  const a = acct(1000); econ.buyPotion(a, "strength"); econ.buyPotion(a, "regen");
  econ.sellAll(a);
  assert.equal(a.inv.items.strengthPotion, 1, "strength potion not sold");
  assert.equal(a.inv.items.regenPotion, 1, "regen potion not sold");
});
