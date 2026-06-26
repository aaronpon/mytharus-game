import { chromium } from "playwright";
const URL = "https://game.jailmine.co.uk/?e2e=1";
const USER = "e2esmoke", PASS = "e2e-smoke-pass-7";
const errs = [];
const b = await chromium.launch();
const page = await b.newPage();
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
page.on("pageerror", (e) => errs.push("PAGEERROR " + e.message));
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", USER); await page.fill("#password", PASS); await page.click("#start-btn");
let authed = await page.waitForSelector("#dashboard", { timeout: 8000, state: "visible" }).then(() => 1).catch(() => 0);
if (!authed) { await page.click("#auth-switch"); await page.waitForTimeout(300); await page.fill("#username", USER); await page.fill("#password", PASS); await page.click("#start-btn"); authed = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0); }
console.log("authed:", authed);
await page.click("#dash-play");
await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 });
await page.waitForFunction(() => window.__dbg && window.__dbg.pos && window.__dbg.pos().x > 0, { timeout: 20000 });
const pos = await page.evaluate(() => window.__dbg.pos());
console.log("pos:", JSON.stringify(pos));
// exercise the new worn-cosmetic render path: buy + equip a helmet, then a chestplate, render a few frames
const gearBefore = await page.evaluate(() => window.__dbg.gear && window.__dbg.gear());
console.log("gear before:", JSON.stringify(gearBefore));
await page.evaluate(() => { try { window.__dbg.buygear && window.__dbg.buygear("helmet", 0); } catch(e){} });
await page.waitForTimeout(1200);
await page.evaluate(() => { try { window.__dbg.buygear && window.__dbg.buygear("body", 0); } catch(e){} });
await page.waitForTimeout(1200);
const gearAfter = await page.evaluate(() => window.__dbg.gear && window.__dbg.gear());
console.log("gear after:", JSON.stringify(gearAfter));
await page.waitForTimeout(1500); // let frames render with worn gear
console.log("CONSOLE ERRORS:", errs.length);
errs.slice(0, 10).forEach((e) => console.log("  ERR:", e));
await b.close();
console.log(errs.length === 0 ? "RESULT: PASS (0 errors, player rendered)" : "RESULT: FAIL");
