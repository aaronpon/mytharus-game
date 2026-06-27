// E2E: potion shop — enter the Store, buy Strength+Regen, drink Strength -> 💪 buff badge.
// Verifies the new client (v=115) loads clean + the buy/drink round-trips work end to end.
import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
const errs = [];
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
page.on("pageerror", (e) => errs.push("PAGEERROR: " + e.message));
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(600);
const ev = (fn, a) => page.evaluate(fn, a); const fails = [];

const d = await ev(() => window.__dbg.doorOf("store"));
if (!d) fails.push("no store door");
else {
  await ev((p) => window.__dbg.tp(p.x, p.y), d.front); await page.waitForTimeout(400);
  await ev((s) => window.__dbg.walkStep(s.x, s.y), { x: Math.sign(d.x - d.front.x), y: Math.sign(d.y - d.front.y) });
  await page.waitForTimeout(400);
  const info = await ev(() => window.__dbg.interiorInfo());
  if (!info.inside || info.kind !== "store") fails.push(`didn't enter store (in ${info.kind})`);
  else {
    const npc = info.npcs && info.npcs[0];
    for (let i = 0; i < 16; i++) { const c = await ev(() => window.__dbg.pos()); if (Math.hypot(npc.x - c.x, npc.y - c.y) <= 1.4) break; await ev((s) => window.__dbg.walkStep(s.x, s.y), { x: Math.sign(npc.x - c.x), y: Math.sign(npc.y - c.y) }); }
    await page.waitForTimeout(600);
    const scr = await ev(() => window.__dbg.npcScreen(0));
    await page.mouse.click(scr.sx, scr.sy - 18);
    await page.waitForTimeout(500);
    if (!(await ev(() => window.__dbg.uiOpen("shop")))) fails.push("shop didn't open");
    else {
      const potBtns = await ev(() => document.querySelectorAll('#shop [data-act="buypotion"]').length);
      const hasTitle = await ev(() => (document.getElementById("shop").textContent || "").includes("Potions"));
      if (potBtns < 2) fails.push(`shop Potions buy buttons missing (${potBtns})`);
      if (!hasTitle) fails.push("no Potions section title");
      const num = (s) => parseInt(String(s).replace(/\D/g, "")) || 0;
      const cash0 = num(await ev(() => document.getElementById("shop-cash").innerText));
      await page.click('#shop [data-act="buypotion"][data-id="strength"]'); await page.waitForTimeout(500);
      const cash1 = num(await ev(() => document.getElementById("shop-cash").innerText));
      if (cash0 - cash1 !== 120) fails.push(`strength buy != 120 (${cash0}->${cash1})`);
      await page.click('#shop [data-act="buypotion"][data-id="regen"]'); await page.waitForTimeout(500);
      const cash2 = num(await ev(() => document.getElementById("shop-cash").innerText));
      if (cash1 - cash2 !== 80) fails.push(`regen buy != 80 (${cash1}->${cash2})`);
      console.log(`cash: ${cash0} -> str -> ${cash1} -> regen -> ${cash2}`);
      await ev(() => window.__dbg.closePanels());
      await page.click("#inv-btn"); await page.waitForTimeout(400);
      const potCells = await ev(() => document.querySelectorAll('#inventory [data-kind="potion"]').length);
      if (potCells < 2) fails.push(`potions not in backpack (${potCells})`);
      if (!(await ev(() => !!document.querySelector('#inventory [data-kind="potion"][data-id="strength"]')))) fails.push("no strength cell to drink");
      else {
        await page.click('#inventory [data-kind="potion"][data-id="strength"]'); await page.waitForTimeout(900);
        const buff = await ev(() => { const e = document.getElementById("buffs"); return e ? e.innerText : ""; });
        const left = await ev(() => !!document.querySelector('#inventory [data-kind="potion"][data-id="strength"]'));
        console.log("buffs after drink:", JSON.stringify(buff), "| strength cell remains:", left);
        if (!buff.includes("💪")) fails.push("no 💪 buff badge after drinking strength");
        if (left) fails.push("strength potion not consumed (cell still present)");
      }
    }
  }
}
if (errs.length) fails.push("console errors: " + errs.slice(0, 3).join(" | "));
console.log(fails.length ? "✗ " + fails.join(" | ") : "✓ potions: shop section + buy (str 120 / regen 80) + drink -> 💪 buff, 0 console errors");
await b.close(); process.exit(fails.length ? 1 : 0);
