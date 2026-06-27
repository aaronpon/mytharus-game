// GE integration — the per-WINDOW Bond-mint cap (MYTHARUS_BOND_MINT_CAP), which is DISTINCT from
// the per-call cap (exchange.it.test.js covers per-call). Drives the real Colyseus room.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-ge-it2-test.db"; // unique /tmp DB — store._reset() refuses non-/tmp
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
process.env.MYTHARUS_ADMINS = "capadmin";
process.env.MYTHARUS_BOND_MINT_CAP = "200"; // low per-window cap so the test can cross it cheaply
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset();
__resetForTests();

const PORT = 2615, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (name, opts = {}) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), ...opts });
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

async function player(name) {
  const r = await join(name);
  const st = { econ: null, notes: [], errors: [] };
  r.onMessage("econ", (s) => { st.econ = s; });
  r.onMessage("ge_note", (m) => st.notes.push(m));
  r.onMessage("ge_error", (m) => st.errors.push(m.error));
  await wait(300);
  return { r, st };
}

test("admin Bond-mint: the per-WINDOW cap rejects mints that exceed the rolling total", async () => {
  const admin = await player("capadmin");
  const target = await player("captarget");
  assert.equal((target.st.econ.items.bond || 0), 0);

  // 1) mint 150 (<= cap 200) -> ok
  admin.r.send("admin_mintbond", { account: "captarget", qty: 150 });
  await wait(400);
  assert.equal(target.st.econ.items.bond, 150, "first mint (150) credited");

  // 2) mint 100 would make the window total 250 > cap 200 -> rejected with ge_error "cap"
  admin.r.send("admin_mintbond", { account: "captarget", qty: 100 });
  await wait(400);
  assert.ok(admin.st.errors.includes("cap"), "per-window cap rejection (ge_error 'cap') sent");
  assert.equal(target.st.econ.items.bond, 150, "no bonds minted past the window cap");

  // 3) minting up to EXACTLY the cap (150 + 50 = 200, not > 200) is allowed
  admin.r.send("admin_mintbond", { account: "captarget", qty: 50 });
  await wait(400);
  assert.equal(target.st.econ.items.bond, 200, "minting to exactly the cap is allowed");

  // 4) any further mint is now blocked (200 already in the window)
  admin.r.send("admin_mintbond", { account: "captarget", qty: 1 });
  await wait(400);
  assert.equal(target.st.econ.items.bond, 200, "window is full -> further mints blocked");
});
