// Capture the og:image (1200x630) from a LOGGED-IN session so the town includes the
// admin map edits (worldedit only syncs after auth). Usage: node e2e/ogshot.mjs
import { chromium } from "playwright";
import { gameLogin } from "./_auth.mjs";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1200, height: 630 } })).newPage();
await page.goto("https://mytharus.com/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await gameLogin(page, "ogshotbot");
const dash = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(1500); // let sprites/edits stream in
await page.evaluate(() => { for (const id of ["title", "hud", "hotbar", "chat", "map-name", "quest-tracker", "minimap", "touch-actions", "touch-zoom", "dashboard", "uname-modal"]) { const e = document.getElementById(id); if (e) e.style.display = "none"; } });
await page.waitForTimeout(600);
await page.screenshot({ path: "/tmp/og-edits.png" });
await b.close();
console.log("done -> /tmp/og-edits.png");
