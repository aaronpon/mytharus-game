// Deep-map EDGE crossings: walk off the Wilderness TOP edge -> Deep Wild; off the Dunes BOTTOM -> Deep Dunes.
// Teleports RIGHT at the edge so it's a 1-2 step hop (the lava strip has demons that can interrupt a long walk).
import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 900, height: 640 }, deviceScaleFactor: 2 })).newPage();
const results = [], ok = (c, l) => { results.push((c ? "✓ " : "✗ FAIL ") + l); return c; };
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(700);

async function cross(tpx, tpy, key, kind, label) {
  const p = await page.evaluate(([x, y]) => window.__dbg.tp(x, y), [tpx, tpy]);
  await page.waitForTimeout(600);
  if (kind === "wild") await page.screenshot({ path: "/tmp/wildedge_live.png" });
  await page.evaluate((k) => window.__dbg.walk(k, 1600), key);
  await page.waitForFunction((kd) => { const s = window.__dbg.deepstate(); return s.inside && s.kind === kd; }, kind, { timeout: 7000 }).catch(() => {});
  const s = await page.evaluate(() => window.__dbg.deepstate());
  ok(s.inside && s.kind === kind, `${label} (start ${p.map}, got ${JSON.stringify(s)})`);
  if (s.inside) await page.evaluate(() => window.__dbg.deepstep("out")); // back to the surface for the next test
  await page.waitForTimeout(800);
}

await cross(30, 1, "d", "wild", "Wilderness top edge -> Deep Wild");   // 'd' = north (up-right)
await cross(40, 78, "a", "desert", "Dunes bottom edge -> Deep Dunes"); // 'a' = south (down-left)

console.log(results.join("\n"));
await b.close();
process.exit(results.some((r) => r.includes("FAIL")) ? 1 : 0);
