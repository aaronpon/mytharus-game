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
await page.click("#inv-btn"); await page.waitForTimeout(500);
const empties = await page.$$(".inv-item.bag.empty-cell");
console.log("empty cells:", empties.length);
if (empties.length) {
  await empties[0].hover(); await page.waitForTimeout(200);
  const content = await empties[0].evaluate((el) => getComputedStyle(el, "::after").content);
  console.log("empty-cell ::after content on hover:", JSON.stringify(content));
  console.log((content === "none" || content === "" || content === "normal") ? "✓ empty cell shows NO tooltip" : "✗ empty cell still shows a tooltip");
} else { console.log("? no empty cells to test"); }
await b.close();
