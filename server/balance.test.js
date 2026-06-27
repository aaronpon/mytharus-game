// balance.js is pure (no store) -> no /tmp DB needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BALANCE, mobKillXp, maxHit } from "./balance.js";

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
