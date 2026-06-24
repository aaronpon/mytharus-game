import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport:{width:900,height:600} })).newPage();
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil:"domcontentloaded", timeout:30000 });
await page.waitForSelector("#title",{timeout:15000});
await page.fill("#username","e2esmoke"); await page.fill("#password","e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard",{timeout:12000,state:"visible"}).then(()=>1).catch(()=>0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(()=>window.__dbg&&window.__dbg.pos().x>0,{timeout:20000});
await page.waitForTimeout(600);
const walkN = async ()=>{ let inside=false; for(let i=0;i<6;i++){ await page.evaluate(()=>window.__dbg.walkStep(0,-1)); const ds=await page.evaluate(()=>window.__dbg.deepstate()); if(ds.inside){inside=true;break;} await page.waitForTimeout(120);} return inside; };
// 1. UNDER-level at centre gate -> blocked + message
await page.evaluate(()=>window.__dbg.tp(54,3)); await page.waitForTimeout(600);
const underCross = await walkN();
const msg = await page.evaluate(()=>{ const m=document.body.innerText.match(/need Combat level[^\n]*/i); return m?m[0]:"(none)"; });
// 2. level up
await page.evaluate(()=>window.__dbg.gainXp("combat", 6000)); await page.waitForTimeout(250);
// 3. centre gate over-level -> crosses
await page.evaluate(()=>window.__dbg.tp(54,3)); await page.waitForTimeout(500);
const centreCross = await walkN();
if (centreCross){ await page.evaluate(()=>window.__dbg.deepstep("out")); await page.waitForTimeout(400); }
// 4. off-centre over-level -> NO cross
await page.evaluate(()=>window.__dbg.tp(40,3)); await page.waitForTimeout(500);
const offCross = await walkN();
console.log(`RESULT underCross=${underCross} msg="${msg}" | centreCross=${centreCross} offCentreCross=${offCross}`);
await b.close();
