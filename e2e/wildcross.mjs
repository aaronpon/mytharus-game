import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 900, height: 600 } })).newPage();
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#title", { timeout: 15000 });
await page.fill("#username","e2esmoke"); await page.fill("#password","e2e-smoke-pass-7"); await page.click("#start-btn");
const dash = await page.waitForSelector("#dashboard",{timeout:12000,state:"visible"}).then(()=>1).catch(()=>0);
if (dash) await page.click("#dash-play");
await page.waitForFunction(()=>window.__dbg&&window.__dbg.pos().x>0,{timeout:20000});
await page.waitForTimeout(500);
await page.evaluate(()=>window.__dbg.tp(40,1));   // a known-walkable top-edge tile of the wilderness
await page.waitForTimeout(1200);
const start = await page.evaluate(()=>window.__dbg.pos());
let crossed=false, log=[];
for (let i=0;i<4;i++){
  const r = await page.evaluate(()=>window.__dbg.walkStep(0,-1)); // step toward/off the top edge (y decreasing)
  const ds = await page.evaluate(()=>window.__dbg.deepstate());
  log.push(`${r.x},${r.y}${ds.inside?"[IN:"+ds.kind+ds.lvl+"]":""}`);
  if (ds.inside && ds.kind==="wild"){crossed=true;break;}
  await page.waitForTimeout(100);
}
console.log("start:",JSON.stringify(start),"| walk:",log.join(" -> "));
console.log(crossed?"✓ CROSSING WORKS: stepping off the wilderness top edge enters Wild I (=> user is on a cached build)":"✗ crossing genuinely broken");
await b.close(); process.exit(crossed?0:1);
