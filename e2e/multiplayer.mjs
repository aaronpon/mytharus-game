// 2-client dead-reckoning check: A walks, B should see A's avatar advance SMOOTHLY (extrapolated)
// between A's sparse intent sends — not jump only when A transmits.
import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const browser = await chromium.launch();
const results = [], ok = (c, l) => { results.push((c ? "✓" : "✗ FAIL") + " " + l); return c; };
async function enter(user, pass) {
  const page = await (await browser.newContext({ viewport: { width: 900, height: 650 } })).newPage();
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("#title", { timeout: 15000 });
  await page.fill("#username", user); await page.fill("#password", pass); await page.click("#start-btn");
  let a = await page.waitForSelector("#dashboard", { timeout: 10000, state: "visible" }).then(() => 1).catch(() => 0);
  if (!a) { await page.click("#auth-switch"); await page.waitForTimeout(300); await page.fill("#username", user); await page.fill("#password", pass); await page.click("#start-btn"); a = await page.waitForSelector("#dashboard", { timeout: 18000, state: "visible" }).then(() => 1).catch(() => 0); }
  if (!a) return null;
  await page.click("#dash-play");
  await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 });
  await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 10000 });
  await page.waitForTimeout(800);
  return page;
}
const A = await enter("e2esmoke", "e2e-smoke-pass-7");
const B = await enter("e2owatch", "e2o-watch-pass-7");
if (!A || !B) { console.log("could not get two clients (B auth failed)"); process.exit(2); }
ok(1, "two clients entered");
await B.waitForTimeout(600);
// B's view of A = the remote entry closest to A's real position
const aPos0 = await A.evaluate(() => window.__dbg.pos());
const findA = async (ax, ay) => B.evaluate(({ ax, ay }) => { const os = window.__dbg.others(); if (!os.length) return null; os.sort((p, q) => Math.hypot(p.x - ax, p.y - ay) - Math.hypot(q.x - ax, q.y - ay)); return os[0]; }, { ax, ay });
const seen0 = await findA(aPos0.x, aPos0.y);
ok(!!seen0, "B sees A" + (seen0 ? ` at (${seen0.x},${seen0.y})` : ""));

// A walks for ~1.6s; sample B's view of A every 200ms
await A.evaluate(() => { const c = document.querySelector("canvas"); c && c.focus(); });
await A.keyboard.down("w");
const samples = [];
for (let i = 0; i < 8; i++) { await B.waitForTimeout(200); const ap = await A.evaluate(() => window.__dbg.pos()); const s = await findA(ap.x, ap.y); if (s) samples.push(`${s.x},${s.y}`); }
await A.keyboard.up("w");
const aPos1 = await A.evaluate(() => window.__dbg.pos());
const distinct = new Set(samples).size;
const aMoved = Math.hypot(aPos1.x - aPos0.x, aPos1.y - aPos0.y);
ok(aMoved > 2, `A actually walked (${aMoved.toFixed(1)} tiles)`);
ok(distinct >= 4, `B saw A at ${distinct} distinct positions over 1.6s (extrapolated, not just jumping on sends)`);
console.log("  B's view of A samples:", samples.join(" -> "));

console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.includes("FAIL")) ? 1 : 0);
