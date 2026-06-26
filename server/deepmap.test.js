// Deep-map chain regression: the deeper Wilderness rooms must create + spawn escalating mobs,
// only valid levels (1-3) may exist (no DoS via wildN / desertN flooding), AND the Combat-level
// gate is now SERVER-AUTHORITATIVE — it reads the account's own skills, not a client claim.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-deepmap-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_TEST_HOOKS = "1"; // enables econ_testxp so the suite can level an account authoritatively
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");

const PORT = 2614, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

// Level an account's Combat via the authoritative server path (econ_testxp -> grantXp -> persisted),
// then disconnect so the next join reads the persisted, leveled account. ~50000 combat XP clears every
// wild gate (II=10 / III=15 / IV=20) under the 83*(l-1)^1.8 xp curve (combatLevel = 0.75*combat + 0.25*support).
async function levelCombat(name, xp = 50000) {
  const token = sign(name);
  const surf = await new Client(URL).joinOrCreate("mytharus", { name, token, map: "1_1" }); // surface: no gate
  surf.send("econ_testxp", { id: "combat", xp });
  await wait(300); // grant -> afterEcon -> write-behind persist
  await surf.leave();
  await wait(300); // release/persist settles
  return token;
}

test("deep wild maps create their own rooms + spawn mobs (when leveled)", async () => {
  const token = await levelCombat("Deep");
  for (const m of ["wild1", "wild2", "wild3", "desert1", "desert2", "desert3"]) {
    const r = await new Client(URL).joinOrCreate("mytharus", { name: "Deep", token, map: m }); // wild gated by account skills; desert ungated
    await wait(500);
    assert.ok(r.state.mobs.size > 0, `${m} spawned mobs (got ${r.state.mobs.size})`);
    await r.leave();
    await wait(150);
  }
});

test("deep wild gate is SERVER-AUTHORITATIVE: under-level rejected even if the client claims high combat", async () => {
  for (const [m, need] of [["wild1", 10], ["wild2", 15], ["wild3", 20]]) {
    // a FRESH account (Combat 1) is rejected — and a forged options.combat:99 claim does NOT help
    let rejected = false;
    try { const c = await new Client(URL).joinOrCreate("mytharus", { name: "Low" + need, token: sign("Low" + need), map: m, combat: 99 }); await c.leave(); }
    catch { rejected = true; }
    assert.ok(rejected, `${m} rejected an under-level join despite a forged combat:99 claim`);
    // the SAME account, legitimately leveled server-side, is then allowed
    const token = await levelCombat("Hi" + need);
    const ok = await new Client(URL).joinOrCreate("mytharus", { name: "Hi" + need, token, map: m });
    assert.ok(ok && ok.state, `${m} allowed once the account's server Combat level qualified`);
    await ok.leave();
    await wait(150);
  }
});

test("invalid deep levels are rejected (no wild0/wild4/desert9 room flood)", async () => {
  const token = await levelCombat("Bad"); // leveled, so only the level-validity check can reject
  for (const bad of ["wild0", "wild4", "wild9", "desert0", "desert4", "wild", "wild11"]) {
    let rejected = false;
    try { const c = await new Client(URL).joinOrCreate("mytharus", { name: "Bad", token, map: bad }); await c.leave(); }
    catch { rejected = true; }
    assert.ok(rejected, `map ${JSON.stringify(bad)} was rejected`);
  }
});
