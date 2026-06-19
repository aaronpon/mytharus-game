import { test } from "node:test";
import assert from "node:assert/strict";
import { setupDom } from "./helpers/dom.js";
import { T } from "../js/world.js";

// Boot the REAL game (input, loop, inventory, combat, multiplayer client) under a
// DOM/canvas mock. Tests run sequentially and share this one booted instance.
const dom = setupDom();
await import("../js/main.js");
const { el, dispatchWin, flush } = dom;
const k = global.window.__mytharus;       // debug handle: { player, world, env, cam, inv, interior, inside, activeWorld }
const tile = () => ({ x: Math.round(k.player.gx), y: Math.round(k.player.gy) });
// let any in-progress grid glide finish so each test starts from rest
const settle = () => { for (let i = 0; i < 60 && k.player.moving; i++) flush(1); flush(1); };
// hold keys for exactly one grid step (begin on frame 1, release before a 2nd step)
function stepKeys(keys) {
  settle();
  keys.forEach((key) => dispatchWin("keydown", { key }));
  flush(1);
  keys.forEach((key) => dispatchWin("keyup", { key }));
  settle();
}

test("boots and starts after login (offline fallback when auth is unreachable)", async () => {
  flush(2);
  assert.equal(k.env.day, 1);
  el("username").value = "tester";
  el("password").value = "secret";
  el("start-btn").dispatch("click");
  await new Promise((r) => setTimeout(r, 0)); // let the rejected fetch settle -> offline start
  flush(2);
  const before = tile();
  stepKeys(["d"]); // proves started === true
  assert.notDeepEqual(tile(), before, "player should move after starting");
});

test("WASD steps exactly one tile along a grid axis", () => {
  const b = tile();
  stepKeys(["s"]);
  const a = tile();
  assert.equal(a.x, b.x, "S should not change gx");
  assert.equal(a.y, b.y + 1, "S should advance gy by exactly one tile");
});

test("diagonal movement (D+S) changes both axes by one", () => {
  const b = tile();
  stepKeys(["d", "s"]);
  const a = tile();
  assert.equal(a.x, b.x + 1, "diagonal should advance gx by one");
  assert.equal(a.y, b.y + 1, "diagonal should advance gy by one");
});

test("tap-to-walk routes the player toward a far tile", () => {
  settle();
  const b = tile();
  k.player.nav = { x: b.x + 4, y: b.y };
  flush(160);
  const a = tile();
  assert.ok(a.x > b.x, "player walked toward the tapped tile");
});

test("entering the door switches to the interior; the doormat exits", () => {
  const door = k.world.houseDoor, p = k.player;
  // stand on the porch in front of the door (where the player spawns)
  p.gx = p.tx = p.fromx = door.x; p.gy = p.ty = p.fromy = door.y + 1;
  p.moving = false; p.nav = null; p.moveT = 0;
  p.nav = { x: door.x, y: door.y };
  flush(40);
  assert.equal(k.inside, true, "stepping on the door enters the house");
  assert.equal(k.activeWorld.kind, "interior");
  p.nav = { x: k.interior.exit.x, y: k.interior.exit.y };
  flush(60);
  assert.equal(k.inside, false, "stepping on the doormat leaves the house");
});

test("backpack opens and closes", () => {
  const inv = el("inventory");
  assert.equal(inv.classList.contains("hidden"), true, "starts closed");
  el("inv-btn").dispatch("click");
  assert.equal(inv.classList.contains("hidden"), false, "opens on click");
  el("inv-close").dispatch("click");
  assert.equal(inv.classList.contains("hidden"), true, "closes again");
});

test("wolves spawn outdoors and the player has health", () => {
  // make sure we're outdoors for env.mobs to be populated
  if (k.inside) { /* already exited above */ }
  flush(2);
  assert.ok(Array.isArray(k.env.mobs), "env.mobs is an array");
  assert.ok(k.env.mobs.length > 0, "some wolves roam outdoors");
  assert.equal(k.player.maxHealth, 100);
  assert.ok(k.player.health > 0 && k.player.health <= 100);
});

test("the economy starts with cash and a mix of seeds (not just turnip)", () => {
  assert.equal(k.inv.money, 500);
  const seedTypes = Object.keys(k.inv.seeds).filter((s) => k.inv.seeds[s] > 0);
  assert.ok(seedTypes.length >= 2, `expected several starter seeds, got ${seedTypes}`);
});

test("save/load round-trips world, crops and inventory", () => {
  const w = k.world, fx = w.farmCenter.x, fy = w.farmCenter.y, i = w.idx(fx, fy);
  // plant a known crop and set a known balance
  w.props[i] = null; w.ground[i] = T.GRASS; w.crops.delete(i);
  assert.ok(w.till(fx, fy));
  assert.ok(w.plant(fx, fy, "potato"));
  k.inv.money = 1234;
  k.saveGame();

  // wipe live state, then load
  k.inv.money = 0;
  w.crops.clear();
  w.ground[i] = T.GRASS;
  assert.ok(k.loadGame(), "load should succeed");
  assert.equal(k.inv.money, 1234, "money restored");
  assert.equal(w.ground[i], T.TILLED, "tilled soil restored");
  assert.ok(w.crops.has(i) && w.crops.get(i).crop === "potato", "planted crop restored");
});

test("runs many frames with input churn and no runtime errors", () => {
  for (const key of ["1", "2", "3", "4", "5", "6", "i", "e", "b", " ", "-", "="]) {
    dispatchWin("keydown", { key }); flush(1); dispatchWin("keyup", { key });
  }
  el("game").dispatch("mousemove", { clientX: 640, clientY: 360 });
  el("game").dispatch("mousedown", { button: 0 });
  flush(60);
  assert.ok(true);
});
