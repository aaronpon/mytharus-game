import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 760, height: 680 } })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
let a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(700);
await page.evaluate(() => { window.__dbg.clearbar(); window.__dbg.talk("Bjorn"); }); // axe in slot 1, rest empty
await page.waitForTimeout(300);
const fistsShown = await page.$$eval("#hotbar .slot .fist", (n) => n.length); // empty slots show ✊
await page.click("#hotbar .slot:last-child"); // click an empty slot -> fists
await page.waitForTimeout(200);
const emptyActive = await page.$eval("#hotbar .slot:last-child", (s) => s.classList.contains("active"));
const axeActive = await page.$eval("#hotbar .slot:first-child", (s) => s.classList.contains("active"));
console.log("empty slots showing ✊:", fistsShown, "| empty slot active after click:", emptyActive, "| axe still active:", axeActive);
console.log(fistsShown >= 6 && emptyActive && !axeActive ? "✓ empty slot selects fists" : "✗ FAIL");
await b.close();
