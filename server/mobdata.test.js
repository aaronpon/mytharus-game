// Pure data-consistency checks for the mob expansion (js/mobtypes.js) — no server boot.
// Guards the contract between the spawn tables, the loot tables and the economy: a typo'd
// spawn key would silently spawn nothing, and a typo'd drop id would mint an unsellable item.
//
// TODO: once the client worker lands the new MOB_MODELS + LEG_H entries in js/voxelmodels.js,
// also assert every MOB_TYPES key has a voxel model + leg height defined (they'd render as
// wolves otherwise).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOB_TYPES, BIOME_SPAWN } from "../js/mobtypes.js";
import * as econ from "./economy.js";

test("the 9 expansion mobs exist in MOB_TYPES", () => {
  for (const t of ["bat", "spider", "treant", "yeti", "cobra", "imp", "necromancer", "pharaoh", "obsidian"]) {
    const def = MOB_TYPES[t];
    assert.ok(def, `MOB_TYPES.${t} defined`);
    assert.ok(def.hp > 0 && def.speed > 0 && def.attackCd > 0 && typeof def.label === "string", `${t} has sane core stats`);
  }
});

test("every key referenced in BIOME_SPAWN exists in MOB_TYPES", () => {
  for (const biome in BIOME_SPAWN) for (const type in BIOME_SPAWN[biome]) {
    assert.ok(MOB_TYPES[type], `BIOME_SPAWN.${biome} references unknown mob "${type}"`);
    assert.ok(Number.isInteger(BIOME_SPAWN[biome][type]) && BIOME_SPAWN[biome][type] > 0, `BIOME_SPAWN.${biome}.${type} is a positive count`);
  }
});

test("the NEW cave table spawns bats", () => {
  assert.ok(BIOME_SPAWN.cave && BIOME_SPAWN.cave.bat >= 1, "cave table has bats");
});

test("every loot-table drop id is a known item the economy can hold AND price", () => {
  for (const type in MOB_TYPES) {
    const drops = MOB_TYPES[type].drops;
    if (drops === undefined) continue;
    assert.ok(Array.isArray(drops), `${type}.drops is an array`);
    for (const d of drops) {
      assert.ok(d && typeof d.id === "string" && d.id, `${type} drop has an id`);
      assert.ok(Array.isArray(d.n) && d.n.length === 2 && Number.isInteger(d.n[0]) && Number.isInteger(d.n[1]) && d.n[0] >= 1 && d.n[1] >= d.n[0], `${type} drop "${d.id}" has a valid [min,max]`);
      assert.ok(d.p > 0 && d.p <= 1, `${type} drop "${d.id}" has a valid probability`);
      // "known" = the economy can give it and it has a flat NPC sell price (so it isn't a dead id)
      const a = econ.ensureEcon({});
      assert.ok(econ.give(a, d.id, 1), `${type} drop "${d.id}" can be given`);
      assert.ok(econ.sell(a, d.id, 1) > 0, `${type} drop "${d.id}" has a FLAT_SELL price (known item)`);
    }
  }
});

test("boss mobs respawn on a slow clock (boss => respawnMs >= 60s)", () => {
  let bosses = 0;
  for (const type in MOB_TYPES) {
    const def = MOB_TYPES[type];
    if (!def.boss) { assert.ok(def.respawnMs === undefined, `non-boss ${type} rides the default 8s respawn`); continue; }
    bosses++;
    assert.ok(Number.isFinite(def.respawnMs) && def.respawnMs >= 60000, `boss ${type} respawnMs >= 60000 (got ${def.respawnMs})`);
  }
  assert.ok(bosses >= 2, "the pharaoh + obsidian golem bosses exist");
});
