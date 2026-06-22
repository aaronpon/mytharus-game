// Bot load-test: boots a LOCAL server, spawns N clients doing realistic walking (pick a spot, walk
// straight to it, pause, repeat), and measures the bytes the server pushes out (the state-sync cost).
// MODE "stream" = old (send position ~10x/sec); "intent" = dead-reckoning (send velocity on change).
// Usage: node server/loadtest.mjs [N] [seconds] [stream|intent]
import { Client } from "colyseus.js";
process.env.MYTHARUS_DB = "/tmp/mytharus-load.db";
process.env.MYTHARUS_TOKEN_SECRET = "load-secret";
if (process.argv[5] !== "mobs") process.env.MYTHARUS_NO_MOBS = "1";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");

const N = +(process.argv[2] || 50), T = +(process.argv[3] || 8), MODE = process.argv[4] || "intent";
const PORT = 2700, URL = `ws://localhost:${PORT}`, SPEED = 5;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

const gs = createServer(); await gs.listen(PORT);
let bytes = 0, msgs = 0, hooked = 0;
const hook = (room) => {
  const c = room.connection; const ws = (c && (c.transport?.ws || c.ws || c.transport)) || null;
  if (ws && typeof ws.on === "function") { ws.on("message", (d) => { bytes += d.length || d.byteLength || 0; msgs++; }); hooked++; }
  else if (ws && typeof ws.addEventListener === "function") { ws.addEventListener("message", (e) => { const d = e.data; bytes += (d && (d.byteLength || d.length)) || 0; msgs++; }); hooked++; }
  else if (hooked === 0) console.log("HOOK FAIL:", c ? Object.keys(c) : "none", c?.transport ? Object.keys(c.transport) : "");
};

const bots = [], st = [];
for (let i = 0; i < N; i++) {
  try { const r = await new Client(URL).joinOrCreate("mytharus", { name: "bot" + i, token: sign("bot" + i), map: "1_1", x: 40, y: 36 }); hook(r); bots.push(r); st.push({ x: 40, y: 36, dx: 40, dy: 36, vx: 0, vy: 0, moving: false, pause: rnd() * 2, acc: 0, lvx: 0, lvy: 0, lm: false }); }
  catch (e) { if (!bots.length) console.log("join fail:", e.message.slice(0, 70)); }
  if (i % 25 === 24) await wait(40);
}
console.log(`${bots.length}/${N} bots, ${hooked} hooked, mode=${MODE}`);
await wait(500);

bytes = 0; msgs = 0; const start = Date.now(), dt = 0.05;
const tick = setInterval(() => {
  for (let i = 0; i < bots.length; i++) {
    const b = st[i];
    if (b.pause > 0) { b.pause -= dt; b.moving = false; b.vx = b.vy = 0; }
    else { const ax = b.dx - b.x, ay = b.dy - b.y, d = Math.hypot(ax, ay);
      if (d < 0.25) { b.moving = false; b.vx = b.vy = 0; b.pause = 0.5 + rnd() * 1.5; b.dx = 32 + rnd() * 16; b.dy = 28 + rnd() * 16; }
      else { b.moving = true; b.vx = ax / d * SPEED; b.vy = ay / d * SPEED; b.x += b.vx * dt; b.y += b.vy * dt; } }
    b.acc += dt;
    if (MODE === "stream") { if (b.acc >= 0.1) { b.acc = 0; bots[i].send("move", { x: b.x, y: b.y, moving: b.moving, facing: 0 }); } }
    else { const ch = Math.abs(b.vx - b.lvx) > 0.15 || Math.abs(b.vy - b.lvy) > 0.15 || b.moving !== b.lm;
      if (ch || (b.moving && b.acc >= 0.7)) { b.acc = 0; b.lvx = b.vx; b.lvy = b.vy; b.lm = b.moving; bots[i].send("move", { x: b.x, y: b.y, vx: b.vx, vy: b.vy, moving: b.moving, facing: 0 }); } }
  }
}, 50);
await wait(T * 1000);
clearInterval(tick);
const secs = (Date.now() - start) / 1000, n = bots.length || 1;
console.log(`--- ${n} bots, ${secs.toFixed(1)}s, mode=${MODE} (realistic walk) ---`);
console.log(`server outbound: ${(bytes / secs / 1024).toFixed(0)} KB/s  (${(msgs / secs).toFixed(0)} msgs/s)`);
console.log(`per client recv: ${(bytes / n / secs / 1024).toFixed(2)} KB/s`);
for (const b of bots) await b.leave().catch(() => {});
await gs.gracefullyShutdown(false);
process.exit(0);
