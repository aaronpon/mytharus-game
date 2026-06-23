// Deep Wilderness chain (north): whole-edge crossings, escalating lava, no re-trigger bounce.
// Settles between transitions (a real player can't switch maps faster than they walk) so the room's mob
// state syncs before we assert.
import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 900, height: 640 }, deviceScaleFactor: 2 })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(700);

const step = async (fn, label) => {
  await page.evaluate(fn);
  await page.waitForTimeout(1500);                                                   // let switchMap fully complete (leave+join)
  await page.waitForFunction(() => window.__dbg.deepstate().mobs > 0, { timeout: 10000 }).catch(() => {}); // then the room's mobs sync
  const s = await page.evaluate(() => window.__dbg.deepstate());
  console.log(label, JSON.stringify(s));
  return s;
};

const s1 = await step(() => window.__dbg.enterdeep("wild", 1), "Wild I:    ");
await page.screenshot({ path: "/tmp/deepwild1.png" });
const e2 = await step(() => window.__dbg.deepedge("deeper"), "->edge II: "); // descend by WALKING to the deep edge at a NON-portal x
const s3 = await step(() => window.__dbg.deepstep("in"), "Wild III:  ");
await page.screenshot({ path: "/tmp/deepwild3.png" });
const u2 = await step(() => window.__dbg.deepstep("out"), "back -> II:"); // climb back up
const nb = await page.evaluate(() => window.__dbg.deepcheck());            // running checkDoor at the arrive point must NOT change level
console.log("no-bounce :", JSON.stringify(nb));

const chain     = s1.lvl === 1 && e2.lvl === 2 && s3.lvl === 3 && u2.lvl === 2;
const mobs      = s1.mobs > 0 && s3.mobs > 0;
const wholeEdge = e2.lvl === 2;                 // crossing at a non-portal x descended
const lavaRises = s1.lava < s3.lava;            // deeper = more lava
const reachOk   = s1.reach && e2.reach && s3.reach !== false; // a lava-free path to the deep edge exists
const noBounce  = nb.lvl === 2;                 // didn't instantly re-descend after climbing up
const ok = chain && mobs && wholeEdge && lavaRises && reachOk && noBounce;
console.log(`lava L1=${s1.lava} L3=${s3.lava} rises=${lavaRises} | reach=${reachOk} | wholeEdge=${wholeEdge} | noBounce=${noBounce} | chain=${chain} | mobs=${mobs}`);
console.log(ok ? "✓ deep wild: whole-edge crossings, no bounce, lava rises with depth, path exists, chain+mobs OK" : "✗ deep wild broken");
await b.close();
process.exit(ok ? 0 : 1);
