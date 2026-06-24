import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport:{width:1000,height:680} })).newPage();
const errs=[]; page.on("pageerror",e=>errs.push(e.message));
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil:"domcontentloaded", timeout:30000 });
await page.waitForSelector("#title",{timeout:15000});
await page.fill("#username","e2esmoke"); await page.fill("#password","e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard",{timeout:12000,state:"visible"}).then(()=>1).catch(()=>0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(()=>window.__dbg&&window.__dbg.pos().x>0,{timeout:20000});
await page.waitForTimeout(800);
const spawn = await page.evaluate(()=>window.__dbg.pos());
await page.screenshot({ path:"/tmp/sq-town.png" });
// town -> wilderness crossing (town 1_1 gy36-72; walk N off the top to 1_0)
await page.evaluate(()=>window.__dbg.tp(54,38)); await page.waitForTimeout(700);
let cross="(none)";
for (let i=0;i<8;i++){ await page.evaluate(()=>window.__dbg.walkStep(0,-1)); const p=await page.evaluate(()=>window.__dbg.pos()); if(p.map&&p.map!=="1_1"){cross=p.map;break;} await page.waitForTimeout(150); }
await page.waitForTimeout(600);
await page.screenshot({ path:"/tmp/sq-after.png" });
const pend = await page.evaluate(()=>window.__dbg.pos());
console.log(`spawn=${JSON.stringify(spawn)} townNorthCross=${cross} end=${JSON.stringify(pend)} errors=${errs.slice(0,3).join("|")||"none"}`);
await b.close();
