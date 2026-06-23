// Deep Dunes chain (south): Dunes -> Deep Dunes I -> II -> III -> back, escalating desert mobs + pyramids.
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
  await page.waitForTimeout(1500);
  await page.waitForFunction(() => window.__dbg.deepstate().mobs > 0, { timeout: 10000 }).catch(() => {});
  const s = await page.evaluate(() => window.__dbg.deepstate());
  console.log(label, JSON.stringify(s), "banner:", await page.textContent("#map-name").catch(() => "?"));
  return s;
};

const s1 = await step(() => window.__dbg.enterdeep("desert", 1), "Deep Dunes I: ");
await page.screenshot({ path: "/tmp/deepdunes1.png" });
const s2 = await step(() => window.__dbg.deepstep("in"), "Deep Dunes II:");
const s3 = await step(() => window.__dbg.deepstep("in"), "Deep Dunes III:");
await page.screenshot({ path: "/tmp/deepdunes3.png" });
const s4 = await step(() => window.__dbg.deepstep("out"), "back to II:   ");

const ok = s1.kind === "desert" && s1.lvl === 1 && s1.mobs > 0 && s2.lvl === 2 && s2.mobs > 0 && s3.lvl === 3 && s3.mobs > 0 && s4.lvl === 2;
console.log(ok ? "✓ deep dunes chain: L1->L2->L3->back, each with desert mobs — ALL WORK" : "✗ chain broken");
await b.close();
process.exit(ok ? 0 : 1);
