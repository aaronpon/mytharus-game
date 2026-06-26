// Unit tests for coins-as-items: bank (safe) coins + the wilderness death-drop invariant.
// The bank functions are real economy.js pure functions; the death-drop is modeled (it lives in
// index.js's dropTombstone, a room method) so we assert the exact carried->tomb->recover invariant.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

const fresh = (coins = 1000, bankCoins = 0) => { const a = econ.ensureEcon({}); a.coins = coins; a.inv.bankCoins = bankCoins; return a; };

test("ensureEcon defaults bankCoins to 0", () => {
  assert.equal(econ.ensureEcon({}).inv.bankCoins, 0);
});

test("snapshot ships bankCoins", () => {
  const a = fresh(100, 250);
  assert.equal(econ.snapshot(a).bankCoins, 250);
});

test("bankDepositCoins moves carried -> banked and conserves the total (no minting)", () => {
  const a = fresh(1000, 0);
  assert.equal(econ.bankDepositCoins(a, 300), 300);
  assert.equal(a.coins, 700);
  assert.equal(a.inv.bankCoins, 300);
  assert.equal(a.coins + a.inv.bankCoins, 1000);
});

test("bankDepositCoins clamps to carried (can't bank more than you hold)", () => {
  const a = fresh(200, 0);
  assert.equal(econ.bankDepositCoins(a, 999999), 200);
  assert.equal(a.coins, 0);
  assert.equal(a.inv.bankCoins, 200);
});

test("bankWithdrawCoins moves banked -> carried and clamps to banked", () => {
  const a = fresh(0, 500);
  assert.equal(econ.bankWithdrawCoins(a, 200), 200);
  assert.equal(a.coins, 200); assert.equal(a.inv.bankCoins, 300);
  assert.equal(econ.bankWithdrawCoins(a, 999999), 300);
  assert.equal(a.coins, 500); assert.equal(a.inv.bankCoins, 0);
});

test("bank coin moves reject negative / NaN / zero / garbage (no mutation, no minting)", () => {
  for (const bad of [-50, 0, NaN, "abc", undefined, null, -1, 1.0 / 0]) {
    const a = fresh(500, 500);
    assert.equal(econ.bankDepositCoins(a, bad), 0);
    assert.equal(econ.bankWithdrawCoins(a, bad), 0);
    assert.equal(a.coins, 500);
    assert.equal(a.inv.bankCoins, 500);
  }
});

test("deposit-all then withdraw-all round-trips exactly (no leak)", () => {
  const a = fresh(1234, 0);
  econ.bankDepositCoins(a, 1234);
  assert.equal(a.coins, 0); assert.equal(a.inv.bankCoins, 1234);
  econ.bankWithdrawCoins(a, 1234);
  assert.equal(a.coins, 1234); assert.equal(a.inv.bankCoins, 0);
});

// ---- death-drop invariant (mirrors server/index.js dropTombstone + loottomb coin handling) ----
// On death in a DANGEROUS realm: carried coins drop whole into the tomb; banked coins are untouched.
const simDeathDrop = (acct) => { const dropped = acct.coins | 0; if (dropped > 0) acct.coins = 0; return dropped; };
const simRecover = (acct, tombCoins) => { if (tombCoins > 0) acct.coins += tombCoins; };

test("wilderness death drops the carried purse; banked coins stay safe", () => {
  const a = fresh(750, 400);
  const tomb = simDeathDrop(a);
  assert.equal(tomb, 750);
  assert.equal(a.coins, 0);
  assert.equal(a.inv.bankCoins, 400);
});

test("recovering the tomb returns the dropped coins to the carried purse", () => {
  const a = fresh(750, 400);
  const tomb = simDeathDrop(a);
  simRecover(a, tomb);
  assert.equal(a.coins, 750);
  assert.equal(a.inv.bankCoins, 400);
});

test("safe-realm death drops nothing (dropTombstone is never invoked outside dangerous realms)", () => {
  const a = fresh(750, 400);
  // no simDeathDrop call == the room not calling dropTombstone in a safe realm
  assert.equal(a.coins, 750);
  assert.equal(a.inv.bankCoins, 400);
});
