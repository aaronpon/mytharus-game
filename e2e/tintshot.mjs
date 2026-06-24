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
await page.evaluate(()=>window.__dbg.tp(40,5)); // a few tiles below the top edge so the red strip shows above
await page.waitForTimeout(1400);
console.log("pos:", JSON.stringify(await page.evaluate(()=>window.__dbg.pos())));
await page.screenshot({ path: "/tmp/tint.png" });
await b.close();
