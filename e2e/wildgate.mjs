// Deep-Wilderness Combat-level GATE + the deep-wild overhaul (no walls, escalating lava).
// Real-walks onto the Wilderness I north strip (no teleport into the deep map) to prove the
// gate; then descends the chain, checking each level is reachable + lava rises with depth.
import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 900, height: 600 } })).newPage();
const errs = []; page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(600);

// real-walk onto the Wilderness I (1_0) north transition strip
async function tryCross() {
  await page.evaluate(() => window.__dbg.tp(40, 3)); // position just below the north strip (surface only)
  await page.waitForTimeout(450);
  for (let i = 0; i < 7; i++) {
    await page.evaluate(() => window.__dbg.walkStep(0, -1)); // ACTUAL northward step (collision + checkDoor)
    const ds = await page.evaluate(() => window.__dbg.deepstate());
    if (ds.inside && ds.kind === "wild") return ds;
    await page.waitForTimeout(70);
  }
  return await page.evaluate(() => window.__dbg.deepstate());
}

const cl0 = await page.evaluate(() => window.__dbg.combatLevel());          // fresh context -> low combat
const blocked = await tryCross();
const wasBlocked = !(blocked.inside && blocked.kind === "wild");            // gate held at CL1

await page.evaluate(() => window.__dbg.gainXp("combat", 3000));             // -> clears gate II (10)
const clII = (await page.evaluate(() => window.__dbg.combatLevel())).combat;
const II = await tryCross();
const okII = II.inside && II.kind === "wild" && II.lvl === 1 && II.reach === true; // entered + traversable (no walls)

await page.waitForTimeout(1000);                                          // let the II room's socket settle before the next switch
await page.evaluate(() => window.__dbg.gainXp("combat", 5000));             // -> clears gate III (15)
const clIII = (await page.evaluate(() => window.__dbg.combatLevel())).combat;
const III = await page.evaluate(() => window.__dbg.deepstep("in"));
const okIII = III.inside && III.lvl === 2 && III.reach === true;

await page.waitForTimeout(1000);                                          // let the III room's socket settle
await page.evaluate(() => window.__dbg.gainXp("combat", 9000));            // -> clears gate IV (20)
const clIV = (await page.evaluate(() => window.__dbg.combatLevel())).combat;
const IV = await page.evaluate(() => window.__dbg.deepstep("in"));
const okIV = IV.inside && IV.lvl === 3 && IV.reach === true;
await page.waitForTimeout(600);

const gatesOk = clII >= 10 && clIII >= 15 && clIV >= 20;
const lavaRises = II.lava < III.lava && III.lava < IV.lava;               // fire escalates with depth
// "WebSocket already CLOSING/CLOSED" is a benign colyseus log when a fast map-switch tears down the old room mid-send.
const realErrs = errs.filter((e) => !/WebSocket is already in CLOSING or CLOSED/.test(e));
console.log(`CL fresh=${cl0.combat} blocked@low=${wasBlocked} | CL II=${clII} III=${clIII} IV=${clIV} gatesOk=${gatesOk}`);
console.log(`reach II=${okII} III=${okIII} IV=${okIV} | lava II=${II.lava} III=${III.lava} IV=${IV.lava} rises=${lavaRises}`);
console.log("errors:", realErrs.length ? realErrs.slice(0, 3).join(" | ") : `none (${errs.length - realErrs.length} benign WS-close ignored)`);
const pass = wasBlocked && okII && okIII && okIV && gatesOk && lavaRises && realErrs.length === 0;
console.log(pass ? "✓ GATE + DEEP-WILD OVERHAUL OK" : "✗ FAIL");
await b.close(); process.exit(pass ? 0 : 1);
