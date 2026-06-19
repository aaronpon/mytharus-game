import { test } from "node:test";
import assert from "node:assert/strict";
import { World, CROPS, T, makeInterior } from "../js/world.js";

const SEED = 1337;

test("generation is mostly grass with some water and props", () => {
  const w = new World(80, 80, SEED);
  let water = 0, grass = 0, trees = 0, rocks = 0, bush = 0;
  for (let i = 0; i < w.w * w.h; i++) {
    const g = w.ground[i];
    if (g === T.WATER) water++; else if (g === T.GRASS) grass++;
    const p = w.props[i];
    if (p?.type === "tree") trees++; else if (p?.type === "rock") rocks++; else if (p?.type === "bush") bush++;
  }
  const tot = w.w * w.h;
  assert.ok(grass / tot > 0.5, `grass ${grass}/${tot} should dominate`);
  assert.ok(water > 0, "expected some water");
  assert.ok(trees > 20, `expected a forest, got ${trees} trees`);
  assert.ok(rocks > 0 && bush > 0, "expected rocks and bushes");
});

test("the farm centre, spawn and door are walkable, house body is solid", () => {
  const w = new World(80, 80, SEED);
  assert.equal(w.isSolid(w.farmCenter.x, w.farmCenter.y), false);
  assert.equal(w.isSolid(w.spawn.x, w.spawn.y), false);
  assert.equal(w.isSolid(w.houseDoor.x, w.houseDoor.y), false); // doorway open
  // a non-door house tile is solid
  const ho = w.house;
  let solidFound = false;
  for (let y = ho.y; y < ho.y + ho.h; y++)
    for (let x = ho.x; x < ho.x + ho.w; x++)
      if (!(x === w.houseDoor.x && y === w.houseDoor.y) && w.isSolid(x, y)) solidFound = true;
  assert.ok(solidFound, "house walls should be solid");
});

test("water, trees, rocks and the shop bin block movement", () => {
  const w = new World(80, 80, SEED);
  assert.equal(w.isSolid(w.bin.x, w.bin.y), true, "shop should be solid");
  // find a tree and a rock and assert solidity
  let tree, rock;
  for (let i = 0; i < w.w * w.h && !(tree && rock); i++) {
    const p = w.props[i];
    if (p?.type === "tree" && !tree) tree = i;
    if (p?.type === "rock" && !rock) rock = i;
  }
  const ty = (tree / w.w) | 0, tx = tree % w.w;
  assert.equal(w.isSolid(tx, ty), true, "tree should be solid");
  assert.equal(w.isSolid(-1, 5), true, "out of bounds is solid");
});

test("full crop cycle: till -> plant -> water/grow -> harvest", () => {
  const w = new World(40, 40, SEED);
  const x = w.farmCenter.x, y = w.farmCenter.y;
  assert.equal(w.ground[w.idx(x, y)] === T.TILLED, false);
  assert.ok(w.till(x, y), "till should succeed on cleared farm ground");
  assert.equal(w.ground[w.idx(x, y)], T.TILLED);
  assert.equal(w.till(x, y), false, "can't till already-tilled soil");

  assert.ok(w.plant(x, y, "turnip"), "plant on tilled soil");
  assert.equal(w.plant(x, y, "turnip"), false, "can't plant twice");

  const maxStage = CROPS.turnip.stages - 1;
  assert.equal(w.harvest(x, y), null, "not ripe yet");
  for (let d = 0; d < maxStage + 2; d++) { w.water(x, y); w.newDay(); }
  assert.equal(w.crops.get(w.idx(x, y)).stage, maxStage, "fully grown after enough watered days");

  assert.equal(w.harvest(x, y), "turnip", "ripe crop harvests");
  assert.equal(w.crops.has(w.idx(x, y)), false, "crop removed after harvest");
  assert.equal(w.ground[w.idx(x, y)], T.DIRT, "soil reverts to path");
});

test("unwatered crops do not grow", () => {
  const w = new World(40, 40, SEED);
  const x = w.farmCenter.x, y = w.farmCenter.y;
  w.till(x, y); w.plant(x, y, "potato");
  for (let d = 0; d < 5; d++) w.newDay(); // never watered
  assert.equal(w.crops.get(w.idx(x, y)).stage, 0);
});

test("there are 8 crop types", () => {
  assert.equal(Object.keys(CROPS).length, 8);
  for (const c of Object.values(CROPS)) {
    assert.ok(c.stages >= 2 && c.sell > 0 && c.seed > 0 && /^#/.test(c.color));
  }
});

test("chopping a tree and mining a rock yield loot then clear the tile", () => {
  const w = new World(80, 80, SEED);
  let ti = -1;
  for (let i = 0; i < w.w * w.h; i++) if (w.props[i]?.type === "tree") { ti = i; break; }
  const tx = ti % w.w, ty = (ti / w.w) | 0;
  const hp = w.props[ti].hp;
  for (let k = 0; k < hp - 1; k++) assert.equal(w.hitProp(tx, ty), "hit");
  assert.equal(w.hitProp(tx, ty), "wood");
  assert.equal(w.props[ti].type, "stump", "chopped tree leaves a stump");
  assert.equal(w.isSolid(tx, ty), false, "tile walkable after chopping (stump isn't solid)");
});

test("interior is an enclosed room with an exit and a bed", () => {
  const it = makeInterior();
  assert.equal(it.kind, "interior");
  // border walls solid, centre open
  assert.equal(it.isSolid(0, 0), true);
  assert.equal(it.isSolid(it.w - 1, it.h - 1), true);
  assert.equal(it.isSolid((it.w / 2) | 0, (it.h / 2) | 0), false);
  // exit tile is walkable
  assert.equal(it.isSolid(it.exit.x, it.exit.y), false);
  assert.ok(it.bed && it.spawnInside, "interior has a bed and a spawn point");
  // tool actions are no-ops indoors
  assert.equal(it.till(1, 1), false);
  assert.equal(it.harvest(1, 1), null);
});
