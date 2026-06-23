// Measure issue 1 (msg 1470): how long after switching maps until mobs are visible client-side.
import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(1000);
// switch into the deep wilderness (a fresh room whose world is generated in onCreate) and time the mob sync
const t = await page.evaluate(async () => {
  const t0 = performance.now();
  window.__dbg.enterdeep("wild", 1);
  for (let i = 0; i < 240; i++) {
    await new Promise((r) => setTimeout(r, 50));
    const s = window.__dbg.deepstate();
    if (s && s.mobs > 0) return { ms: Math.round(performance.now() - t0), mobs: s.mobs };
  }
  return { ms: -1, mobs: 0 };
});
console.log(`deep-wild switch -> mobs visible in ${t.ms}ms (${t.mobs} mobs)`);
await b.close();
