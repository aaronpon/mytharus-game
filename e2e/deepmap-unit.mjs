// Pre-deploy unit check (no browser): deep-wild progressive lava + reachable edge + arriveDeep; surface no-lava.
import { makeDeepMap, World, T } from "../js/world.js";
const countLava = (m) => { let n = 0; for (const g of m.ground) if (g === T.LAVA) n++; return n; };
const reach = (ai) => { if (!ai.deeper) return true; const seen = new Set(), q = [[ai.spawnInside.x, ai.spawnInside.y]]; while (q.length) { const [x,y]=q.pop(), k=x+","+y; if (seen.has(k)||x<0||y<0||x>=ai.w||y>=ai.h||ai.isSolid(x,y)) continue; seen.add(k); if (y===ai.deeper.y) return true; q.push([x+1,y],[x-1,y],[x,y+1],[x,y-1]); } return false; };
const w1 = makeDeepMap("wild",1), w2 = makeDeepMap("wild",2), w3 = makeDeepMap("wild",3);
const l1 = countLava(w1), l2 = countLava(w2), l3 = countLava(w3);
const lavaRises = l1 < l2 && l2 < l3;
const reachAll = reach(w1) && reach(w2) && reach(w3);
const arriveOk = !!w1.arriveDeep && !w1.isSolid(w1.arriveDeep.x, w1.arriveDeep.y) && w1.arriveDeep.y !== w1.deeper.y;
const deeperWalkable = !w1.isSolid(w1.deeper.x, w1.deeper.y) && !w1.isSolid(2, w1.deeper.y) && !w1.isSolid(w1.w-2, w1.deeper.y);
const backWalkable = !w1.isSolid(2, w1.exit.y) && !w1.isSolid(w1.w-2, w1.exit.y);
let lavaSolid = true; for (let i=0;i<w3.ground.length;i++) if (w3.ground[i]===T.LAVA){ lavaSolid = w3.isSolid(i%w3.w,(i/w3.w)|0); break; }
const desertNoLava = countLava(makeDeepMap("desert",3)) === 0;
const wd = new World(80, 80, 1337);
let narmLava = 0; for (let y = 0; y < 22; y++) for (let x = 22; x < 58; x++) if (wd.ground[wd.idx(x,y)] === T.LAVA) narmLava++;
const surfNoLava = narmLava === 0;
let topWalkable = 0; for (let x = 22; x < 58; x++) if (!wd.isSolid(x, 0)) topWalkable++;
const topOk = topWalkable > 25;
const riftOk = !!wd.volcanoRift && !wd.isSolid(wd.volcanoRift.x, wd.volcanoRift.y);
const edgeXOk = !!(wd.deepWildEdge && wd.deepWildEdge.x != null) && !!(wd.deepDuneEdge && wd.deepDuneEdge.x != null);
// OPENNESS + EDGE-TO-EDGE reachability (the 1531 fix): the deep map must be roamable, not a corridor,
// and the deeper edge must be reachable across (nearly) its full width — not just the central column.
const openFrac = (m) => { let open = 0, tot = 0; for (let y = 1; y < m.h - 1; y++) for (let x = 1; x < m.w - 1; x++) { tot++; if (!m.isSolid(x, y)) open++; } return open / tot; };
const deepEdgeXs = (m) => { if (!m.deeper) return m.w; const seen = new Set(), xs = new Set(), q = [[m.spawnInside.x, m.spawnInside.y]]; while (q.length) { const [x, y] = q.pop(), k = x + "," + y; if (seen.has(k) || x < 0 || y < 0 || x >= m.w || y >= m.h || m.isSolid(x, y)) continue; seen.add(k); if (y === m.deeper.y) xs.add(x); q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]); } return xs.size; };
const open1 = openFrac(w1), open3 = openFrac(w3), openOk = open1 > 0.7 && open3 > 0.7;
const edgeXs1 = deepEdgeXs(w1), edgeXs3 = deepEdgeXs(w3), edgeWide = edgeXs1 >= 30 && edgeXs3 >= 30;
const ok = lavaRises && reachAll && arriveOk && deeperWalkable && backWalkable && lavaSolid && desertNoLava && surfNoLava && topOk && riftOk && edgeXOk && openOk && edgeWide;
console.log(`DEEP: lava L1/L2/L3=${l1}/${l2}/${l3} rises=${lavaRises} reach=${reachAll} arriveDeep=${arriveOk} deeperRow=${deeperWalkable} backRow=${backWalkable} lavaSolid=${lavaSolid} desertNoLava=${desertNoLava}`);
console.log(`OPEN: walkable L1=${(open1 * 100) | 0}% L3=${(open3 * 100) | 0}% (ok=${openOk}) | deeperEdgeReachableXs L1=${edgeXs1} L3=${edgeXs3}/34 (wide=${edgeWide})`);
console.log(`SURFACE: nArmLava=${narmLava} (noLava=${surfNoLava}) topWalkable=${topWalkable}/36 (ok=${topOk}) rift=${riftOk} edgeX=${edgeXOk}`);
console.log(ok ? "✓ unit: deep open + edge-to-edge + progressive lava + reachable + arriveDeep; surface no-lava + walkable + rift" : "✗ unit FAILED");
process.exit(ok?0:1);
