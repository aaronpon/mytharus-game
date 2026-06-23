// Pre-deploy unit check (no browser): house/shop interiors — exit wall matches building facing,
// shopkeeper NPCs in shops, door objects carry `face`, and exit-front tiles are walkable on the surface.
import { World, makeInterior } from "../js/world.js?v=unit";

const fail = [];
const ok = (c, m) => { if (!c) fail.push(m); };

// --- interior generation: SE/east buildings exit on the EAST wall; SW on the SOUTH wall ---
const store = makeInterior("store", "sw");   // store core building is south-facing
ok(store.exit.x === (store.w >> 1) && store.exit.y === store.h - 1, `store exit south wall, got ${JSON.stringify(store.exit)}`);
ok(store.spawnInside.y === store.exit.y - 1, "store spawn 1 tile inside the south door");
ok(store.npcs && store.npcs[0] && store.npcs[0].role === "shop_store", "store has a shop_store shopkeeper");

const bank = makeInterior("bank", "se");
ok(bank.exit.x === bank.w - 1 && bank.exit.y === (bank.h >> 1), `bank exit EAST wall, got ${JSON.stringify(bank.exit)}`);
ok(bank.spawnInside.x === bank.exit.x - 1, "bank spawn 1 tile inside the east door");
ok(bank.npcs && bank.npcs[0] && bank.npcs[0].role === "shop_bank", "bank has a shop_bank banker");

const armory = makeInterior("armory", "se");
ok(armory.exit.x === armory.w - 1, "armory exit on the east wall");
ok(armory.npcs && armory.npcs[0] && armory.npcs[0].role === "shop_armory", "armory has a shop_armory armourer");

const house = makeInterior("house", "sw");
ok(!house.npcs, "home has NO shopkeeper");
ok(house.bed, "home keeps a bed");

// the shopkeeper must sit on open floor (not a wall) and not on the doorway
for (const intr of [store, bank, armory]) {
  const n = intr.npcs[0];
  ok(!intr.isSolid(n.x, n.y), `${intr.kind} shopkeeper on walkable floor`);
  ok(!(n.x === intr.exit.x && n.y === intr.exit.y), `${intr.kind} shopkeeper not on the doorway`);
  ok(!intr.isSolid(intr.spawnInside.x, intr.spawnInside.y), `${intr.kind} spawn on walkable floor`);
}

// --- surface doors carry `face`, and the exit-front tile is walkable (you don't exit into a wall) ---
const W = new World(80, 80, 1337);
const SHOP = ["bank", "store", "armory"];
const frontOf = (d) => (d.face === "se" ? { x: d.x + 1, y: d.y } : { x: d.x, y: d.y + 1 });
// mirror of main.js doorFront(): face-front if walkable, else any adjacent walkable tile
const exitTile = (d) => { const f = frontOf(d); if (!W.isSolid(f.x, f.y)) return f; for (const c of [{ x: d.x + 1, y: d.y }, { x: d.x, y: d.y + 1 }, { x: d.x - 1, y: d.y }, { x: d.x, y: d.y - 1 }]) if (!W.isSolid(c.x, c.y)) return c; return f; };
let sawSE = false, sawSW = false;
for (const d of W.doors) {
  ok("face" in d, `door @${d.x},${d.y} has a face field`);
  const e = exitTile(d);
  ok(!W.isSolid(e.x, e.y), `door ${d.model} @${d.x},${d.y} (face=${d.face}) has a WALKABLE exit tile ${e.x},${e.y}`);
  if (SHOP.includes(d.model)) ok(!W.isSolid(frontOf(d).x, frontOf(d).y), `shop ${d.model} exits on its FACE-correct front (face=${d.face})`); // the buildings the user actually uses
  if (d.face === "se") sawSE = true; else sawSW = true;
}
ok(sawSE, "at least one SE/east-facing building exists");
ok(sawSW, "at least one SW/south-facing building exists");
const bankDoor = W.doors.find((d) => d.model === "bank");
ok(bankDoor && bankDoor.face === "se", `core bank faces east (se), got ${bankDoor && bankDoor.face}`);

console.log(`doors: ${W.doors.length} | SE seen=${sawSE} SW seen=${sawSW}`);
console.log(fail.length ? "✗ FAILED:\n - " + fail.join("\n - ") : "✓ unit: interiors face-matched, shopkeepers present, doors carry face, exits land on walkable tiles");
process.exit(fail.length ? 1 : 0);
