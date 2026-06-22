// Mobs persist + freeze across an empty period: the room no longer auto-disposes when the last
// player leaves, so re-entering a map shows the SAME mobs (frozen in place), not a fresh respawn.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-persist-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const PORT = 2611, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("mobs persist + freeze across an empty period (room does not dispose/respawn)", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Pa", token: sign("Pa"), map: "1_2" });
  await wait(700);
  const ids1 = [...r.state.mobs.keys()].sort();
  assert.ok(ids1.length > 0, "mobs spawned on first entry");
  const k = ids1[0], was = { ax: r.state.mobs.get(k).ax, ay: r.state.mobs.get(k).ay };
  await r.leave(true); await wait(900);                 // last player leaves -> room stays alive, mobs freeze
  const r2 = await new Client(URL).joinOrCreate("mytharus", { name: "Pb", token: sign("Pb"), map: "1_2" });
  await wait(700);
  const ids2 = [...r2.state.mobs.keys()].sort();
  assert.deepEqual(ids2, ids1, "same mob ids persisted — the room was NOT disposed + respawned");
  const m = r2.state.mobs.get(k);
  assert.ok(Math.abs(m.ax - was.ax) < 3 && Math.abs(m.ay - was.ay) < 3, "mob frozen ~where it stood");
  await r2.leave();
});
