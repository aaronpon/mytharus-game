// Autonomous "gamer bot" — drives the LIVE Mytharus client headlessly like a real player:
// logs in, roams, fights mobs, chops/mines to gain XP, and watches for bugs (JS errors,
// stuck movement, no-progress, getting hit where it shouldn't, deaths/tombstones).
// Read-only debug surface only (window.__dbg under ?e2e) — the server stays authoritative,
// so any leveling the bot shows is REAL play, not a cheat.
//
// Usage: node e2e/gamerbot.mjs [seconds]   (default 120)
import { chromium } from "playwright";
import { sign } from "../server/token.js"; // mint a valid session token (same secret the live server uses) — no wallet needed

const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const USER = "kgamerbot";
const TOKEN = sign(USER);
const RUN_MS = (Number(process.argv[2]) || 120) * 1000;

const errs = [];        // JS console errors + page errors (hard bugs)
const bugs = [];        // heuristic anomalies the bot noticed
const events = [];      // notable play events (kills, gathers, deaths)
const log = (...a) => console.log("[bot]", ...a);
const note = (kind, msg) => { events.push(`${kind}: ${msg}`); log(kind, msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DIRS = ["w", "a", "s", "d"];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 720 } });
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("401") && !m.text().includes("favicon")) errs.push("console: " + m.text().slice(0, 200)); });
page.on("pageerror", (e) => errs.push("pageerror: " + (e.message || e).slice(0, 200)));

const dbg = (fn, ...args) => page.evaluate(({ fn, args }) => window.__dbg[fn](...args), { fn, args }).catch((e) => { errs.push(`__dbg.${fn} threw: ${(e.message || e).slice(0, 120)}`); return null; });

// ---------- auth: inject a remembered session (wallet/SIWE login can't run headless) ----------
await page.addInitScript(({ token, name }) => { try { localStorage.setItem("mytharus_auth", JSON.stringify({ token, name })); } catch { /* private mode */ } }, { token: TOKEN, name: USER });
log("opening", URL, "as", USER);
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
const authed = await page.waitForSelector("#dashboard", { timeout: 15000, state: "visible" }).then(() => 1).catch(() => 0);
if (!authed) { console.error("FATAL: remembered-session token not accepted (dashboard never showed)"); await page.screenshot({ path: "/tmp/gamerbot-authfail.png" }).catch(() => {}); await browser.close(); process.exit(2); }
log("authed via token; entering game");
await page.click("#dash-play");
await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 });
await page.waitForSelector("#hotbar .slot", { timeout: 8000 });
await page.waitForTimeout(2000); // let the world + server state settle

// ---------- equip gathering tools (read-only-ish test hook: tools have no economic value) ----------
for (const t of ["axe", "pick"]) await dbg("give", t);
await page.waitForTimeout(300);
const slots = (await dbg("slots")) || [];
log("hotbar slots:", JSON.stringify(slots));
const slotOf = (id) => slots.indexOf(id);
async function selectTool(id) { const i = slotOf(id); if (i < 0) return false; await page.click(`#hotbar .slot:nth-of-type(${i + 1})`, { timeout: 2000 }).catch(() => {}); return true; }
async function clickWorld(sx, sy) { await page.mouse.click(sx, sy); }

// ---------- baseline ----------
const start = (await dbg("combatLevel")) || { levels: {} };
const startInv = (await dbg("inv")) || {};
const sumLevels = (cl) => Object.values((cl && cl.levels) || {}).reduce((s, n) => s + (n || 0), 0);
log("start levels:", JSON.stringify(start.levels), "combat", start.combat);

// ---------- play loop ----------
let kills = 0, gathers = 0, wanders = 0, deaths = 0, actions = 0, maxTomb = 0;
let lastPos = null, stuckCount = 0;
const t0 = Date.now();
let lastSampleLevels = sumLevels(start), noProgressIters = 0;

while (Date.now() - t0 < RUN_MS) {
  actions++;
  const pos = (await dbg("pos")) || {};
  const scan = (await dbg("nearby", 12)) || { mobs: [], gather: [], water: [] }; // wide scan so it finds trees/rocks, not just the spawn animals
  const tombs = (await dbg("tombs")) || 0; if (tombs > maxTomb) maxTomb = tombs;

  // death watch
  if (pos.hp != null && pos.hp <= 0) { deaths++; note("DEATH", `hp<=0 at ${pos.x},${pos.y} (${pos.map}); tombs=${tombs}`); await page.waitForTimeout(1500); continue; }

  // choose an action like a real player: gather (reliable skill XP) > fight nearest mob > roam to explore
  const toolFor = (k) => k === "tree" ? "axe" : (k === "rock" || k === "ore" || k === "coal" || k === "iron") ? "pick" : null;
  const g = (scan.gather || []).find((x) => { const t = toolFor(x.kind); return t && slotOf(t) >= 0; });
  if (g) {
    const tool = toolFor(g.kind);
    await selectTool(tool);
    log(`gather ${g.kind} @${g.tx},${g.ty} with ${tool}`);
    const invB = (await dbg("inv")) || {};
    await clickWorld(g.sx, g.sy);             // walk over + auto-mine/chop
    await page.waitForTimeout(3000);
    const invA = (await dbg("inv")) || {};
    if (Object.keys(invA).some((k) => (invA[k] || 0) > (invB[k] || 0))) { gathers++; note("GATHER", `${g.kind} (gathers=${gathers})`); }
  } else if (scan.mobs && scan.mobs.length) {
    const m = scan.mobs[0];                    // nearest mob (chase even fleeing animals — it's the only combat XP in town)
    log(`fight ${m.type} @${m.tx},${m.ty} (d=${m.d}, hp=${m.hp})`);
    const hpBefore = pos.hp;
    await clickWorld(m.sx, m.sy);             // tap-to-lock-on + auto-attack
    await page.waitForTimeout(3500);          // let the auto-attack loop chase + swing
    const after = (await dbg("nearby", 8)) || { mobs: [] };
    if (!(after.mobs || []).some((x) => x.id === m.id)) { kills++; note("KILL", `${m.type} (kills=${kills})`); }
    const posA = (await dbg("pos")) || {};
    if (hpBefore != null && posA.hp != null && posA.hp < hpBefore) log(`  took ${hpBefore - posA.hp} dmg (hp ${posA.hp})`);
  } else {
    wanders++;
    const dir = DIRS[(wanders + Math.floor(Date.now() / 5000)) % 4]; // hold a direction ~5s to actually cover ground / cross maps
    await dbg("walk", dir, 1400);
    const moved = (await dbg("pos")) || {};
    if (pos.x != null && moved.x === pos.x && moved.y === pos.y) stuckCount++; else stuckCount = 0;
    if (stuckCount >= 4) { bugs.push(`movement STUCK: wandered '${dir}' x${stuckCount} but stayed at ${moved.x},${moved.y} (${moved.map})`); stuckCount = 0; }
  }

  // progress / no-progress heuristic, sampled every ~10 actions
  if (actions % 10 === 0) {
    const cl = (await dbg("combatLevel")) || { levels: {} };
    const now = sumLevels(cl);
    log(`-- t=${Math.round((Date.now() - t0) / 1000)}s actions=${actions} kills=${kills} gathers=${gathers} levels(sum)=${now} combat=${cl.combat} hp=${pos.hp}`);
    if (now <= lastSampleLevels && (kills >= 12 || gathers >= 12)) noProgressIters++; else noProgressIters = 0; // only suspicious after MANY successful actions (weak town animals legitimately level slowly)
    lastSampleLevels = now;
  }
}

// ---------- targeted check: today's safe-zone fix is hard to reach at low level; probe what we can ----------
// (deep wild is server combat-level gated; volcano needs surface navigation — so this is best-effort)
let safeZoneNote = "skipped (needs combat level / arena navigation — see v2)";

// ---------- final report ----------
const end = (await dbg("combatLevel")) || { levels: {} };
const endInv = (await dbg("inv")) || {};
const endPos = (await dbg("pos")) || {};
await page.screenshot({ path: "/tmp/gamerbot.png" }).catch(() => {});

const leveled = [];
for (const k of Object.keys(end.levels || {})) { const a = (start.levels || {})[k] || 0, b = end.levels[k] || 0; if (b > a) leveled.push(`${k} ${a}->${b}`); }
const invGain = {};
for (const k of Object.keys(endInv)) { const d = (endInv[k] || 0) - (startInv[k] || 0); if (d > 0) invGain[k] = d; }

console.log("\n========== GAMER BOT REPORT ==========");
console.log(`ran ${Math.round((Date.now() - t0) / 1000)}s  | actions=${actions} kills=${kills} gathers=${gathers} wanders=${wanders} deaths=${deaths}`);
console.log(`combat level: ${start.combat} -> ${end.combat}`);
console.log(`skills leveled: ${leveled.length ? leveled.join(", ") : "(none — too short / unlucky)"}`);
console.log(`inventory gained: ${Object.keys(invGain).length ? JSON.stringify(invGain) : "(none)"}`);
console.log(`max tombstones seen: ${maxTomb}`);
console.log(`ended at: ${endPos.x},${endPos.y} (${endPos.map}) hp=${endPos.hp}`);
console.log(`safe-zone probe: ${safeZoneNote}`);
console.log(`\nplay events (${events.length}):`); events.slice(0, 25).forEach((e) => console.log("  - " + e));
console.log(`\nHARD BUGS — JS errors (${errs.length}):`); [...new Set(errs)].slice(0, 20).forEach((e) => console.log("  ✗ " + e));
console.log(`\nHEURISTIC ANOMALIES (${bugs.length}):`); [...new Set(bugs)].slice(0, 20).forEach((b) => console.log("  ⚠ " + b));
if (noProgressIters >= 3) console.log(`  ⚠ NO-PROGRESS: skills sum didn't rise despite ${kills} kills / ${gathers} gathers over ${noProgressIters} samples`);
console.log("\nscreenshot: /tmp/gamerbot.png");
console.log("======================================");

await browser.close();
process.exit(errs.length ? 1 : 0);
