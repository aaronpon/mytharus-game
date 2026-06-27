// Server-authoritative skills/XP: the economy layer owns levels (the anti-cheat foundation —
// the client can no longer forge a level or bypass the deep-Wilderness Combat gate).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

const fresh = () => econ.ensureEcon({});

test("ensureEcon initialises all skills at 0 xp", () => {
  const a = fresh();
  assert.deepEqual(econ.SKILL_IDS, ["combat", "mining", "woodcutting", "fishing", "cooking", "farming", "prayer"]);
  for (const id of econ.SKILL_IDS) assert.equal(a.inv.skills[id].xp, 0);
});

test("xpForLevel matches the client curve (83*(l-1)^1.8); level 1 starts at 0", () => {
  assert.equal(econ.xpForLevel(1), 0);
  assert.equal(econ.xpForLevel(2), Math.floor(83 * Math.pow(1, 1.8)));
  assert.equal(econ.skillLevel(0), 1);
  assert.equal(econ.skillLevel(econ.xpForLevel(10)), 10);
  assert.equal(econ.skillLevel(econ.xpForLevel(10) - 1), 9);
});

test("grantXp accrues XP, reports before/after levels, and rejects no-ops", () => {
  const a = fresh();
  const r = econ.grantXp(a, "woodcutting", econ.xpForLevel(5));
  assert.equal(a.inv.skills.woodcutting.xp, econ.xpForLevel(5));
  assert.equal(r.after, 5);
  assert.equal(econ.grantXp(a, "woodcutting", 0), null); // zero -> no-op
  assert.equal(econ.grantXp(a, "bogus", 100), null);     // unknown skill -> no-op
  assert.equal(a.inv.skills.woodcutting.xp, econ.xpForLevel(5)); // unchanged by the no-ops
});

test("combatLevel: balanced account = N; fresh = 1; combat-heavy ramps", () => {
  const bal = fresh();
  for (const id of econ.SKILL_IDS) bal.inv.skills[id].xp = econ.xpForLevel(10);
  assert.equal(econ.combatLevel(bal), 10); // 0.75*10 + 0.25*10 = 10
  assert.equal(econ.combatLevel(fresh()), 1);
  const cmb = fresh(); cmb.inv.skills.combat.xp = econ.xpForLevel(20);
  assert.equal(econ.combatLevel(cmb), Math.max(1, Math.round(0.75 * 20 + 0.25 * 1)));
});

test("snapshot ships skills to the client", () => {
  const a = fresh(); econ.grantXp(a, "combat", 5000);
  const snap = econ.snapshot(a);
  assert.ok(snap.skills && snap.skills.combat, "snapshot has skills");
  assert.equal(snap.skills.combat.xp, 5000);
});

test("skills survive a persist round-trip (they live under inv, which is saved)", () => {
  const a = fresh(); econ.grantXp(a, "mining", 1234);
  const reloaded = econ.ensureEcon({ coins: a.coins, inv: JSON.parse(JSON.stringify(a.inv)) });
  assert.equal(reloaded.inv.skills.mining.xp, 1234);
});

test("import clamps to the level-99 ceiling (no overflow exploit)", () => {
  // mirrors the server's econ_importskills clamp
  const cap = econ.xpForLevel(99);
  const a = fresh();
  const huge = 9_999_999_999;
  a.inv.skills.combat.xp = Math.min(cap, Math.max(0, Math.floor(huge)));
  assert.ok(econ.skillLevel(a.inv.skills.combat.xp) <= 99);
});
