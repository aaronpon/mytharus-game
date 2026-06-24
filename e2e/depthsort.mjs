import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 820, height: 620 } })).newPage();
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(700);
for (let i=0;i<10;i++){ await page.keyboard.press("="); } // zoom in to max
const door = await page.evaluate(() => window.__dbg.doorOf("armory") || window.__dbg.doorOf("store") || window.__dbg.doorOf("bank"));
console.log("door:", JSON.stringify(door));
const clip = { x: 230, y: 90, width: 360, height: 440 };
async function shot(x, y, name) { await page.evaluate(([x,y]) => window.__dbg.tp(x,y), [x,y]); await page.waitForTimeout(1000); await page.screenshot({ path: `/tmp/ds_${name}.png`, clip }); }
await shot(door.front.x, door.front.y, "doorfront");
  await shot(door.front.x, door.front.y + 1, "south");
await shot(door.x - 1, door.y - 2, "behind");
console.log("shots done");
await b.close();
