// Mytharus multiplayer server — Colyseus authoritative room.
// Players send their position; the server holds the shared state and broadcasts
// deltas to everyone. World-state sync (tiles/crops) will layer on top of this.
import { Server, Room } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { Schema, MapSchema, defineTypes } from "@colyseus/schema";
import { createAuthServer } from "./auth.js";

// ---- schema (non-decorator API, since this is plain JS) ----
class Player extends Schema {}
defineTypes(Player, {
  x: "number",
  y: "number",
  facing: "uint8",
  moving: "boolean",
  name: "string",
  equip: "string",   // tool/item shown in hand
  inside: "boolean", // indoors vs outdoors (so we only draw co-located players)
});

class State extends Schema {
  constructor() {
    super();
    this.players = new MapSchema();
  }
}
defineTypes(State, { players: { map: Player } });

// ---- room ----
class MytharusRoom extends Room {
  onCreate() {
    // one shared global world: a high cap so joinOrCreate funnels everyone into the
    // same room rather than sharding into separate instances
    this.maxClients = 200;
    this.setState(new State());
    this.setPatchRate(50); // 20 Hz state patches

    const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v)) ? Math.max(lo, Math.min(hi, v)) : null;
    this.onMessage("move", (client, m) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || !m) return;
      const x = num(m.x, -64, 320), y = num(m.y, -64, 320);
      if (x !== null) p.x = x;
      if (y !== null) p.y = y;
      if (typeof m.facing === "number" && Number.isFinite(m.facing)) p.facing = m.facing & 3;
      if (typeof m.moving === "boolean") p.moving = m.moving;
      if (typeof m.inside === "boolean") p.inside = m.inside;
      if (typeof m.equip === "string") p.equip = m.equip.slice(0, 12);
    });

    this.onMessage("identify", (client, m) => {
      const p = this.state.players.get(client.sessionId);
      if (p && m && typeof m.name === "string") p.name = m.name.slice(0, 16) || "farmer";
    });

    // broadcast chat, throttled per client to curb spam
    this.chatTimes = new Map();
    this.onMessage("chat", (client, m) => {
      const now = Date.now();
      const times = (this.chatTimes.get(client.sessionId) || []).filter((t) => now - t < 3000);
      if (times.length >= 4) return; // max 4 messages / 3s
      times.push(now); this.chatTimes.set(client.sessionId, times);
      const p = this.state.players.get(client.sessionId);
      const name = p ? p.name : "farmer";
      const text = (m && typeof m.text === "string") ? m.text.trim().slice(0, 140) : "";
      if (text) this.broadcast("chat", { name, text });
    });
  }

  onJoin(client, options = {}) {
    const p = new Player();
    p.x = typeof options.x === "number" ? options.x : 40;
    p.y = typeof options.y === "number" ? options.y : 36;
    p.facing = 0;
    p.moving = false;
    p.inside = false;
    p.name = (options.name || "farmer").slice(0, 16);
    p.equip = "hoe";
    this.state.players.set(client.sessionId, p);
    console.log(`+ ${client.sessionId} joined (${this.state.players.size} online)`);
  }

  onLeave(client) {
    this.state.players.delete(client.sessionId);
    if (this.chatTimes) this.chatTimes.delete(client.sessionId);
    console.log(`- ${client.sessionId} left (${this.state.players.size} online)`);
  }
}

// ---- boot ----
export { MytharusRoom, State, Player };
export function createServer() {
  const gameServer = new Server({ transport: new WebSocketTransport({}) });
  gameServer.define("mytharus", MytharusRoom);
  return gameServer;
}

// auto-start only when run directly (so tests can import without listening)
const runDirectly = process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("/index.js");
if (runDirectly) {
  // bind to localhost only — reachable solely via the Apache reverse proxy, never directly
  const HOST = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT) || 2567;
  createServer().listen(port, HOST);
  console.log(`Mytharus multiplayer server listening on ${HOST}:${port}`);
  const authPort = Number(process.env.AUTH_PORT) || 2568;
  createAuthServer().listen(authPort, HOST, () => console.log(`Mytharus auth (AuthMe) listening on ${HOST}:${authPort}`));
}
