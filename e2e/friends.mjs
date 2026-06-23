import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const browser = await chromium.launch();
const results = [], ok = (c, l) => { results.push((c ? "✓" : "✗ FAIL") + " " + l); return c; };
async function enter(user, pass) {
  const page = await (await browser.newContext({ viewport: { width: 900, height: 650 } })).newPage();
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("#title", { timeout: 15000 });
  await page.fill("#username", user); await page.fill("#password", pass); await page.click("#start-btn");
  let a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
  if (!a) { await page.click("#auth-switch"); await page.waitForTimeout(300); await page.fill("#username", user); await page.fill("#password", pass); await page.click("#start-btn"); await page.waitForSelector("#dashboard", { timeout: 15000, state: "visible" }); }
  await page.click("#dash-play");
  await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 });
  await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 10000 });
  await page.waitForTimeout(800); return page;
}
const A = await enter("e2esmoke", "e2e-smoke-pass-7");
const B = await enter("e2owatch", "e2o-watch-pass-7");
ok(1, "two clients in game");
await A.waitForTimeout(800);
// A sees B?
const seesB = await A.evaluate(() => (window.__dbg.others() || []).length > 0);
ok(seesB, "A sees B nearby");
// A taps the canvas centre (both at spawn) -> add B as friend
await A.mouse.click(450, 330); await A.waitForTimeout(700);
// A opens the Friends panel
await A.click("#friends-btn"); await A.waitForTimeout(800);
const shown = await A.waitForSelector("#friends:not(.hidden)", { timeout: 4000 }).then(() => 1).catch(() => 0);
ok(shown, "Friends panel opens");
const body = await A.textContent("#friends-body").catch(() => "");
ok(/e2owatch/i.test(body), `friend e2owatch in the list (body: ${body.replace(/\s+/g, " ").slice(0, 90)})`);
ok(/online/i.test(body), "shows online status");
// tapping a friend row opens a DM to them (the 1429 fix — was: nothing happened)
const dmVal = await A.evaluate(() => { const btn = document.querySelector('button[data-dmfriend]'); if (!btn) return "NO-BUTTON"; btn.click(); return document.getElementById("chat-input").value; });
ok(/^\/dm /i.test(dmVal), `tapping a friend opens a DM (input: "${dmVal}")`);
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.includes("FAIL")) ? 1 : 0);
