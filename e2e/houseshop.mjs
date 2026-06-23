// Real walk + click: enter each shop building by WALKING onto its door, walk to the shopkeeper,
// click them -> the right shop UI opens; step on the mat -> exit onto the FACE-correct front tile.
// (Drives stepTile via __dbg.walkStep — honest collision + checkDoor, no teleport-onto-target.)
import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(600);

const ev = (fn, a) => page.evaluate(fn, a);
const fails = [];
const ck = (c, m) => { if (!c) fails.push(m); };
const PLAN = [["store", "shop"], ["bank", "bank"], ["armory", "trader"]]; // building -> expected panel id

for (const [model, panel] of PLAN) {
  const d = await ev((m) => window.__dbg.doorOf(m), model);
  if (!d) { console.log(`(skip ${model}: not present live)`); continue; }
  await ev((p) => window.__dbg.tp(p.x, p.y), d.front);                       // stand on the front/approach tile
  const enter = await ev((s) => window.__dbg.walkStep(s.x, s.y), { x: Math.sign(d.x - d.front.x), y: Math.sign(d.y - d.front.y) }); // step ONTO the door
  ck(enter.inside && enter.kind === model, `${model}: walking onto the door enters its interior (got ${JSON.stringify(enter)})`);
  const info = await ev(() => window.__dbg.interiorInfo());
  const east = d.face === "se";
  ck(east ? info.exitOnEast : info.exitOnSouth, `${model}: interior exit on the ${east ? "EAST" : "SOUTH"} wall (exit ${JSON.stringify(info.exit)})`);
  ck(info.npcs && info.npcs.length === 1, `${model}: exactly one shopkeeper inside (got ${JSON.stringify(info.npcs)})`);
  const npc = (info.npcs && info.npcs[0]) || { x: 4, y: 2 };
  for (let i = 0; i < 16; i++) {                                            // WALK to the shopkeeper
    const cur = await ev(() => window.__dbg.pos());
    if (Math.hypot(npc.x - cur.x, npc.y - cur.y) <= 1.4) break;
    await ev((s) => window.__dbg.walkStep(s.x, s.y), { x: Math.sign(npc.x - cur.x), y: Math.sign(npc.y - cur.y) });
  }
  const ui = await ev(() => window.__dbg.interactNow());                    // click the shopkeeper
  ck(ui[panel], `${model}: clicking the shopkeeper opens #${panel} (got ${JSON.stringify(ui)})`);
  await ev(() => window.__dbg.closePanels());
  for (let i = 0; i < 18; i++) {                                            // WALK to the exit mat
    const cur = await ev(() => ({ x: Math.round(window.__dbg.pos().x), y: Math.round(window.__dbg.pos().y), inside: window.__dbg.interiorInfo().inside }));
    if (!cur.inside) break;
    if (cur.x === info.exit.x && cur.y === info.exit.y) break;
    await ev((s) => window.__dbg.walkStep(s.x, s.y), { x: Math.sign(info.exit.x - cur.x), y: Math.sign(info.exit.y - cur.y) });
  }
  const out = await ev(() => ({ pos: window.__dbg.pos(), inside: window.__dbg.interiorInfo().inside }));
  ck(out.inside === false, `${model}: stepping on the mat exits to the world (got inside=${out.inside})`);
  const d2 = await ev((m) => window.__dbg.doorOf(m), model);
  const px = Math.round(out.pos.x), py = Math.round(out.pos.y);
  ck(d2 && px === d2.front.x && py === d2.front.y, `${model}: exits onto the ${east ? "EAST" : "SOUTH"} front tile ${d2 && JSON.stringify(d2.front)} (got ${px},${py})`);
  const solid = await ev((p) => window.__dbg.surfaceSolid(p.x, p.y), { x: px, y: py });
  ck(solid === false, `${model}: the exit tile is walkable (not into a wall)`);
  console.log(`${model} (face ${d.face}): enter=${enter.inside} exit-${east ? "east" : "south"}=${east ? info.exitOnEast : info.exitOnSouth} shopkeeper->#${panel}=${ui[panel]} land=${px},${py}(solid=${solid})`);
}

console.log(fails.length ? "✗ FAILED:\n - " + fails.join("\n - ") : "✓ houseshop: walk-in + shopkeeper opens the shop + face-correct walkable exit (store/bank/armory)");
await b.close();
process.exit(fails.length ? 1 : 0);
