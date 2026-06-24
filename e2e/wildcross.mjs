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
await page.evaluate(()=>window.__dbg.gainXp("combat",3000)); // clear the Wilderness II combat gate (>=10) so the crossing is allowed
await page.evaluate(()=>window.__dbg.tp(40,3)); // a few tiles BELOW the transition strip
await page.waitForTimeout(1000);
const start = await page.evaluate(()=>window.__dbg.pos());
let crossed=false, log=[];
for (let i=0;i<6;i++){
  const r = await page.evaluate(()=>window.__dbg.walkStep(0,-1)); // walk NORTH onto the red
  const ds = await page.evaluate(()=>window.__dbg.deepstate());
  log.push(`${r.x},${r.y}${ds.inside?"[IN:"+ds.kind+ds.lvl+"]":""}`);
  if (ds.inside && ds.kind==="wild"){crossed=true;break;}
  await page.waitForTimeout(80);
}
let backOk=false;
if (crossed){ await page.evaluate(()=>window.__dbg.deepstep("out")); await page.waitForTimeout(400);
  const ds2 = await page.evaluate(()=>window.__dbg.deepstate()); const p2 = await page.evaluate(()=>window.__dbg.pos());
  backOk = !ds2.inside && p2.map==="1_0" && p2.y>=2; }
console.log("start:",JSON.stringify(start),"| walk:",log.join(" -> "),"| backOk:",backOk);
console.log((crossed&&backOk)?"✓ walk ONTO the red strip -> Wild I; return -> no bounce":"✗ edge-walk broken");
await b.close(); process.exit((crossed&&backOk)?0:1);
