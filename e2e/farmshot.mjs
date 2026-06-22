import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
let a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (!a) { await page.click("#auth-switch"); await page.waitForTimeout(300); await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn"); await page.waitForSelector("#dashboard", { timeout: 15000, state: "visible" }); }
await page.click("#dash-play");
await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 });
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 10000 });
await page.waitForTimeout(800);
await page.mouse.click(550, 400);
const dbg = (fn) => page.evaluate(fn);
const MAP = {};
for (const k of ["w", "a", "s", "d"]) { const p0 = await dbg(() => window.__dbg.pos()); await page.keyboard.down(k); await page.waitForTimeout(450); await page.keyboard.up(k); await page.waitForTimeout(150); const p1 = await dbg(() => window.__dbg.pos()); MAP[k] = { dx: p1.x - p0.x, dy: p1.y - p0.y }; }
async function nav(tx, ty) { for (let i = 0; i < 70; i++) { const p = await dbg(() => window.__dbg.pos()); const dx = tx - p.x, dy = ty - p.y; if (Math.hypot(dx, dy) <= 1.5) return p; let best = null, bd = 0.01; for (const k of ["w", "a", "s", "d"]) { const dot = MAP[k].dx * dx + MAP[k].dy * dy; if (dot > bd) { bd = dot; best = k; } } if (!best) break; await page.keyboard.down(best); await page.waitForTimeout(200); await page.keyboard.up(best); await page.waitForTimeout(60); } return dbg(() => window.__dbg.pos()); }
const end = await nav(36, 50);
console.log("arrived near", JSON.stringify(end), "MAP=", JSON.stringify(MAP));
await page.waitForTimeout(700);
await page.screenshot({ path: "/tmp/farm.png" });
await b.close();
