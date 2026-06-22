import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/";
const USER = "e2esmoke", PASS = "e2e-smoke-pass-7";
const errs = [], results = [];
const ok = (cond, label) => { results.push((cond ? "✓" : "✗ FAIL") + " " + label); return cond; };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("401")) errs.push("console: " + m.text().slice(0, 160)); });
page.on("pageerror", (e) => errs.push("pageerror: " + e.message.slice(0, 160)));

await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
ok(await page.waitForSelector("#title", { timeout: 15000 }).then(() => 1).catch(() => 0), "title loads");
await page.fill("#username", USER); await page.fill("#password", PASS); await page.click("#start-btn");
let authed = await page.waitForSelector("#dashboard", { timeout: 8000, state: "visible" }).then(() => 1).catch(() => 0);
if (!authed) { await page.click("#auth-switch"); await page.waitForTimeout(300); await page.fill("#username", USER); await page.fill("#password", PASS); await page.click("#start-btn"); authed = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0); }
ok(authed, "auth -> dashboard (lobby)");
await page.click("#dash-play");
ok(await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 }).then(() => 1).catch(() => 0), "Play Now -> in game");
await page.waitForTimeout(1500);
await page.screenshot({ path: "/tmp/e2e-game.png" });

await page.waitForSelector("#hotbar .slot", { timeout: 8000 });
ok((await page.$$eval("#hotbar .slot", (e) => e.length)) === 8, "hotbar has 8 slots");
ok((await page.$$eval("#hotbar .slot.empty", (e) => e.length)) === 8, "8 empty slots (no Hand — fists are automatic)");
ok((await page.textContent("#map-name").catch(() => "")) === "Mainland", "area name = Mainland");

const panels = [["#inv-btn", "#inventory", "#inv-close"], ["#market-btn", "#market", "#market-close"], ["#skills-btn", "#skills", "#skills-close"], ["#quests-btn", "#quests", "#quests-close"]];
for (const [btn, panel, close] of panels) {
  try {
    await page.click(btn, { timeout: 4000 });
    const shown = await page.waitForSelector(`${panel}:not(.hidden)`, { timeout: 5000 }).then(() => 1).catch(() => 0);
    ok(shown, `${panel} opens`);
    if (panel === "#inventory" && shown) await page.screenshot({ path: "/tmp/e2e-inventory.png" });
    await page.click(close, { timeout: 3000 }).catch(() => {});
    await page.waitForSelector(`${panel}.hidden`, { timeout: 3000 }).catch(() => {});
  } catch (e) { ok(0, `${panel} (${e.message.slice(0, 50)})`); }
}

console.log(results.join("\n"));
console.log("\nunexpected JS errors: " + errs.length);
errs.slice(0, 10).forEach((e) => console.log("  - " + e));
await browser.close();
process.exit(results.some((r) => r.includes("FAIL")) || errs.length ? 1 : 0);
