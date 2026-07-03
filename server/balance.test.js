// balance.js is pure (no store) -> no /tmp DB needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BALANCE, mobKillXp, maxHit } from "./balance.js";
import { MOB_TYPES, BIOME_SPAWN } from "../js/mobtypes.js";

test("balance defaults reproduce the current live numbers", () => {
  assert.equal(mobKillXp("wolf", 30), 12, "wolf xp = round(30 * 0.4)");
  assert.equal(mobKillXp("golem", 160), 64, "golem xp = round(160 * 0.4)");
  assert.equal(maxHit(1, 0), 4, "fists L1 = fistsBase");
  assert.equal(maxHit(1, 1), 8, "bronze L1 = weaponBase[0]");
  assert.equal(maxHit(50, 3), 22, "steel L50 = 16 + round(49/98*12) = 16 + 6");
  assert.equal(maxHit(99, 3), 28, "steel L99 = 16 + 12");
});

test("a mobXp override beats the xpPerHp rate", () => {
  const saved = BALANCE.mobXp.wolf;
  BALANCE.mobXp.wolf = 999;
  assert.equal(mobKillXp("wolf", 30), 999, "override wins");
  if (saved === undefined) delete BALANCE.mobXp.wolf; else BALANCE.mobXp.wolf = saved;
});

test("expansion mobXp overrides pin the necromancer + boss rewards", () => {
  assert.equal(mobKillXp("necromancer", MOB_TYPES.necromancer.hp), 45, "necromancer pays 45 (not hp*0.4=28)");
  assert.equal(mobKillXp("pharaoh", MOB_TYPES.pharaoh.hp), 250, "pharaoh boss pays 250 (not hp*0.4=152)");
  assert.equal(mobKillXp("obsidian", MOB_TYPES.obsidian.hp), 300, "obsidian boss pays 300 (not hp*0.4=200)");
});

test("every mob's max hit stays under the tuning ceiling (dmg <= 60)", () => {
  for (const type in MOB_TYPES) assert.ok(MOB_TYPES[type].dmg <= 60, `${type}.dmg=${MOB_TYPES[type].dmg} exceeds 60`);
});

test("every BIOME_SPAWN entry references a defined MOB_TYPES key", () => {
  for (const biome in BIOME_SPAWN) for (const type in BIOME_SPAWN[biome]) {
    assert.ok(MOB_TYPES[type], `BIOME_SPAWN.${biome} references unknown mob "${type}"`);
  }
});
