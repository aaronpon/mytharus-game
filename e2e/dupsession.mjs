import { chromium } from "playwright";
const URL = "https://jailmine.co.uk/mytharus/?e2e=1";
const b = await chromium.launch();
const enter = async (tag) => {
  const page = await (await b.newContext({ viewport: { width: 800, height: 600 } })).newPage();
  const ev = [];
  page.on("websocket", (ws) => { if (/mytharus-ws/.test(ws.url())) { ev.push(`${tag} WS-OPEN`); ws.on("close", () => ev.push(`${tag} WS-CLOSE`)); } });
  page.on("console", (m) => { if (/disconnect|reconnect|reach|kicked|elsewhere/i.test(m.text())) ev.push(`${tag} console: ${m.text().slice(0,80)}`); });
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("#title", { timeout: 15000 });
  await page.fill("#username", "e2esmoke"); await page.fill("#password", "e2e-smoke-pass-7"); await page.click("#start-btn");
  let a = await page.waitForSelector("#dashboard", { timeout: 12000, state: "visible" }).then(() => 1).catch(() => 0);
  if (a) await page.click("#dash-play");
  return { page, ev };
};
const A = await enter("A"); 
await new Promise(r => setTimeout(r, 4000));
console.log("A after solo connect:", A.ev.join(" | ") || "(connected, stable)");
const B = await enter("B"); // 2nd session, SAME account
await new Promise(r => setTimeout(r, 5000));
console.log("A after B joined:", A.ev.join(" | "));
console.log("B:", B.ev.join(" | "));
console.log("A #online:", await A.page.textContent("#online").catch(() => "?"));
await b.close();
