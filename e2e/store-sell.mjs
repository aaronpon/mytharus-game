// Full-flow e2e: log into the LIVE game via a MOCK EVM wallet (real viem signature -> real SIWE),
// open the store, and tap a backpack item to SELL it — asserting the server-authoritative econ_sell
// round-trips (item count drops, coins rise). Reusable mock-wallet harness for future full-flow e2e.
//
//   node e2e/store-sell.mjs
//
import { chromium } from "playwright";
import { createRequire } from "module";

// viem lives in server/node_modules — resolve it from there, not the e2e/ ancestry
const req = createRequire("/home/ec2-user/mytharus-game/server/index.js");
const { privateKeyToAccount } = await import(req.resolve("viem/accounts"));
const acct = privateKeyToAccount("0x" + "a7".repeat(32)); // fixed test wallet
const addr = acct.address.toLowerCase();

// 1) pre-seed the account with sellable wood (it's offline -> login loads this from the DB)
process.env.MYTHARUS_DB = "/home/ec2-user/mytharus-game/server/data/mytharus.db";
const store = await import("../server/store.js");
await store.saveAccount(addr, 500, { __init: true, seeds: {}, items: { wood: 10 } });
console.log("pre-seeded", addr, "-> wood:10 money:500");

const URL = "https://game.jailmine.co.uk/?e2e=1";
const errs = [];
const fail = (msg) => { console.log("FAIL —", msg); if (errs.length) console.log(errs.join("\n")); process.exit(1); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1100, height: 720 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => errs.push("pageerror: " + e.message.slice(0, 160)));
page.on("console", (m) => { if (m.type() === "error") errs.push("console: " + m.text().slice(0, 160)); });

// the mock wallet asks node to produce a REAL signature (viem) for personal_sign
await page.exposeFunction("__sign", (msg) => acct.signMessage({ message: msg }));

// inject a mock EIP-1193 provider + EIP-6963 announce BEFORE the app script runs
await ctx.addInitScript((address) => {
  const provider = {
    request: async ({ method, params }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [address];
      if (method === "eth_chainId") return "0x2105"; // Base
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      if (method === "personal_sign") return await window.__sign(params[0]);
      throw new Error("mock wallet: unsupported " + method);
    },
    on() {}, removeListener() {},
  };
  window.ethereum = provider;
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", {
    detail: { info: { uuid: "00000000-0000-0000-0000-000000000001", name: "MockWallet", icon: "data:image/svg+xml,", rdns: "test.mock" }, provider },
  }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}, acct.address);

await (async () => {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("#title", { timeout: 15000 });

  // connect wallet -> modal -> MockWallet -> SIWE (mock signs) -> token
  await page.click("#start-btn");
  const haveOpt = await page.waitForSelector("#wallet-modal .wallet-opt", { timeout: 8000 }).then(() => 1).catch(() => 0);
  if (!haveOpt) return fail("wallet modal / MockWallet option didn't appear");
  await page.click("#wallet-modal .wallet-opt");

  // lobby -> play
  const lobby = await page.waitForSelector("#dashboard", { timeout: 20000, state: "visible" }).then(() => 1).catch(() => 0);
  if (!lobby) return fail("SIWE login didn't reach the lobby (#dashboard)");
  await page.click("#dash-play");

  // first-join username prompt (only on the very first run for this account)
  await page.waitForTimeout(1500);
  if (await page.isVisible("#uname-modal").catch(() => false)) {
    for (const name of ["MockTester", "MockSeller", "MockcZ"]) {
      await page.fill("#uname-input", name); await page.click("#uname-go"); await page.waitForTimeout(800);
      if (!(await page.isVisible("#uname-modal").catch(() => false))) break;
    }
  }

  const inGame = await page.waitForFunction(() => document.getElementById("title")?.classList.contains("hidden"), { timeout: 20000 }).then(() => 1).catch(() => 0);
  if (!inGame) return fail("never reached in-game (title still showing)");
  await page.waitForTimeout(1500); // let the econ snapshot arrive

  // open the store + backpack via the e2e hook
  const opened = await page.evaluate(() => window.__dbg.openstore());
  console.log("openstore:", JSON.stringify(opened));
  const haveSell = await page.waitForSelector("#inv-body .inv-item[data-sell]", { timeout: 8000 }).then(() => 1).catch(() => 0);
  if (!haveSell) return fail("no sellable backpack item appeared in the store (data-sell)");

  const before = await page.evaluate(() => window.__dbg.inv());
  await page.click("#inv-body .inv-item[data-sell]"); // sell ONE
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => window.__dbg.inv());

  const woodDropped = (before.wood || 0) - (after.wood || 0) === 1;
  const coinsUp = (after.money || 0) > (before.money || 0);
  console.log(`before: wood=${before.wood} money=${before.money} | after: wood=${after.wood} money=${after.money}`);
  console.log(`shopping=${opened.shopping} invOpen=${opened.invOpen} woodDropped(-1)=${woodDropped} coinsUp=${coinsUp} errors=${errs.length}`);
  const ok = opened.shopping && opened.invOpen && woodDropped && coinsUp && errs.length === 0;
  if (!ok && errs.length) console.log(errs.join("\n"));
  console.log(ok ? "PASS — store click-to-sell works end to end" : "FAIL");
  await browser.close();
  process.exit(ok ? 0 : 1);
})();
