// Server-authoritative skills — live anti-cheat check:
//  (1) skills load from the server snapshot (panel shows levels, no errors),
//  (2) an ONLINE forge attempt (__dbg.gainXp) has ZERO effect on Combat level — the live server has no
//      test hook, so client-claimed XP is ignored. This is the cheat that the migration kills.
import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1000, height: 680 } })).newPage();
const errs = []; page.on("pageerror", (e) => errs.push(e.message));
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 20000 });
await page.waitForTimeout(1500); // let the first econ snapshot (skills) arrive
const cl0 = await page.evaluate(() => window.__dbg.combatLevel()); // { combat, combatSkill, levels{...} }
// forge attempt: ask for a massive combat grant. Online this routes to the server, which (on live)
// has no MYTHARUS_TEST_HOOKS -> ignored. Locally gainXp is also a no-op when connected.
await page.evaluate(() => window.__dbg.gainXp("combat", 99999));
await page.waitForTimeout(2000); // allow any (ignored) round-trip + snapshot
const cl1 = await page.evaluate(() => window.__dbg.combatLevel());
const unchanged = cl0.combat === cl1.combat && cl0.combatSkill === cl1.combatSkill;
const sane = Number.isFinite(cl1.combat) && cl1.combat >= 1;
console.log(`RESULT combatBefore=${cl0.combat}(skill ${cl0.combatSkill}) combatAfter=${cl1.combat}(skill ${cl1.combatSkill}) forgeHadNoEffect=${unchanged} sane=${sane} errors=${errs.slice(0, 3).join("|") || "none"}`);
await b.close();
process.exit(unchanged && sane && errs.length === 0 ? 0 : 1);
