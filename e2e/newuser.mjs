// New-user assessment: register a FRESH account, spawn, and capture what a brand-new player sees + has.
import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 1.5 })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
const user = "newb" + Date.now().toString().slice(-7), pass = "newb-pass-1";
await page.fill("#username", user); await page.fill("#password", pass); await page.click("#start-btn");
let dash = await page.waitForSelector("#dashboard", { timeout: 7000, state: "visible" }).then(() => 1).catch(() => 0);
if (!dash) { await page.click("#auth-switch").catch(() => {}); await page.waitForTimeout(300); await page.fill("#username", user); await page.fill("#password", pass); await page.click("#start-btn"); dash = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0); }
console.log("fresh user:", user, "| dashboard reached:", dash);
if (dash) { await page.screenshot({ path: "/tmp/nu-dashboard.png" }); await page.click("#dash-play"); }
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(1800);
await page.screenshot({ path: "/tmp/nu-spawn.png" });
const state = await page.evaluate(() => ({
  pos: window.__dbg.pos(),
  tools: window.__dbg.tools(),
  hotbar: window.__dbg.slots(),
  questTracker: ((document.getElementById("quest-tracker") || {}).textContent || "(none)").replace(/\s+/g, " ").trim(),
  trackerVisible: !document.getElementById("quest-tracker")?.classList.contains("hidden"),
  hud: [...document.querySelectorAll("#hud-right button")].map((x) => x.title),
  map: document.getElementById("map-name")?.textContent,
}));
console.log("NEW-USER STATE:", JSON.stringify(state));
await page.click("#quests-btn").catch(() => {}); await page.waitForTimeout(500);
const quests = await page.evaluate(() => ((document.getElementById("quests-body") || {}).textContent || "").replace(/\s+/g, " ").trim().slice(0, 400));
console.log("QUESTS PANEL:", quests || "(empty)");
await page.click("#quests-close").catch(() => {}); await page.waitForTimeout(500);
await page.screenshot({ path: "/tmp/nu-arrow.png" }); // should show the yellow guidance arrow above the player
const meet = await page.evaluate(() => window.__dbg.talk("Bjorn"));
const tools = await page.evaluate(() => window.__dbg.tools());
console.log("after meeting Bjorn:", JSON.stringify(meet), "| tools now:", JSON.stringify(tools));
await b.close();
