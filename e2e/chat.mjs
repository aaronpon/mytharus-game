import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(600);
await page.mouse.click(500, 350); await page.waitForTimeout(100); // ensure game focus
const before = await page.evaluate(() => document.activeElement && document.activeElement.id);
await page.keyboard.press("Enter"); await page.waitForTimeout(150);
const after = await page.evaluate(() => document.activeElement && document.activeElement.id);
console.log(`activeElement before=${before} after=${after}`);
console.log(after === "chat-input" ? "✓ Enter focuses the chat box" : "✗ Enter-to-chat broken");
await b.close(); process.exit(after === "chat-input" ? 0 : 1);
