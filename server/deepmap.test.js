// Deep-map chain regression: the deeper Wilderness rooms must create + spawn escalating mobs,
// and only the valid levels (1-3) may exist (no DoS via wildN / desertN flooding).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-deepmap-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");

const PORT = 2614, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("deep wild maps create their own rooms + spawn mobs", async () => {
  for (const m of ["wild1", "wild2", "wild3", "desert1", "desert2", "desert3"]) {
    const r = await new Client(URL).joinOrCreate("mytharus", { name: "Deep", token: sign("Deep"), map: m, combat: 99 }); // combat clears the wild gate; desert ignores it
    await wait(500);
    assert.ok(r.state.mobs.size > 0, `${m} spawned mobs (got ${r.state.mobs.size})`);
    await r.leave();
  }
});

test("deep wild rooms gate by Combat level (II=10 / III=15 / IV=20)", async () => {
  for (const [m, need] of [["wild1", 10], ["wild2", 15], ["wild3", 20]]) {
    let rejected = false; // under-level -> the join is rejected server-side
    try { const c = await new Client(URL).joinOrCreate("mytharus", { name: "Low", token: sign("Low"), map: m, combat: need - 1 }); await c.leave(); }
    catch { rejected = true; }
    assert.ok(rejected, `${m} rejected an under-level (combat ${need - 1}) join`);
    const ok = await new Client(URL).joinOrCreate("mytharus", { name: "Hi", token: sign("Hi"), map: m, combat: need }); // at the gate -> allowed
    assert.ok(ok && ok.state, `${m} allowed a combat-${need} join`);
    await ok.leave();
  }
});

test("invalid deep levels are rejected (no wild0/wild4/desert9 room flood)", async () => {
  for (const bad of ["wild0", "wild4", "wild9", "desert0", "desert4", "wild", "wild11"]) {
    let rejected = false;
    try { const c = await new Client(URL).joinOrCreate("mytharus", { name: "Bad", token: sign("Bad"), map: bad }); await c.leave(); }
    catch { rejected = true; }
    assert.ok(rejected, `map ${JSON.stringify(bad)} was rejected`);
  }
});
