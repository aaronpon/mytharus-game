// Admin map-editor CLIENT UI: the toolbar is admin-gated, the palette toggles, and painting applies.
// Uses a fake-admin __dbg hook so we don't enable a real admin or pollute the live map (server still
// rejects e2esmoke's actual edits — only the optimistic local apply is exercised here).
import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 1.5 })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(800);

const btnBefore = await page.evaluate(() => !!document.getElementById("editor-btn"));   // not an admin yet -> no button
const btnAfter = await page.evaluate(() => window.__dbg.editoradmin());                  // simulate the server admin flag
await page.click("#editor-btn"); await page.waitForTimeout(300);
const paletteVisible = await page.evaluate(() => { const e = document.getElementById("map-editor"); return !!e && !e.classList.contains("hidden"); });
const paint = await page.evaluate(() => window.__dbg.paintat(45, 45, "ground", 1));       // optimistic paint SAND(1)
await page.screenshot({ path: "/tmp/editor.png" });
console.log(`button before=${btnBefore} after=${btnAfter} | palette=${paletteVisible} | paint=${JSON.stringify(paint)}`);
const ok = !btnBefore && btnAfter === true && paletteVisible && paint.ground === 1;
console.log(ok ? "✓ admin editor: button is admin-gated, palette toggles, paint applies" : "✗ editor UI broken");
await b.close(); process.exit(ok ? 0 : 1);
