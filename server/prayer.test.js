// Prayer skill: mobs drop Bones, bury a Bone for Prayer XP. Pure economy.js tests (no store import,
// so no DB risk) — env set defensively per the test-DB rule.
process.env.MYTHARUS_DB = "/tmp/mytharus-prayer-test.db";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

const acct = () => econ.ensureEcon({ name: "p", coins: 0, inv: { __init: true } });

test("ensureEcon inits the bones item + the prayer skill", () => {
  const a = acct();
  assert.equal(a.inv.items.bones, 0);
  assert.ok(a.inv.skills.prayer && a.inv.skills.prayer.xp === 0);
});

test("bury consumes one bone and grants 15 Prayer XP", () => {
  const a = acct(); a.inv.items.bones = 3;
  const r = econ.bury(a);
  assert.equal(a.inv.items.bones, 2, "one bone consumed");
  assert.equal(a.inv.skills.prayer.xp, 15, "15 prayer xp");
  assert.equal(r.id, "prayer");
});

test("bury with no bones is a no-op (null), no XP", () => {
  const a = acct();
  assert.equal(econ.bury(a), null);
  assert.equal(a.inv.skills.prayer.xp, 0);
});

test("burying many bones levels Prayer up and reports the level-up", () => {
  const a = acct(); a.inv.items.bones = 100;
  let leveled = false;
  for (let i = 0; i < 100; i++) { const r = econ.bury(a); if (r && r.after > r.before) leveled = true; }
  assert.ok(econ.skillLevel(a.inv.skills.prayer.xp) > 1, "prayer leveled past 1");
  assert.ok(leveled, "a level-up was reported by bury");
});

test("a mob kill grants a Bone via econ.give (mirrors the index.js kill path)", () => {
  const a = acct();
  econ.give(a, "bones", 1);
  assert.equal(a.inv.items.bones, 1);
});

test("bones are a sellable material + ride the snapshot's skills", () => {
  const a = acct(); a.inv.items.bones = 5;
  assert.ok(econ.sellAll(a) > 0, "sellAll paid for bones");
  assert.equal(a.inv.items.bones, 0, "bones sold by sellAll");
  assert.ok(econ.snapshot(acct()).skills.prayer, "prayer skill is in the snapshot");
});
