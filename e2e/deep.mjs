import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const USER = "e2esmoke", PASS = "e2e-smoke-pass-7";
const errs = [], results = [];
const ok = (c, l) => { results.push((c ? "✓" : "✗ FAIL") + " " + l); return c; };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("401")) errs.push(m.text().slice(0, 140)); });
page.on("pageerror", (e) => errs.push(e.message.slice(0, 140)));
const dbg = (fn) => page.evaluate(fn);

await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username", USER); await page.fill("#password", PASS); await page.click("#start-btn");
let authed = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
if (!authed) { await page.click("#auth-switch"); await page.waitForTimeout(300); await page.fill("#username", USER); await page.fill("#password", PASS); await page.click("#start-btn"); await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }); }
await page.click("#dash-play");
await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 });
await page.waitForFunction(() => window.__dbg && window.__dbg.pos().x > 0, { timeout: 10000 });
await page.waitForTimeout(800);
ok(1, "logged in + entered");

await page.mouse.click(500, 350);
const p0 = await dbg(() => window.__dbg.pos());
await page.keyboard.down("w"); await page.waitForTimeout(500); await page.keyboard.up("w"); await page.waitForTimeout(200);
const p1 = await dbg(() => window.__dbg.pos());
ok(Math.hypot(p1.x - p0.x, p1.y - p0.y) > 0, `movement: WASD moves the player (${p0.x},${p0.y})->(${p1.x},${p1.y})`);

await dbg(() => window.__dbg.give("pick")); await page.waitForTimeout(300);
ok((await dbg(() => window.__dbg.tools())).includes("pick"), "received pickaxe (in backpack)");
await page.click("#inv-btn"); await page.waitForSelector("#inventory:not(.hidden)", { timeout: 4000 });
await page.click('[data-tool="pick"]'); await page.waitForTimeout(200);
await page.click("#hotbar .slot:nth-child(3)"); await page.waitForTimeout(300); // place onto slot 3 WHILE backpack is open -> exercises the z-index fix
const slots = await dbg(() => window.__dbg.slots());
ok(slots[2] === "pick", `placed pickaxe in hotbar slot 3 over the open backpack (${JSON.stringify(slots)})`);
ok(!(await page.$eval("#hotbar .slot:nth-child(3)", (e) => e.classList.contains("empty"))), "slot 3 now filled");
await page.click("#inv-close").catch(() => {});

const before = await dbg(() => ({ tools: window.__dbg.tools(), seeds: window.__dbg.inv().seeds }));
for (let i = 0; i < 4; i++) { await dbg(() => window.__dbg.hurt(40)); await page.waitForTimeout(450); }
await page.waitForTimeout(1300);
const after = await dbg(() => ({ tools: window.__dbg.tools(), inv: window.__dbg.inv(), tombs: window.__dbg.tombs() }));
ok(!after.tools.includes("pick"), `death stripped the pickaxe (${JSON.stringify(before.tools)} -> ${JSON.stringify(after.tools)})`);
ok(after.inv.seeds === 0, `death dropped the seeds (${before.seeds} -> ${after.inv.seeds})`);
ok(after.tombs >= 1, `death created a tombstone (${after.tombs})`);
ok(await page.$eval("#hotbar .slot:nth-child(3)", (e) => e.classList.contains("empty")), "slot 3 emptied after death");

console.log(results.join("\n"));
console.log("\nJS errors: " + errs.length); errs.slice(0, 8).forEach((e) => console.log("  - " + e));
await browser.close();
process.exit(results.some((r) => r.includes("FAIL")) || errs.length ? 1 : 0);
