import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 900, height: 640 } })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(700);
// teleport just EAST of the bank's east door (door at 32,40) and walk west into it
await page.evaluate(() => window.__dbg.tp(34, 40));
await page.waitForTimeout(600);
const before = await page.evaluate(() => window.__dbg.pos());
await page.evaluate(() => window.__dbg.walk("w", 1600)); // 'w' = west (toward lower x)
await page.waitForFunction(() => window.__dbg.pos().inside, { timeout: 6000 }).catch(() => {});
const after = await page.evaluate(() => window.__dbg.pos());
console.log("before:", JSON.stringify(before), "after walking into the east door:", JSON.stringify(after));
console.log(after.inside ? "✓ bank is enterable from the EAST door" : "✗ could not enter from the east");
await b.close();
process.exit(after.inside ? 0 : 1);
