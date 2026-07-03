// Bestiary (expansion feature B) — pure economy tests: per-account kill counters, milestone
// rewards paid EXACTLY once (idempotent claims), boss milestones, and the snapshot fields.
// Imports only economy.js (pure, no store) so there is NO DB and NO wipe risk.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

const fresh = () => econ.ensureEcon({});

test("ensureEcon provisions kills + bestiaryClaims, and the snapshot ships them to the client", () => {
  const a = fresh();
  assert.deepEqual(a.inv.kills, {}, "kills map starts empty");
  assert.deepEqual(a.inv.bestiaryClaims, {}, "claims map starts empty");
  econ.bestiaryKill(a, "wolf", false);
  const s = econ.snapshot(a);
  assert.equal(s.kills.wolf, 1, "kill counters ride the client snapshot");
  assert.deepEqual(s.bestiaryClaims, {}, "claims ride the snapshot too");
});

test("10 kills pays the first milestone ONCE (50c + 25xp) — never twice", () => {
  const a = fresh();
  const coins0 = a.coins;
  for (let i = 0; i < 9; i++) econ.bestiaryKill(a, "wolf", false);
  assert.equal(a.coins, coins0, "no payout before the milestone");
  assert.equal(a.inv.skills.combat.xp, 0);
  const r = econ.bestiaryKill(a, "wolf", false); // the 10th kill
  assert.equal(r.count, 10);
  assert.deepEqual(r.paid, [{ n: 10, coins: 50, xp: 25 }], "10-kill milestone pays 50c + 25xp");
  assert.equal(a.coins, coins0 + 50);
  assert.equal(a.inv.skills.combat.xp, 25);
  assert.equal(a.inv.bestiaryClaims["wolf:10"], true, "claim recorded (idempotency key)");
  const r2 = econ.bestiaryKill(a, "wolf", false); // the 11th kill must NOT re-pay
  assert.equal(r2.count, 11);
  assert.deepEqual(r2.paid, [], "milestone never pays twice");
  assert.equal(a.coins, coins0 + 50, "coins unchanged on the 11th kill");
  assert.equal(a.inv.skills.combat.xp, 25, "xp unchanged on the 11th kill");
});

test("all three normal milestones pay at 10/50/250 (50/25, 250/100, 1500/400)", () => {
  const a = fresh();
  const coins0 = a.coins;
  for (let i = 0; i < 250; i++) econ.bestiaryKill(a, "zombie", false);
  assert.equal(a.inv.kills.zombie, 250);
  assert.equal(a.coins, coins0 + 50 + 250 + 1500, "all three coin rewards paid");
  assert.equal(a.inv.skills.combat.xp, 25 + 100 + 400, "all three XP rewards paid");
  assert.ok(a.inv.bestiaryClaims["zombie:10"] && a.inv.bestiaryClaims["zombie:50"] && a.inv.bestiaryClaims["zombie:250"]);
});

test("boss milestones sit at 3/10/25 with scaled-up rewards, idempotent too", () => {
  const a = fresh();
  const coins0 = a.coins;
  let r;
  for (let i = 0; i < 3; i++) r = econ.bestiaryKill(a, "pharaoh", true);
  assert.deepEqual(r.paid, [{ n: 3, coins: 150, xp: 75 }], "3 boss kills pays 150c + 75xp");
  assert.equal(a.coins, coins0 + 150);
  for (let i = 0; i < 22; i++) r = econ.bestiaryKill(a, "pharaoh", true); // -> 25 kills (crosses 10 and 25)
  assert.equal(a.inv.kills.pharaoh, 25);
  assert.equal(a.coins, coins0 + 150 + 750 + 4500, "boss 10 + 25 milestones paid once each");
  assert.equal(a.inv.skills.combat.xp, 75 + 300 + 1200);
  econ.bestiaryKill(a, "pharaoh", true); // 26th
  assert.equal(a.coins, coins0 + 150 + 750 + 4500, "no re-pay past the last milestone");
});

test("counters are per mob type; an already-claimed type doesn't leak onto another", () => {
  const a = fresh();
  for (let i = 0; i < 10; i++) econ.bestiaryKill(a, "wolf", false);
  const coins1 = a.coins;
  for (let i = 0; i < 9; i++) econ.bestiaryKill(a, "bear", false);
  assert.equal(a.coins, coins1, "bear at 9 kills: wolf's claim doesn't pay it");
  econ.bestiaryKill(a, "bear", false);
  assert.equal(a.coins, coins1 + 50, "bear's own 10-kill milestone pays");
  assert.equal(a.inv.kills.wolf, 10);
  assert.equal(a.inv.kills.bear, 10);
});
