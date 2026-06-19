import { test } from "node:test";
import assert from "node:assert/strict";
import { setupDom } from "./helpers/dom.js";
import { T, CROPS } from "../js/world.js";
import { gridToWorld } from "../js/iso.js";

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
  stepKeys(["s"]); // proves started === true (S -> +gx, open ground)
  assert.notDeepEqual(tile(), before, "player should move after starting");
});

test("a single key steps exactly one tile along a grid axis (90° CCW mapping)", () => {
  const b = tile();
  stepKeys(["s"]); // S now drives +gx (down-right)
  const a = tile();
  assert.equal(a.y, b.y, "S should not change gy");
  assert.equal(a.x, b.x + 1, "S should advance gx by exactly one tile");
});

test("diagonal movement (S+A) changes both axes by one", () => {
  const b = tile();
  stepKeys(["s", "a"]); // S -> +gx, A -> +gy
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

test("fishing on the dock: cast on water then hook a catch", () => {
  const w = k.world, d = w.dock, p = k.player;
  // stand on a dock tile near the end, energy full
  const dtx = d.x + d.len - 2, dty = d.y;
  p.gx = p.tx = p.fromx = dtx; p.gy = p.ty = p.fromy = dty;
  p.moving = false; p.nav = null; p.energy = 100;
  flush(2); // camera follows the player
  // an adjacent water tile to cast at
  let wx, wy;
  for (const [ox, oy] of [[0, 1], [1, 0], [0, -1], [-1, 0]])
    if (w.ground[w.idx(dtx + ox, dty + oy)] === T.WATER) { wx = dtx + ox; wy = dty + oy; break; }
  assert.ok(wx !== undefined, "dock has water beside it");

  dispatchWin("keydown", { key: "7" }); dispatchWin("keyup", { key: "7" }); // select rod
  const wp = gridToWorld(wx, wy);
  const s = k.cam.worldToScreen(wp.x, wp.y);
  const tap = () => {
    el("game").dispatch("touchstart", { touches: [{ clientX: s.x, clientY: s.y }], changedTouches: [{ clientX: s.x, clientY: s.y }] });
    el("game").dispatch("touchend", { touches: [], changedTouches: [{ clientX: s.x, clientY: s.y }] });
  };
  tap();
  assert.ok(k.fishing && k.fishing.state === "wait", "casting starts fishing");
  assert.ok(k.player.energy < 100, "casting costs energy");

  k.fishing.state = "bite"; // force a bite, then hook it
  const before = Object.values(k.inv.fish).reduce((a, b) => a + b, 0);
  tap();
  assert.equal(k.fishing, null, "hooking ends the cast");
  assert.equal(Object.values(k.inv.fish).reduce((a, b) => a + b, 0), before + 1, "caught one fish");
});

test("eating produce restores energy", () => {
  k.player.energy = 50;
  k.inv.produce.potato = 2;
  el("inv-btn").dispatch("click"); // open inventory
  // simulate clicking the potato cell (mock element resolves via closest())
  // find/emulate a click event whose target resolves to the produce item
  const fakeCell = { dataset: { kind: "produce", id: "potato" }, closest() { return fakeCell; } };
  el("inv-body").dispatch("click", { target: fakeCell });
  assert.ok(k.player.energy > 50, "eating produce raised energy");
  assert.equal(k.inv.produce.potato, 1, "ate one potato");
  el("inv-close").dispatch("click");
});

test("market: opening near the bin, selling produce and buying seeds", () => {
  const w = k.world, p = k.player;
  p.gx = p.tx = p.fromx = w.bin.x; p.gy = p.ty = p.fromy = w.bin.y + 1;
  p.moving = false; p.nav = null;
  flush(1);
  k.inv.produce.potato = 3;
  dispatchWin("keydown", { key: "e" }); dispatchWin("keyup", { key: "e" }); // interact near bin -> open market
  assert.equal(el("shop").classList.contains("hidden"), false, "market opens near the bin");

  const m0 = k.inv.money;
  const sellCell = { dataset: { act: "sell", kind: "produce", id: "potato" }, closest: (s) => (s === ".inv-item" ? sellCell : null) };
  el("shop-body").dispatch("click", { target: sellCell });
  assert.equal(k.inv.produce.potato, 2, "sold one potato");
  assert.equal(k.inv.money, m0 + CROPS.potato.sell, "cash increased by the sale price");

  const seeds0 = k.inv.seeds.turnip, m1 = k.inv.money;
  const buyCell = { dataset: { act: "buy", id: "turnip" }, closest: (s) => (s === ".inv-item" ? buyCell : null) };
  el("shop-body").dispatch("click", { target: buyCell });
  assert.equal(k.inv.seeds.turnip, seeds0 + 1, "bought a turnip seed");
  assert.equal(k.inv.money, m1 - CROPS.turnip.seed, "cash decreased by the seed cost");
  el("shop-close").dispatch("click");
});

test("blacksmith: buying a weapon costs money and equips it", () => {
  const w = k.world, p = k.player;
  p.gx = p.tx = p.fromx = w.trader.x; p.gy = p.ty = p.fromy = w.trader.y + 1;
  p.moving = false; p.nav = null;
  k.inv.money = 500; k.player.weaponTier = 0;
  flush(1);
  dispatchWin("keydown", { key: "e" }); dispatchWin("keyup", { key: "e" }); // interact -> blacksmith
  assert.equal(el("trader").classList.contains("hidden"), false, "blacksmith opens near the trader");
  const cell = { dataset: { kind: "weapon", idx: "0" }, closest: (s) => (s === ".inv-item" ? cell : null) };
  el("trader-body").dispatch("click", { target: cell });
  assert.equal(k.player.weaponTier, 1, "wooden sword equipped");
  assert.equal(k.inv.money, 420, "money deducted by the sword price (80)");
  el("trader-close").dispatch("click");
});

test("skills: XP levels a skill up and persists through save/load", () => {
  k.player.skills.mining.xp = 0;
  assert.equal(k.lvl("mining"), 1, "starts at level 1");
  k.gainXp("mining", 100000); // plenty of XP
  const leveled = k.lvl("mining");
  assert.ok(leveled > 1, `mining should have leveled up (got ${leveled})`);
  k.saveGame();
  k.player.skills.mining.xp = 0;
  k.loadGame();
  assert.equal(k.lvl("mining"), leveled, "skill level persists across save/load");
});

test("quests: tutorial step advances and pays out on the matching action", () => {
  k.quests.tutorialStep = 0; // first step is 'chop'
  const before = k.inv.money;
  k.fireQuest("mine", {}); // wrong event -> no advance
  assert.equal(k.quests.tutorialStep, 0, "non-matching event does not advance the tutorial");
  k.fireQuest("chop", {}); // matching event
  assert.equal(k.quests.tutorialStep, 1, "matching event advances the tutorial step");
  assert.ok(k.inv.money > before, "tutorial step pays a gold reward");
});

test("quests: daily quests roll and complete with rewards", () => {
  k.rollDailies(99);
  assert.equal(k.quests.daily.length, 3, "three daily quests roll");
  const q = k.quests.daily[0];
  const before = k.inv.money;
  for (let i = 0; i < q.target; i++) k.fireQuest(q.event, {});
  assert.ok(q.done, "daily completes when its target is reached");
  assert.ok(k.inv.money > before, "completing a daily pays gold");
});

test("runs many frames with input churn and no runtime errors", () => {
  for (const key of ["1", "2", "3", "4", "5", "6", "7", "i", "e", "b", "c", " ", "-", "="]) {
    dispatchWin("keydown", { key }); flush(1); dispatchWin("keyup", { key });
  }
  el("game").dispatch("mousemove", { clientX: 640, clientY: 360 });
  el("game").dispatch("mousedown", { button: 0 });
  flush(60);
  assert.ok(true);
});
