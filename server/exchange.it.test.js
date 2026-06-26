// Grand Exchange + admin Bond-mint INTEGRATION tests — drive real clients through the live
// Colyseus room. Asserts the GE wiring (offer/match/collect) and that the admin Bond-mint is
// admin-gated (non-admins rejected) + audited.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-ge-it-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_ADMINS = "geadmin"; // allowlist one admin account (lowercased key)
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset();
__resetForTests();

const PORT = 2614, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (name, opts = {}) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), ...opts });
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

async function player(name, items = null) {
  if (items) store.saveAccount(name, 500, { __init: true, seeds: {}, items });
  const r = await join(name);
  const st = { econ: null, ge: null, mine: null, notes: [], errors: [] };
  r.onMessage("econ", (s) => { st.econ = s; });
  r.onMessage("ge", (m) => { st.ge = m; });
  r.onMessage("ge_mine", (m) => { st.mine = m; });
  r.onMessage("ge_note", (m) => st.notes.push(m));
  r.onMessage("ge_error", (m) => st.errors.push(m.error));
  await wait(300);
  return { r, st };
}

test("GE round-trip: sell + matching buy fills, both collect, coins conserved", async () => {
  const A = await player("geSellerX", { wood: 10 });
  const B = await player("geBuyerX");
  assert.equal(A.st.econ.items.wood, 10);
  const before = A.st.econ.coins + B.st.econ.coins;

  A.r.send("ge_offer", { side: "sell", item: "wood", qty: 6, price: 15 });
  await wait(300);
  assert.equal(A.st.econ.items.wood, 4, "6 wood escrowed");

  B.r.send("ge_offer", { side: "buy", item: "wood", qty: 4, price: 15 }); // matches 4 @15
  await wait(300);
  assert.equal(B.st.econ.coins, 500 - 60, "buyer escrowed 4*15");

  B.r.send("ge_collect", {}); await wait(250);
  assert.equal(B.st.econ.items.wood, 4, "buyer collected the goods");
  A.r.send("ge_collect", {}); await wait(250);
  assert.equal(A.st.econ.coins, 500 + 60, "seller collected the coins");

  const after = A.st.econ.coins + B.st.econ.coins;
  assert.equal(after, before, "coins conserved (no minting)");
});

test("admin Bond-mint: NON-admin is rejected (no bonds, no audit)", async () => {
  const U = await player("geuser");
  const mintsBefore = await store.bondMintedSince(0);
  U.r.send("admin_mintbond", { account: "geuser", qty: 50 }); // not an admin -> silently ignored
  await wait(300);
  assert.equal((U.st.econ.items.bond || 0), 0, "non-admin minted nothing");
  assert.equal(await store.bondMintedSince(0), mintsBefore, "no audit row written");
});

test("admin Bond-mint: an ADMINS account mints + writes an audit row", async () => {
  const admin = await player("geadmin");
  const target = await player("getarget");
  assert.equal((target.st.econ.items.bond || 0), 0);
  admin.r.send("admin_mintbond", { account: "getarget", qty: 25 });
  await wait(350);
  assert.equal(target.st.econ.items.bond, 25, "target received the minted bonds");
  const rows = await store.listBondMints(5);
  assert.ok(rows.some((x) => x.target === "getarget" && x.qty === 25 && x.by === "geadmin"), "audit row written");
});

test("admin Bond-mint: per-call cap is enforced", async () => {
  const admin = await player("geadmin");
  admin.r.send("admin_mintbond", { account: "getarget", qty: 999999999 }); // > MYTHARUS_BOND_MINT_MAX default 100000
  await wait(300);
  const note = admin.st.notes.filter((n) => n.kind === "minted").pop();
  assert.ok(note && note.qty <= 100000, "minted clamped to the per-call cap");
});
