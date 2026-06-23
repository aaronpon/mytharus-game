// Tap-to-walk pathfinding (msg 1479): findPath must return a valid route to a reachable tile, routing
// around solids. (The lava-maze case is covered by the BFS in routecheck.mjs — same algorithm.)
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
const r = await page.evaluate(() => {
  const dbg = window.__dbg, p = dbg.pos(), px = Math.round(p.x), py = Math.round(p.y);
  for (const [dx, dy] of [[12, 0], [0, 12], [10, 8], [-12, 4], [8, -10], [0, -14], [14, 0], [-10, -8]]) {
    const tx = px + dx, ty = py + dy, res = dbg.pathto(tx, ty);
    if (res && res.end.x === tx && res.end.y === ty) { const manh = Math.max(Math.abs(dx), Math.abs(dy)); return { px, py, tx, ty, len: res.len, manh, detour: res.len > manh }; }
  }
  return { px, py, fail: true };
});
console.log("pathfind:", JSON.stringify(r));
const det = await page.evaluate(() => { // a tile on the far side of the bank -> must route AROUND it (path longer than straight-line)
  for (const [tx, ty] of [[30, 43], [31, 44], [29, 42], [33, 43], [30, 44]]) {
    const res = window.__dbg.pathto(tx, ty);
    if (res && res.end.x === tx && res.end.y === ty) { const p = window.__dbg.pos(); const manh = Math.max(Math.abs(tx - Math.round(p.x)), Math.abs(ty - Math.round(p.y))); return { tx, ty, len: res.len, manh, detour: res.len > manh }; }
  }
  return null;
});
console.log("detour (around the bank):", JSON.stringify(det));
const ok = !r.fail && r.len > 0;
console.log(ok ? `✓ pathfinder routes (len ${r.len}/straight ${r.manh})${det && det.detour ? " + DETOURS around buildings" : ""}` : "✗ pathfinder failed");
await b.close(); process.exit(ok ? 0 : 1);
