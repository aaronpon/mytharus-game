import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 760, height: 700 }, deviceScaleFactor: 2 })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
let a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(700);
await page.evaluate(() => { window.__dbg.buygear("weapon", 1); window.__dbg.buygear("armor", 0); }); // iron sword + bronze armor
await page.waitForTimeout(500);
await page.click("#inv-btn"); await page.waitForTimeout(500);
const slots = await page.$$eval(".eq-slot", (s) => s.map((x) => x.querySelector(".eq-lbl")?.textContent));
console.log("equip slots:", JSON.stringify(slots));
await page.screenshot({ path: "/tmp/equip.png", clip: { x: 90, y: 120, width: 580, height: 420 } });
console.log("shot saved");
await b.close();
