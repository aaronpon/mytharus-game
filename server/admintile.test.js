// Admin tile-editor: only allowlisted admins (MYTHARUS_ADMINS) may paint tiles; edits broadcast live,
// persist to the world table, and reach new clients on join. Non-admins are refused server-side.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-admintile-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_ADMINS = "adminuser"; // must be set BEFORE importing index (ADMINS parsed at load)
// Delete the DB FILE before index.js loads: its world overrides are read AT IMPORT (before the
// store._reset() below lands), so a stale DB from a prior run re-applies its building/removal edits
// in-memory — then this run's placement at (18,18) overlaps itself and the bank is pre-removed,
// breaking the asserts on every rerun. store._reset() alone can't undo the already-loaded state.
rmSync(process.env.MYTHARUS_DB, { force: true });
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset(); __resetForTests(); // clean DB + in-memory world overrides so buildings from a prior run don't leak in

const PORT = 2615, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (name) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name) });
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("admin paints a tile -> broadcast + persisted + sent to new clients; non-admin refused", async () => {
  const admin = await join("adminuser");
  const edits = []; admin.onMessage("tileedit", (o) => edits.push(o));
  await wait(400);
  admin.send("admin_settile", { x: 40, y: 40, g: 1 }); // paint SAND
  await wait(400);
  assert.ok(edits.some((o) => o.x === 40 && o.y === 40 && o.g === 1), "admin edit broadcast back");

  // a fresh client receives the override on join + is flagged non-admin
  const viewer = await join("viewer1");
  let we = null; viewer.onMessage("worldedit", (d) => we = d);
  await wait(500);
  assert.ok(we && we.overrides.some((o) => o.x === 40 && o.y === 40 && o.g === 1), "new client got the override");
  assert.equal(we.isAdmin, false, "viewer is not an admin");

  // persisted to the world table
  const w = await store.loadWorld(1337);
  assert.ok(w && w.mutations && Array.isArray(w.mutations.tiles) && w.mutations.tiles.some((o) => o.x === 40 && o.y === 40), "override persisted to store");

  // non-admin cannot edit
  const v2 = []; viewer.onMessage("tileedit", (o) => v2.push(o));
  viewer.send("admin_settile", { x: 41, y: 41, g: 1 });
  await wait(400);
  assert.equal(v2.length, 0, "non-admin tile edit refused (no broadcast)");

  await admin.leave(); await viewer.leave();
});

test("admin places a building -> broadcast + persisted + sent to new clients; non-admin refused", async () => {
  const admin = await join("adminuser");
  const edits = []; admin.onMessage("buildingedit", (o) => edits.push(o));
  await wait(400);
  admin.send("admin_setbuilding", { x: 18, y: 18, model: "store", face: "se" });
  await wait(400);
  assert.ok(edits.some((o) => o.x === 18 && o.y === 18 && o.model === "store"), "admin building broadcast back");

  const viewer = await join("viewer2");
  let we = null; viewer.onMessage("worldedit", (d) => we = d);
  await wait(500);
  assert.ok(we && Array.isArray(we.buildings) && we.buildings.some((b) => b.x === 18 && b.y === 18), "new client got the building");

  const v2 = []; viewer.onMessage("buildingedit", (o) => v2.push(o));
  viewer.send("admin_setbuilding", { x: 24, y: 24, model: "bank" });
  await wait(400);
  assert.equal(v2.length, 0, "non-admin building edit refused");

  await admin.leave(); await viewer.leave();
});

test("admin removes a CORE building + an NPC -> broadcast + persisted + sent to new clients", async () => {
  const { World } = await import("../js/world.js");
  const ref = new World(108, 108, 1337); // match the server world size (square maps)
  const bld = ref.houses.find((h) => !h.admin); // a core town building
  const npc = ref.npcs[0];
  const admin = await join("adminuser");
  const bEdits = [], nEdits = [];
  admin.onMessage("buildingedit", (o) => bEdits.push(o));
  admin.onMessage("npcedit", (o) => nEdits.push(o));
  await wait(400);
  admin.send("admin_setbuilding", { remove: true, x: bld.x + 1, y: bld.y + 1 }); // inside the core building's footprint
  admin.send("admin_setnpc", { remove: true, x: npc.x, y: npc.y });
  await wait(500);
  assert.ok(bEdits.some((o) => o.remove), "core building removal broadcast");
  assert.ok(nEdits.some((o) => o.remove), "npc removal broadcast");

  admin.send("admin_setnpc", { add: true, x: 50, y: 50, npc: "bjorn" }); // add an NPC back
  await wait(400);
  assert.ok(nEdits.some((o) => o.add && o.key === "bjorn"), "npc add broadcast");

  const w = await store.loadWorld(1337);
  assert.ok(Array.isArray(w.mutations.removed) && w.mutations.removed.some((r) => r.t === "bld"), "core building removal persisted");
  assert.ok(w.mutations.removed.some((r) => r.t === "npc"), "npc removal persisted");
  assert.ok(Array.isArray(w.mutations.npcs) && w.mutations.npcs.some((n) => n.key === "bjorn"), "npc add persisted");

  const viewer = await join("viewer3");
  let we = null; viewer.onMessage("worldedit", (d) => we = d);
  await wait(500);
  assert.ok(we && Array.isArray(we.removed) && we.removed.length >= 2, "new client receives the removals");
  assert.ok(Array.isArray(we.npcs) && we.npcs.some((n) => n.key === "bjorn"), "new client receives the added NPC");

  await admin.leave(); await viewer.leave();
});

test("a painted tile under a building survives only when applied after the building (1518 reorder)", async () => {
  const { World } = await import("../js/world.js");
  const i = new World(80, 80, 1337).idx(70, 70);
  // OLD order (paint, then build) clobbers the tile -> this was the bug
  const a = new World(80, 80, 1337); a.ground[i] = 1; a.addBuilding({ x: 69, y: 69, foot: 3, model: "store", face: "se" });
  assert.notEqual(a.ground[i], 1, "paint-then-build clobbers the painted tile (documents the bug)");
  // NEW order (build, then paint) keeps the tile -> the fix
  const b = new World(80, 80, 1337); b.addBuilding({ x: 69, y: 69, foot: 3, model: "store", face: "se" }); b.ground[i] = 1;
  assert.equal(b.ground[i], 1, "build-then-paint keeps the painted tile (the fix)");
});
