// Blood Moon surge (expansion feature C) — MYTHARUS_SURGE_MS/MYTHARUS_SURGE_DURATION_MS shrink the
// schedule so a full surge cycle (broadcast -> extra mobs -> sweep -> baseline) fits in one test.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-surge-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_SURGE_MS = "1500";           // surge fires 1.5s after room create (live: 25-35min)
process.env.MYTHARUS_SURGE_DURATION_MS = "2000";  // and lasts 2s (live: 120s)
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const store = await import("./store.js");
store._reset(); // clean DB each run (no cross-run state accumulation)

const PORT = 2623, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("a Blood Moon surge broadcasts, spawns extra mobs, then sweeps back to baseline", async () => {
  const r = await new Client(URL).joinOrCreate("mytharus", { name: "Moon", token: sign("Moon"), map: "desert1" });
  const events = [];
  r.onMessage("event", (e) => events.push({ ...e, at: Date.now() }));
  await wait(700); // initial spawns synced; surge hasn't fired yet (t=1.5s)
  const base = r.state.mobs.size;
  assert.ok(base > 0, `desert1 spawned its base table (got ${base})`);
  assert.equal(events.length, 0, "no surge before the schedule fires");

  // ---- surge starts: the bloodmoon event broadcasts with a future `until` ----
  for (let i = 0; i < 40 && !events.some((e) => e.kind === "bloodmoon" && e.until > 0); i++) await wait(150);
  const start = events.find((e) => e.kind === "bloodmoon" && e.until > 0);
  assert.ok(start, "received the {kind:'bloodmoon', until} broadcast");
  assert.ok(start.until > start.at && start.until <= start.at + 3000, "until is the surge end timestamp (~2s out)");
  await wait(400); // let the extra-spawn state patch land
  const during = r.state.mobs.size;
  assert.ok(during > base, `surge added extra mobs (${base} -> ${during})`);

  // ---- surge ends: extras are swept, an all-clear (until:0) broadcasts, population = baseline ----
  for (let i = 0; i < 40 && !events.some((e) => e.kind === "bloodmoon" && e.until === 0); i++) await wait(150);
  assert.ok(events.some((e) => e.kind === "bloodmoon" && e.until === 0), "received the surge-end all-clear");
  await wait(400); // let the sweep patch land (well before the NEXT surge at end+1.5s)
  assert.equal(r.state.mobs.size, base, "population returned exactly to baseline (all surge mobs removed)");
  await r.leave();
});
