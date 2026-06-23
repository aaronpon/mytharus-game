// Deep-wild/dune transitions via REAL WALKING (not placePlayer/enterDeep hooks) — the coverage that was missing.
// Drives the player with movement keys (w/s = -/+gx, a/d = +/-gy) and dodges obstacles, proving you can actually
// walk to the edge — including from OFF-CENTER — and cross. (1531)
import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(500);

const hold = (k, ms) => page.evaluate(({ k, ms }) => window.__dbg.walk(k, ms), { k, ms });
const st = () => page.evaluate(() => window.__dbg.deepstate());
const pos = () => page.evaluate(() => window.__dbg.pos());
const enter = (kind, lvl) => page.evaluate(({ kind, lvl }) => window.__dbg.enterdeep(kind, lvl), { kind, lvl });

// Hold `key` in bursts toward a goal; if no progress on the travel axis, dodge sideways. Stop when done(state).
async function walkUntil(key, done, maxBursts) {
  let best = -1e9;
  for (let i = 0; i < maxBursts; i++) {
    const s = await hold(key, 700);
    if (done(s)) return s;
    const p = await pos();
    const prog = key === "d" ? -p.y : key === "a" ? p.y : key === "w" ? -p.x : p.x; // progress along the travel axis
    if (prog < best + 0.3) await hold(i % 2 ? "w" : "s", 350); // stuck -> sidestep on the cross axis to dodge a tree
    if (prog > best) best = prog;
  }
  return await st();
}

// --- WILD: enter L1, move OFF-CENTER, then WALK to the deeper (low-y) edge -> descend ---
await enter("wild", 1); await page.waitForTimeout(300);
const wSpawn = await pos();
await hold("s", 1200);                                   // shift +x off the central column
const wOff = await pos();
const offCentered = Math.abs(wOff.x - wSpawn.x) >= 3;
const wDesc = await walkUntil("d", s => s.lvl >= 2 || !s.inside, 16);
const descended = wDesc.lvl >= 2;
console.log(`WILD descend: spawnX=${wSpawn.x.toFixed(1)} offX=${wOff.x.toFixed(1)} offCentered=${offCentered} -> lvl=${wDesc.lvl} descended=${descended}`);

// --- WALK BACK toward the shallow (high-y) edge -> go up a level / out ---
const lvlBefore = (await st()).lvl;
const wBack = await walkUntil("a", s => s.lvl < lvlBefore || !s.inside, 18);
const wentBack = wBack.lvl < lvlBefore || !wBack.inside;
console.log(`WILD back: from lvl=${lvlBefore} -> lvl=${wBack.lvl} inside=${wBack.inside} wentBack=${wentBack}`);

// --- DESERT: enter L1, off-center, WALK to the deeper (high-y) edge -> descend ---
await enter("desert", 1); await page.waitForTimeout(300);
await hold("w", 1000);                                   // off-center -x
const dDesc = await walkUntil("a", s => s.lvl >= 2 || !s.inside, 16);
const dDescended = dDesc.lvl >= 2;
console.log(`DESERT descend: -> lvl=${dDesc.lvl} descended=${dDescended}`);

const pass = offCentered && descended && wentBack && dDescended;
console.log(pass ? "✓ deepwalk: real walking crosses edge-to-edge (wild off-center descend + back, desert descend)" : "✗ deepwalk FAILED");
await b.close(); process.exit(pass ? 0 : 1);
