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
const hasBld = await page.evaluate(() => [...document.querySelectorAll(".me-swatch")].some((x) => x.textContent.includes("Bank"))); // Stage 2 palette
const place = await page.evaluate(() => window.__dbg.placebuilding(30, 30, "store"));      // Stage 2: client-side building apply
const hasRmNpc = await page.evaluate(() => [...document.querySelectorAll(".me-swatch")].some((x) => x.textContent.includes("Remove NPC"))); // 1493
const hasAddNpc = await page.evaluate(() => [...document.querySelectorAll(".me-swatch")].some((x) => x.textContent.includes("+ NPC"))); // 1505
const npcAdd = await page.evaluate(() => window.__dbg.addnpc(45, 45, "bjorn"));
await page.evaluate(() => [...document.querySelectorAll(".me-swatch")].find((x) => x.textContent.includes("Bank")).click()); // building brush -> footprint indicator
await page.mouse.move(660, 300); await page.waitForTimeout(180); // indicator should follow the cursor in edit mode
const cur = await page.evaluate(() => window.__dbg.editcursor());
await page.screenshot({ path: "/tmp/editor.png" });
console.log(`button before=${btnBefore} after=${btnAfter} | palette=${paletteVisible} | paint=${JSON.stringify(paint)} | bldSwatch=${hasBld} | place=${JSON.stringify(place)} | rmNpc=${hasRmNpc} addNpc=${hasAddNpc} npcAdd=${JSON.stringify(npcAdd)} | editCursor=${JSON.stringify(cur)}`);
const ok = !btnBefore && btnAfter === true && paletteVisible && paint.ground === 1 && hasBld && place.after === place.before + 1 && place.solid && hasRmNpc && hasAddNpc && npcAdd.after === npcAdd.before + 1 && npcAdd.name === "Bjorn the Woodcutter" && cur && typeof cur.x === "number";
console.log(ok ? "✓ admin editor: palette+paint+building, Remove/Add-NPC, target indicator" : "✗ editor broken");
await b.close(); process.exit(ok ? 0 : 1);
