// Map-switch loading veil (msg 1482): switching maps should raise env.mapLoading until the new room's
// state syncs, then drop it (no empty-map pop-in).
import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (a) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(800);
const seq = await page.evaluate(async () => {
  const dbg = window.__dbg, out = [];
  out.push({ t: 0, ...dbg.dbgload() });
  dbg.enterdeep("wild", 1);                       // trigger a map switch
  for (let i = 1; i <= 50; i++) { await new Promise((res) => setTimeout(res, 25)); out.push({ t: i * 25, ...dbg.dbgload() }); }
  return out;
});
const anyLoading = seq.some((s) => s.ml), anySwitching = seq.some((s) => s.sw), finalLoading = seq[seq.length - 1].ml;
console.log("seq[0..10]:", JSON.stringify(seq.slice(0, 11)));
console.log("anyLoading:", anyLoading, "| anySwitching:", anySwitching, "| finalLoading:", finalLoading);
const ok = anyLoading && !finalLoading;
console.log(ok ? "✓ loading veil: shown during map switch, cleared after sync" : "✗ loading veil broken");
await b.close(); process.exit(ok ? 0 : 1);
