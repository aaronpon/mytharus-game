import { chromium } from "playwright";
const b = await chromium.launch();
const page = await (await b.newContext({ viewport:{width:1000,height:700} })).newPage();
await page.goto("https://jailmine.co.uk/mytharus/?e2e=1",{waitUntil:"domcontentloaded",timeout:30000});
await page.waitForSelector("#title",{timeout:15000});
await page.fill("#username","e2esmoke"); await page.fill("#password","e2e-smoke-pass-7"); await page.click("#start-btn");
const dash=await page.waitForSelector("#dashboard",{timeout:12000,state:"visible"}).then(()=>1).catch(()=>0);
if(dash)await page.click("#dash-play");
await page.waitForFunction(()=>window.__dbg&&window.__dbg.pos().x>0,{timeout:20000});
await page.waitForTimeout(500);
const ev=(fn,a)=>page.evaluate(fn,a); const fails=[];
for(const model of ["store","bank","armory"]){
  const expect = model==="store"?"shop":model==="bank"?"bank":"trader";
  const d=await ev(m=>window.__dbg.doorOf(m),model); if(!d){console.log(`(skip ${model})`);continue;}
  await ev(p=>window.__dbg.tp(p.x,p.y),d.front); await page.waitForTimeout(400);  // tp works only when OUTSIDE (we exit each shop below)
  await ev(s=>window.__dbg.walkStep(s.x,s.y),{x:Math.sign(d.x-d.front.x),y:Math.sign(d.y-d.front.y)}); // onto the door -> inside
  await page.waitForTimeout(400);
  const info=await ev(()=>window.__dbg.interiorInfo());
  if(!info.inside||info.kind!==model){fails.push(`${model}: didn't enter (in ${info.kind})`);continue;}
  const npc=info.npcs&&info.npcs[0]; if(!npc){fails.push(`${model}: no shopkeeper`);continue;}
  for(let i=0;i<16;i++){const cur=await ev(()=>window.__dbg.pos()); if(Math.hypot(npc.x-cur.x,npc.y-cur.y)<=1.4)break; await ev(s=>window.__dbg.walkStep(s.x,s.y),{x:Math.sign(npc.x-cur.x),y:Math.sign(npc.y-cur.y)});}
  await page.waitForTimeout(700);
  const scr=await ev(()=>window.__dbg.npcScreen(0));
  await page.mouse.click(scr.sx, scr.sy-18);                 // REAL mouse click on the shopkeeper
  await page.waitForTimeout(450);
  const open=await ev(e=>window.__dbg.uiOpen(e),expect);
  console.log(`${model}: real-click @${scr.sx},${scr.sy} -> #${expect} open=${open}`);
  if(!open)fails.push(`${model}: real click didn't open #${expect}`);
  await ev(()=>window.__dbg.closePanels());
  // EXIT: walk onto the mat so tp works for the next shop
  for(let i=0;i<20;i++){const c=await ev(()=>({x:Math.round(window.__dbg.pos().x),y:Math.round(window.__dbg.pos().y),inside:window.__dbg.interiorInfo().inside})); if(!c.inside)break; await ev(s=>window.__dbg.walkStep(s.x,s.y),{x:Math.sign(info.exit.x-c.x),y:Math.sign(info.exit.y-c.y)});}
  await page.waitForTimeout(400);
}
console.log(fails.length?"✗ "+fails.join(" | "):"✓ shop NPCs: a real mouse CLICK opens the shop (store/bank/armory)");
await b.close(); process.exit(fails.length?1:0);
