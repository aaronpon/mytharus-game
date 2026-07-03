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
const { makeDeepMap, T } = await import("../js/world.js");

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

// ---- Snow (Frostpeak, W arm) + Grass (Greenwood, E arm) chains — same contract as wild/desert ----

// spawnInside -> deeper (or back at L3) walkable path — the server-side twin of main.js deepReachable
function deepReachable(m) {
  const tgt = m.deeper || m.back;
  const seen = new Set([m.spawnInside.x + "," + m.spawnInside.y]);
  const q = [[m.spawnInside.x, m.spawnInside.y]];
  while (q.length) {
    const [x, y] = q.shift();
    if (x === tgt.x && y === tgt.y) return true;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, k = nx + "," + ny;
      if (seen.has(k) || m.isSolid(nx, ny)) continue;
      seen.add(k); q.push([nx, ny]);
    }
  }
  return false;
}

test("snow + grass deep maps generate with the wild/desert contract, chain to L3, and are reachable", () => {
  for (const kind of ["snow", "grass"]) for (const level of [1, 2, 3]) {
    const m = makeDeepMap(kind, level);
    assert.equal(m.isDeep, true, `${kind}${level} isDeep`);
    assert.equal(m.deepKind, kind, `${kind}${level} deepKind`);
    assert.equal(m.deepLevel, level, `${kind}${level} deepLevel`);
    // same returned contract as wild/desert (back/spawnInside/deeper/arriveDeep/safe/exit/caveExit)
    for (const key of ["back", "spawnInside", "safe", "exit", "caveExit"]) assert.ok(m[key], `${kind}${level} has ${key}`);
    if (level < 3) { assert.ok(m.deeper && m.arriveDeep, `${kind}${level} chains deeper`); }
    else { assert.equal(m.deeper, null, `${kind}3 is the chain end (deeper=null)`); assert.equal(m.arriveDeep, null, `${kind}3 arriveDeep=null`); }
    assert.ok(deepReachable(m), `${kind}${level} spawn -> deeper/back path exists`);
    // biome fill: snow floor / dark-forest floor, and NO lava in either chain
    const want = kind === "snow" ? T.SNOW : T.DGRASS;
    assert.equal(m.ground[m.idx(m.spawnInside.x, m.spawnInside.y)], want, `${kind}${level} ground tile`);
    let lava = 0; for (let i = 0; i < m.ground.length; i++) if (m.ground[i] === T.LAVA) lava++;
    assert.equal(lava, 0, `${kind}${level} has no lava`);
    // NON-PvP: only the Wilderness chain is PvP (the server keys deepWildPvp on deepKind === "wild")
    assert.notEqual(m.deepKind, "wild", `${kind}${level} is not the PvP chain`);
  }
});

test("snow/grass chains have NO combat gate: a fresh account joins and mobs spawn from the tier tables", async () => {
  for (const m of ["snow1", "snow2", "snow3", "grass1", "grass2", "grass3"]) {
    // a brand-new (Combat 1) account — unlike wildN, no gate rejects it (like desert)
    const name = "Fresh" + m;
    const r = await new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), map: m });
    await wait(500);
    assert.ok(r.state.mobs.size > 0, `${m} spawned mobs (got ${r.state.mobs.size})`);
    await r.leave();
    await wait(150);
  }
});

test("invalid snow/grass levels are rejected (no snow4/grass9 room flood)", async () => {
  for (const bad of ["snow0", "snow4", "snow9", "grass0", "grass4", "grass9", "snow", "grass", "snow11"]) {
    let rejected = false;
    try { const c = await new Client(URL).joinOrCreate("mytharus", { name: "BadSG", token: sign("BadSG"), map: bad }); await c.leave(); }
    catch { rejected = true; }
    assert.ok(rejected, `map ${JSON.stringify(bad)} was rejected`);
  }
});
