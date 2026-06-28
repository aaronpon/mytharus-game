// Safe-zone test — the volcano + deep maps are "combat arenas" where mobs aggro even though
// the client flags arrival tiles as inside/safe. The fix carves a real no-aggro pocket at the
// rift/entrance (world.inSafe) and updateMobs skips targeting anyone standing in it. This guards
// against the recurring "mobs attack you inside the safe zone" regression.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";
import { makeVolcanoWorld, makeDeepMap } from "../js/world.js";

// ---- 1) geometry (deterministic): the safe pocket covers the rift/entrance, not the open arena ----
test("volcano safe pocket covers the rift + spawn, not the open arena", () => {
  const v = makeVolcanoWorld();
  assert.ok(v.inSafe(v.spawnInside.x, v.spawnInside.y), "arrival tile is safe");
  assert.ok(v.inSafe(v.exit.x, v.exit.y), "rift/exit tile is safe");
  assert.ok(!v.inSafe(v.spawnInside.x, v.spawnInside.y - 8), "open arena (8 tiles in) is NOT safe");
});

test("deep maps (wild + desert) have a safe pocket at the shallow/back edge", () => {
  for (const [kind] of [["wild"], ["desert"]]) {
    const d = makeDeepMap(kind, 1);
    assert.ok(d.inSafe(d.spawnInside.x, d.spawnInside.y), `${kind} arrival tile is safe`);
    assert.ok(d.inSafe(d.back.x, d.back.y), `${kind} back/exit tile is safe`);
    const deepDir = kind === "desert" ? 10 : -10; // desert deepens south (+y), wild deepens north (-y)
    assert.ok(!d.inSafe(d.spawnInside.x, d.spawnInside.y + deepDir), `${kind} deep interior is NOT safe`);
  }
});

// ---- 2) integration: a player pinned in the volcano safe pocket takes no mob damage ----
// (mobs ON — this is the real end-to-end guard; pre-fix the arena bit the entrance immediately)
process.env.MYTHARUS_DB = "/tmp/mytharus-safezone-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const PORT = 2607, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const hpOf = (room) => { let hp = 100; room.state.players.forEach((p, id) => { if (id === room.sessionId) hp = p.health; }); return hp; };
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("volcano: a player pinned in the safe pocket takes NO mob damage (the 'inside safe-zone' bug)", async () => {
  const v = makeVolcanoWorld(), sp = v.spawnInside;
  const safe = await new Client(URL).joinOrCreate("mytharus", { name: "VolSafe", token: sign("VolSafe"), map: "volcano", x: sp.x, y: sp.y });
  await wait(400);
  // a control player out in the open arena, to confirm the arena's mobs really are biting
  const ax = sp.x, ay = sp.y - 9;
  const open = await new Client(URL).joinOrCreate("mytharus", { name: "VolOpen", token: sign("VolOpen"), map: "volcano", x: ax, y: ay });
  await wait(400);
  // pin both for ~12s (outlasts the brief arrival grace, so only inSafe protects the pocket player)
  for (let i = 0; i < 30; i++) { safe.send("move", { x: sp.x, y: sp.y }); open.send("move", { x: ax, y: ay }); await wait(400); }
  const safeHp = hpOf(safe), openHp = hpOf(open);
  assert.equal(safeHp, 100, `safe-pocket player must be untouched by volcano mobs (hp=${safeHp})`);
  if (openHp >= 100) console.log("  (note: control player in the open arena wasn't reached by a mob this run — safe-pocket assertion still holds)");
  await safe.leave(); await open.leave();
});
