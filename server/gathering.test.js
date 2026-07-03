// Resource-gathering coverage: wood/stone come ONLY from a real, adjacent, non-depleted world
// node, at most 1/sec, 1-2 per hit. World-verified — you can't conjure resources from thin air.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-gathering-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");
const { World, T } = await import("../js/world.js");
const W = new World(108, 108, 1337); // the same deterministic world the server builds

function findProp(type) { // a node with a walkable tile just south of it to stand on
  for (let y = 0; y < 108; y++) for (let x = 0; x < 108; x++) {
    if (!W.inBounds(x, y) || !W.inBounds(x, y + 1)) continue;
    const p = W.props[W.idx(x, y)];
    const below = W.ground[W.idx(x, y + 1)];
    if (p && p.type === type && below !== T.WATER && below !== T.DOCK && !W.props[W.idx(x, y + 1)]) return { x, y };
  }
  return null;
}
function findDryEmptyTile() {
  for (let y = 30; y < 50; y++) for (let x = 30; x < 50; x++) { // scan inside the town quadrant [36,72) so the tile is real land, not the void-corner ocean
    if (!W.inBounds(x, y) || W.props[W.idx(x, y)]) continue;
    if (W.ground[W.idx(x, y)] === T.WATER || W.ground[W.idx(x, y)] === T.DOCK) continue;
    return { x, y };
  }
  return { x: 45, y: 45 }; // known dry grass in the town cell
}

const PORT = 2617, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (name, opts = {}) => new Client(URL).joinOrCreate("mytharus", { name, token: sign(name), ...opts });
const woodOf = (e) => (e && e.items && e.items.wood) || 0;
const stoneOf = (e) => (e && e.items && e.items.stone) || 0;
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("gathering: chopping a real tree yields 1-2 wood", async () => {
  const tree = findProp("tree"); assert.ok(tree, "the world contains a tree node");
  const r = await join("Chop", { x: tree.x, y: tree.y + 1 }); // stand beside it
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  const w0 = woodOf(econ);
  r.send("econ_gather", { kind: "wood", x: tree.x, y: tree.y }); await wait(350);
  const got = woodOf(econ) - w0;
  assert.ok(got === 1 || got === 2, `a chop yields 1 or 2 wood (got ${got})`);
  await r.leave();
});

test("gathering: an immediate second chop of the same node yields nothing (cooldown + depletion)", async () => {
  const tree = findProp("tree");
  const r = await join("Chop2", { x: tree.x, y: tree.y + 1 });
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  r.send("econ_gather", { kind: "wood", x: tree.x, y: tree.y }); await wait(350);
  const w1 = woodOf(econ);
  r.send("econ_gather", { kind: "wood", x: tree.x, y: tree.y }); await wait(250);
  assert.equal(woodOf(econ), w1, "the immediate re-chop granted no extra wood");
  await r.leave();
});

test("gathering: mining a real rock yields 1-2 stone", async () => {
  const rock = findProp("rock");
  if (!rock) { console.log("[gathering] no surface rock with a free south tile — skipping stone-yield assertion"); return; }
  const r = await join("Mine", { x: rock.x, y: rock.y + 1 });
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  const s0 = stoneOf(econ);
  r.send("econ_gather", { kind: "stone", x: rock.x, y: rock.y }); await wait(350);
  const got = stoneOf(econ) - s0;
  assert.ok(got === 1 || got === 2, `mining yields 1 or 2 stone (got ${got})`);
  await r.leave();
});

test("gathering: chopping where there is no tree yields nothing (world-verified)", async () => {
  const dry = findDryEmptyTile();
  const r = await join("Faker", { x: dry.x, y: dry.y });
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  const w0 = woodOf(econ);
  r.send("econ_gather", { kind: "wood", x: dry.x, y: dry.y }); await wait(300);
  assert.equal(woodOf(econ), w0, "no wood conjured from an empty tile");
  await r.leave();
});

test("gathering: a burst of 20 chops on one node still yields at most one node's worth (1/sec cap + depletion)", async () => {
  const tree = findProp("tree");
  const r = await join("Burst", { x: tree.x, y: tree.y + 1 });
  let econ = null; r.onMessage("econ", (s) => { econ = s; });
  await wait(400);
  const w0 = woodOf(econ);
  for (let i = 0; i < 20; i++) r.send("econ_gather", { kind: "wood", x: tree.x, y: tree.y });
  await wait(600);
  const got = woodOf(econ) - w0;
  assert.ok(got <= 2, `a 20-message burst yields at most one chop's worth (got ${got})`);
  await r.leave();
});
