// Multiplayer integration test: boot the real Colyseus room in-process and drive
// two clients through it. Run with `npm test` in this folder.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

// use a throwaway DB + a fixed token secret (set before importing)
process.env.MYTHARUS_DB = "/tmp/mytharus-room-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1"; // keep player/economy/PvP tests deterministic
const { createServer, __resetForTests } = await import("./index.js");
const store = await import("./store.js");
const { sign } = await import("./token.js");
store._reset();
__resetForTests(); // clear the module-level market/online registry for a clean run

// authed join helper — mirrors the real flow (login issues a token, client passes it)
const join = async (name, opts = {}) => { const r = await new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), ...opts }); try { r.send("set_username", { name }); } catch {} return r; };
// find a real tree in the deterministic world (seed 1337) so gather tests can target a node
const { World } = await import("../js/world.js");
const WORLD_T = new World(108, 108, 1337);
function findTree() {
  for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
    if (WORLD_T.inBounds(x, y) && WORLD_T.inBounds(x, y + 1)) { const p = WORLD_T.props[WORLD_T.idx(x, y)]; if (p && p.type === "tree") return { x, y }; }
  }
  return { x: 40, y: 30 };
}

const PORT = 2599;
const URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// the server now speed-clamps movement (anti-teleport), so tests must WALK to a spot in
// steps instead of jumping there. Sends the target repeatedly; the server advances toward
// it each tick and lands exactly once within reach.
async function walkTo(room, tx, ty) {
  for (let i = 0; i < 50; i++) {
    let p; room.state.players.forEach((pl, id) => { if (id === room.sessionId) p = pl; });
    if (p && Math.hypot(p.x - tx, p.y - ty) < 1.0) return;
    room.send("move", { x: tx, y: ty });
    await wait(200);
  }
}
let gameServer;

before(async () => { gameServer = createServer(); await gameServer.listen(PORT); });
after(async () => { await gameServer.gracefullyShutdown(false); });

test("two clients join, see each other, and movement syncs", async () => {
  const r1 = await join("Alice", { x: 40, y: 36 });
  const r2 = await join("Bob", { x: 41, y: 36 });
  await wait(350);

  const names = (room, self) => { const o = []; room.state.players.forEach((p, id) => { if (id !== self) o.push(p.name); }); return o; };
  assert.deepEqual(names(r1, r1.sessionId), ["Bob"], "Alice should see Bob");
  assert.deepEqual(names(r2, r2.sessionId), ["Alice"], "Bob should see Alice");

  // a small, plausible step (the server speed-clamps big jumps now)
  r1.send("move", { x: 42, y: 38, facing: 2, moving: true });
  await wait(250);
  let seen = null;
  r2.state.players.forEach((p, id) => { if (id === r1.sessionId) seen = { x: p.x, y: p.y, facing: p.facing }; });
  assert.deepEqual(seen, { x: 42, y: 38, facing: 2 }, "Bob sees Alice's new position");

  await r1.leave(); await r2.leave();
});

test("chat is broadcast to other clients with the sender's name", async () => {
  const r1 = await join("Sender");
  const r2 = await join("Receiver");
  await wait(250);

  const got = new Promise((resolve) => r2.onMessage("chat", resolve));
  r1.send("chat", { text: "hello valley" });
  const msg = await Promise.race([got, wait(1000).then(() => null)]);
  assert.ok(msg, "chat message should arrive");
  assert.equal(msg.name, "Sender");
  assert.equal(msg.text, "hello valley");

  await r1.leave(); await r2.leave();
});

test("economy is server-authoritative: coins load, buying deducts, persists across sessions", async () => {
  const r1 = await join("Farmer1");
  await wait(250);
  const me = () => { let p; r1.state.players.forEach((pl, id) => { if (id === r1.sessionId) p = pl; }); return p; };
  assert.equal(me().coins, 500, "new account starts with 500 coins");

  r1.send("econ_buyseed", { crop: "turnip" }); // turnip seed costs 20
  await wait(250);
  assert.equal(me().coins, 480, "buying a turnip seed deducts 20 (server-decided)");

  r1.send("econ_buyseed", { crop: "pumpkin" }); r1.send("econ_buyseed", { crop: "pumpkin" }); // 60 each
  await wait(250);
  assert.equal(me().coins, 360, "two pumpkin seeds deduct 120");

  await r1.leave(); // persist on leave
  await wait(300);
  const r2 = await join("Farmer1");
  await wait(250);
  let p2; r2.state.players.forEach((pl, id) => { if (id === r2.sessionId) p2 = pl; });
  assert.equal(p2.coins, 360, "balance persisted across reconnect");
  await r2.leave();
});

test("server refuses a purchase you can't afford", async () => {
  const r = await join("Broke");
  await wait(250);
  const me = () => { let p; r.state.players.forEach((pl, id) => { if (id === r.sessionId) p = pl; }); return p; };
  // drain coins by buying 25 pumpkin seeds (60 each = 1500 > 500) — most refused
  for (let i = 0; i < 25; i++) r.send("econ_buyseed", { crop: "pumpkin" });
  await wait(400);
  assert.ok(me().coins >= 0 && me().coins < 60, `coins floored, server refused overspend (got ${me().coins})`);
  await r.leave();
});

test("PvP only lands inside the arena (server-validated)", async () => {
  // spawn both inside the Wilderness PvP zone (N arm: x∈[36,72), y∈[0,36)), adjacent
  const a = await join("Atk", { x: 40, y: 10 });
  const b = await join("Def", { x: 41, y: 10 });
  await wait(250);
  const defHp = () => { let h; b.state.players.forEach((p, id) => { if (id === b.sessionId) h = p.health; }); return h; };
  assert.equal(defHp(), 100);
  // RS-style rolls can miss (damage is 0..maxHit), so swing a few times (off the 0.45s cooldown) until one lands
  for (let i = 0; i < 10 && defHp() === 100; i++) { a.send("attackPlayer", { target: b.sessionId }); await wait(500); }
  assert.ok(defHp() < 100, "PvP hit landed in the wilderness");

  // defender walks out to the safe centre (town cell starts at y=48) -> further hits do nothing
  await walkTo(b, 40, 40);
  await wait(200);
  const h1 = defHp();
  a.send("attackPlayer", { target: b.sessionId });
  await wait(250);
  assert.equal(defHp(), h1, "no PvP damage outside the arena");
  await a.leave(); await b.leave();
});

test("no valid token -> guest: can't impersonate or touch a real account", async () => {
  store.saveAccount("victim", 999, { __init: true, seeds: {} });
  const g = await new Client(URL).joinOrCreate("mytharus", { name: "victim" }); // NO token
  await wait(250);
  let p; g.state.players.forEach((pl, id) => { if (id === g.sessionId) p = pl; });
  assert.notEqual(p.name, "victim", "a guest can't claim the account's name");
  assert.equal(p.coins, 0, "guest didn't load the victim's coins");
  g.send("econ_buyseed", { crop: "turnip" });
  await wait(200);
  assert.equal((await store.getAccount("victim")).coins, 999, "guest can't spend/alter the real account");
  await g.leave();
});

test("marketplace: listing escrows server-owned goods; buy transfers coins + items", async () => {
  store.saveAccount("Seller1", 500, { __init: true, seeds: {}, items: { wood: 6 } }); // pre-seed (gathering is world-verified now)
  const a = await join("Seller1");
  const b = await join("Buyer1");
  await wait(300);
  const coins = (room) => { let c; room.state.players.forEach((p, id) => { if (id === room.sessionId) c = p.coins; }); return c; };
  let listings = [], aEcon = null, bEcon = null;
  b.onMessage("market", (m) => { listings = m.listings; });
  a.onMessage("econ", (s) => { aEcon = s; });
  b.onMessage("econ", (s) => { bEcon = s; });

  a.send("econ_query"); await wait(200); // pull a fresh snapshot now the listener is attached
  assert.ok(aEcon && aEcon.items.wood >= 5, "seller owns the seeded wood server-side");

  a.send("market_list", { item: "wood", qty: 5, price: 10 });
  await wait(450); // market broadcast is debounced (~250ms)
  const lst = listings.find((l) => l.item === "wood" && l.name === "Seller1");
  assert.ok(lst, "listing visible with seller name");
  assert.equal(aEcon.items.wood, 1, "listed wood (5 of 6) was escrowed out of the seller's inventory");

  const aBefore = coins(a), bBefore = coins(b);
  b.send("market_buy", { id: lst.id, qty: 2 }); // 2 * 10 = 20
  await wait(450);
  assert.equal(coins(b), bBefore - 20, "buyer charged");
  assert.equal(coins(a), aBefore + 20, "seller paid (coins conserved, not minted)");
  assert.equal(bEcon && bEcon.items.wood, 2, "buyer received the goods server-side");
  const after = listings.find((l) => l.id === lst.id);
  assert.equal(after && after.qty, 3, "listing quantity decremented");
  await a.leave(); await b.leave();
});

test("marketplace security: can't list goods you don't own; no self-buy/overspend/foreign-cancel", async () => {
  store.saveAccount("Sec1", 500, { __init: true, seeds: {}, items: { stone: 4 } }); // owns stone, but NO coal
  const a = await join("Sec1");
  const b = await join("Sec2");
  await wait(300);
  const aErr = []; a.onMessage("market_error", (m) => aErr.push(m.error));
  const bErr = []; b.onMessage("market_error", (m) => bErr.push(m.error));
  let listings = []; a.onMessage("market", (m) => { listings = m.listings; });

  // Sec1 owns no coal -> listing is refused (the fabrication exploit is closed)
  a.send("market_list", { item: "coal", qty: 5, price: 10 });
  await wait(250);
  assert.ok(aErr.includes("no_items"), "can't list items you don't own");
  assert.equal(listings.length, 0, "no phantom listing created");

  // list the stone Sec1 really owns, pricey, to test the buy/cancel guards
  a.send("market_list", { item: "stone", qty: 1, price: 1000000 });
  await wait(450); // market broadcast is debounced (~250ms) to throttle spam
  const lst = listings.find((l) => l.name === "Sec1");
  assert.ok(lst, "real listing created");
  a.send("market_buy", { id: lst.id, qty: 1 });  // own listing
  b.send("market_buy", { id: lst.id, qty: 1 });  // only 500 coins
  b.send("market_cancel", { id: lst.id });        // not the owner
  await wait(350);
  assert.ok(aErr.includes("self"), "self-buy refused");
  assert.ok(bErr.includes("coins"), "overspend refused");
  assert.ok(bErr.includes("not_owner"), "cancelling another's listing refused");
  await a.leave(); await b.leave();
});

test("inventory is server-authoritative: gather/harvest/sell go through the server", async () => {
  const tree = findTree();
  const r = await join("Econo", { x: tree.x, y: tree.y + 1 });
  let s = null; r.onMessage("econ", (snap) => { s = snap; });
  await wait(300);
  assert.ok(s, "client receives an econ snapshot on join");
  const coins0 = s.coins;
  r.send("econ_gather", { kind: "wood", x: tree.x, y: tree.y });  // 1-2 wood from a real tree
  await wait(300);
  assert.ok(s.items.wood === 1 || s.items.wood === 2, "server granted 1-2 wood from a real tree");
  r.send("econ_sell", { id: "wood", qty: s.items.wood }); // sell the gathered wood
  await wait(250);
  assert.equal(s.items.wood, 0, "wood sold");
  assert.ok(s.coins > coins0, "selling credited coins server-side");
  await r.leave(); // (farming plant->grow->harvest is covered by farming.test.js)
});

test("appearance syncs to other players and persists across reconnect", async () => {
  const a = await join("Looker");
  const b = await join("Watcher");
  await wait(300);
  const look = { skin: "#7a5230", hair: "#d23b32", hairStyle: "mohawk", shirt: "#27ae60", pants: "#2c2c2c" };
  a.send("appearance", { look });
  await wait(300);
  let seen; b.state.players.forEach((p, id) => { if (id === a.sessionId) seen = p.look; });
  assert.deepEqual(JSON.parse(seen), look, "watcher sees the exact synced look");
  await a.leave(); await wait(300);
  const a2 = await join("Looker");
  await wait(300);
  let mine; a2.state.players.forEach((p, id) => { if (id === a2.sessionId) mine = p.look; });
  assert.deepEqual(JSON.parse(mine), look, "look persisted across reconnect");
  await a2.leave();
});

test("appearance is sanitized: hostile/invalid values fall back to defaults", async () => {
  const a = await join("LookHacker");
  await wait(300);
  a.send("appearance", { look: { skin: "javascript:evil", hairStyle: "afro", shirt: "#27ae60" } });
  await wait(300);
  let seen; a.state.players.forEach((p, id) => { if (id === a.sessionId) seen = JSON.parse(p.look); });
  assert.equal(seen.shirt, "#27ae60", "a valid field is kept");
  assert.notEqual(seen.skin, "javascript:evil", "an invalid color is rejected");
  assert.equal(seen.hairStyle, "short", "an invalid style falls back to the default");
  await a.leave();
});

test("a leaving player is removed from room state", async () => {
  const r1 = await join("A");
  const r2 = await join("B");
  await wait(250);
  const before = r2.state.players.size;
  await r1.leave();
  await wait(300);
  assert.equal(r2.state.players.size, before - 1, "player count drops when one leaves");
  await r2.leave();
});
