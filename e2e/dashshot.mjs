import { chromium } from "playwright";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport:{width:1000,height:680} });
await ctx.addInitScript(() => { try { localStorage.setItem("mytharus_save_v1", JSON.stringify({
  skills:{combat:{xp:5200},mining:{xp:2100},woodcutting:{xp:1800},fishing:{xp:900},cooking:{xp:600},farming:{xp:1200}},
  wood:877, stone:6, coal:11, iron:4, gold:2, money:1540, meat:3, berry:7, mount:"horse"
})); } catch(e){} });
const page = await ctx.newPage();
const errs=[]; page.on("pageerror",e=>errs.push(e.message));
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil:"domcontentloaded", timeout:30000 });
await page.waitForSelector("#title",{timeout:15000});
await page.fill("#username","e2esmoke"); await page.fill("#password","e2e-smoke-pass-7"); await page.click("#start-btn");
await page.waitForSelector("#dashboard",{timeout:14000}); await page.waitForTimeout(1400);
await page.screenshot({ path:"/tmp/dash-desktop.png" });
const info = await page.evaluate(()=>{ const d=document.getElementById("dashboard"); const b=d.querySelectorAll(".stat b"); return { vis:d&&d.style.display!=="none", av:!!d.querySelector("#dash-avatar"), play:!!d.querySelector("#dash-play"), items:d.querySelectorAll(".dslot").length, news:d.querySelectorAll(".dnews").length, total:b[0]&&b[0].textContent, combat:b[1]&&b[1].textContent }; });
await page.setViewportSize({width:390,height:844}); await page.waitForTimeout(800);
await page.screenshot({ path:"/tmp/dash-mobile.png", fullPage:true });
await page.setViewportSize({width:1000,height:680}); await page.waitForTimeout(300);
await page.click("#dash-play");
const entered = await page.waitForFunction(()=>window.__dbg&&window.__dbg.pos&&window.__dbg.pos().x>0,{timeout:20000}).then(()=>true).catch(()=>false);
console.log("dash:", JSON.stringify(info), "| play-enters:", entered, "| errors:", errs.slice(0,3).join("|")||"none");
await b.close();
