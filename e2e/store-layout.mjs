// Regression: the store opens the backpack BESIDE it (body.shopping); the store overlay must NOT
// darken or block clicks to the backpack. Pure CSS check (no login needed).
import { chromium } from "playwright";
const b = await chromium.launch();
const p = await (await b.newContext()).newPage();
await p.goto("https://game.jailmine.co.uk/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await p.waitForSelector("#title", { timeout: 15000 });
const r = await p.evaluate(() => {
  document.body.classList.add("shopping");
  document.getElementById("shop").classList.remove("hidden");
  document.getElementById("inventory").classList.remove("hidden");
  const cs = (sel) => getComputedStyle(document.querySelector(sel));
  return { shopPE: cs("#shop").pointerEvents, shopBg: cs("#shop").backgroundColor, invBoxPE: cs("#inventory .inv-box").pointerEvents, shopBoxPE: cs("#shop .inv-box").pointerEvents };
});
const transparent = /rgba\(0, 0, 0, 0\)|transparent/.test(r.shopBg);
const ok = r.shopPE === "none" && r.invBoxPE === "auto" && r.shopBoxPE === "auto" && transparent;
console.log(`overlay PE=${r.shopPE} bg=${r.shopBg} · inv-box PE=${r.invBoxPE} · shop-box PE=${r.shopBoxPE} -> ${ok ? "PASS" : "FAIL"}`);
await b.close(); process.exit(ok ? 0 : 1);
