import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const USER = "e2pick" + (Date.now() % 7), PASS = "e2pick-pass-9"; // fresh-ish account (IP limit is 8)
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
const errs = []; page.on("pageerror", (e) => errs.push(e.message.slice(0, 120)));
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
const login = async () => { await page.fill("#username", USER); await page.fill("#password", PASS); await page.click("#start-btn"); return page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0); };
let ok = await login();
if (!ok) { await page.click("#auth-switch"); await page.waitForTimeout(300); await login(); }
await page.click("#dash-play");
await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 });
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 10000 });
await page.waitForTimeout(800);
const dbg = (fn) => page.evaluate(fn);
const g = () => dbg(() => window.__dbg.gear());
console.log("0 initial:        ", JSON.stringify(await g()));
console.log("   talk Doran ->  ", JSON.stringify(await dbg(() => window.__dbg.talk("Doran"))));
await page.waitForTimeout(500);
console.log("1 after Doran:    ", JSON.stringify(await g()), " <-- EXPECT pickItems:1");
await dbg(() => window.__dbg.buygear("pick", 0)); await page.waitForTimeout(500); // bronze
await dbg(() => window.__dbg.buygear("pick", 1)); await page.waitForTimeout(500); // iron
console.log("2 after buy 2:    ", JSON.stringify(await g()), " <-- EXPECT pickItems:3 (basic+bronze+iron)");
for (let i = 0; i < 4; i++) { await dbg(() => window.__dbg.hurt(40)); await page.waitForTimeout(450); }
await page.waitForTimeout(1200);
console.log("3 after death:    ", JSON.stringify(await g()), "tombs:", await dbg(() => window.__dbg.tombs()), " <-- EXPECT pickItems:0");
console.log("   re-talk Doran->", JSON.stringify(await dbg(() => window.__dbg.talk("Doran"))));
await page.waitForTimeout(500);
console.log("4 after re-Doran: ", JSON.stringify(await g()), " <-- EXPECT pickItems:1 (basic only)");
console.log("JS errors:", errs.length, errs.slice(0, 3));
await b.close();
