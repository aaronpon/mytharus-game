// Elite mob variants (expansion feature A) — MYTHARUS_ELITE_RATE=1 forces every eligible spawn
// elite, so the schema sync (elite flag), the hp x2.5, and the kill XP x3 are deterministic.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-elite-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_TEST_HOOKS = "1";   // testspawnmob + mobsethp for a deterministic kill
process.env.MYTHARUS_ELITE_RATE = "1";   // force EVERY non-boss non-passive spawn elite
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const { MOB_TYPES } = await import("../js/mobtypes.js");
const { mobKillXp } = await import("./balance.js");
const store = await import("./store.js");
store._reset(); // clean DB each run so the test account's Combat XP can't accumulate across runs

const PORT = 2622, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("forced elites: the elite flag syncs to clients and hp is x2.5 (bosses/passives never elite)", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Gold", token: sign("Gold"), map: "1_0" });
  await wait(600);
  let checked = 0;
  r.state.mobs.forEach((m) => {
    const def = MOB_TYPES[m.type];
    if (!def) return;
    if (def.boss || def.passive) { assert.equal(m.elite, false, `${m.type} must never roll elite`); return; }
    checked++;
    assert.equal(m.elite, true, `${m.type} is elite at rate=1 (flag synced via the Mob schema)`);
    assert.equal(m.maxHp, Math.round(def.hp * 2.5), `elite ${m.type} has hp x2.5`);
    assert.equal(m.hp, m.maxHp, "undamaged elite is at its boosted max hp");
  });
  assert.ok(checked >= 3, `saw hostile elites to check (got ${checked})`);
  await r.leave();
});

test("killing an elite pays 3x combat XP and increments the bestiary kill counter", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Slayer", token: sign("Slayer"), map: "1_0" });
  await wait(500);
  const me = () => { let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; }); return p; };
  let snap = null; r.onMessage("econ", (s) => { snap = s; });
  const p = me(); const px = Math.round(p.x), py = Math.round(p.y);
  // spawn ONE boar (hostile, NOT in the wilderness base table -> unambiguous) on an adjacent tile
  const countBoar = () => { let n = 0; r.state.mobs.forEach((m) => { if (m.type === "boar") n++; }); return n; };
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
    r.send("testspawnmob", { type: "boar", x: px + dx, y: py + dy });
    await wait(250);
    if (countBoar() > 0) break;
  }
  let id = null, mob = null; r.state.mobs.forEach((m, k) => { if (m.type === "boar" && id === null) { id = k; mob = m; } });
  assert.ok(id, "spawned a boar next to the player");
  assert.equal(mob.elite, true, "the spawned boar is elite (rate=1)");
  assert.equal(mob.maxHp, Math.round(MOB_TYPES.boar.hp * 2.5), "elite boar hp is x2.5");
  r.send("mobsethp", { id, hp: 1 }); // skip the grind; the kill still runs the whole loot/XP path
  await wait(150);
  for (let i = 0; i < 30 && r.state.mobs.has(id); i++) { r.send("attackmob", { id }); await wait(500); }
  assert.ok(!r.state.mobs.has(id), "the elite boar died");
  r.send("econ_query", {});
  for (let i = 0; i < 20 && !(snap && snap.kills && snap.kills.boar); i++) { await wait(150); r.send("econ_query", {}); }
  assert.ok(snap, "got an econ snapshot");
  const expectXp = mobKillXp("boar", MOB_TYPES.boar.hp) * 3; // elite pays x3 (18 * 3 = 54)
  assert.equal(snap.skills.combat.xp, expectXp, `elite kill paid x3 combat XP (${expectXp})`);
  assert.equal(snap.kills.boar, 1, "the bestiary kill counter incremented in the snapshot");
  assert.deepEqual(snap.bestiaryClaims, {}, "no milestone claimed at 1 kill");
  await r.leave();
});
