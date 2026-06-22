import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 760, height: 680 }, deviceScaleFactor: 2 })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
let a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(700);
await page.evaluate(() => { window.__dbg.talk("Doran"); window.__dbg.talk("Bjorn"); });
await page.click("#inv-btn"); await page.waitForTimeout(400);
const cells = await page.$$(".inv-item.bag.clickable");
console.log("clickable bag cells:", cells.length);
if (cells.length) { await cells[0].hover(); await page.waitForTimeout(350); }
await page.screenshot({ path: "/tmp/invhover.png", clip: { x: 110, y: 190, width: 420, height: 180 } });
console.log("hover shot saved");
await b.close();
