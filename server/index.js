// Mytharus multiplayer server — Colyseus authoritative room.
// Players send their position; the server holds the shared state and broadcasts
// deltas to everyone. World-state sync (tiles/crops) will layer on top of this.
import { Server, Room } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { Schema, MapSchema, defineTypes } from "@colyseus/schema";
import { createAuthServer } from "./auth.js";
import { CROPS, inPvpZone, World } from "../js/world.js";
import * as store from "./store.js";
import { verify } from "./token.js";

const WORLD_SEED = 1337;
const SPAWN = new World(80, 80, WORLD_SEED).spawn; // same gen as the client -> matching porch spawn
const PVP_DMG = 16;        // damage per landed PvP hit
const PVP_COOLDOWN = 0.45; // seconds between hits

const STARTING_COINS = 500;
const STARTER_SEEDS = { turnip: 8, potato: 5, carrot: 5, strawberry: 3 };
// load (or first-time provision) an account's authoritative coins + inventory
function loadAccount(name) {
  const a = store.getAccount(name);
  if (!a.inv || !a.inv.__init) {
    a.coins = STARTING_COINS;
    a.inv = { __init: true, seeds: { ...STARTER_SEEDS } };
    store.saveAccount(a.name, a.coins, a.inv);
  }
  return a;
}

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
  coins: "number",   // server-authoritative Mytharus Coins balance
  health: "number",  // server-authoritative health (for PvP)
  weaponTier: "uint8", // equipped gear (cosmetic sync so others see it)
  armorTier: "uint8",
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
    this.invs = new Map(); // sessionId -> authoritative server inventory
    this.msgWin = new Map(); // per-client message-rate window (anti-flood)
    this._flood = (client) => {
      const now = Date.now();
      const r = this.msgWin.get(client.sessionId);
      if (!r || now - r.t > 1000) { this.msgWin.set(client.sessionId, { t: now, n: 1 }); return false; }
      return ++r.n > 60; // >60 msgs/sec from one client -> drop the excess
    };

    // ---- server-authoritative health / PvP ----
    this.respawn = (p, client, by) => {
      p.health = 100; p.x = SPAWN.x; p.y = SPAWN.y; p.inside = false;
      if (client) client.send("died", { by: by || "" });
    };
    // PvE: client reports mob damage (low-stakes — only hurts the sender)
    this.onMessage("mobhit", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      if (!p || !m) return;
      const dmg = Math.max(0, Math.min(40, Number(m.dmg) || 0));
      p.health = Math.max(0, p.health - dmg);
      if (p.health <= 0) this.respawn(p, client, "");
    });
    // PvP: server validates the hit (both in a zone, in range, off cooldown)
    this.onMessage("attackPlayer", (client, m) => {
      if (this._flood(client)) return;
      const a = this.state.players.get(client.sessionId);
      const t = m && this.state.players.get(String(m.target || ""));
      if (!a || !t || t === a) return;
      const now = Date.now();
      if (a._pvpAt && now - a._pvpAt < PVP_COOLDOWN * 1000) return;
      if (!inPvpZone(Math.round(a.x), Math.round(a.y)) || !inPvpZone(Math.round(t.x), Math.round(t.y))) return;
      if (Math.hypot(a.x - t.x, a.y - t.y) > 2.0) return;
      a._pvpAt = now;
      t.health = Math.max(0, t.health - PVP_DMG);
      const tClient = this.clients.find((c) => c.sessionId === m.target);
      if (t.health <= 0) this.respawn(t, tClient, a.name);
      else if (tClient) tClient.send("pvphit", { by: a.name });
    });

    // server-authoritative purchase: the browser asks, the server decides + persists
    this.onMessage("buyseed", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const inv = this.invs.get(client.sessionId);
      if (!p || !inv || !m) return;
      const crop = String(m.crop || "");
      const def = CROPS[crop];
      if (!def) return;
      if (p.coins < def.seed) return;                 // can't afford -> server refuses
      p.coins -= def.seed;
      inv.seeds = inv.seeds || {};
      inv.seeds[crop] = (inv.seeds[crop] || 0) + 1;
      store.saveAccount(p.name, p.coins, inv);
    });

    const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v)) ? Math.max(lo, Math.min(hi, v)) : null;
    this.onMessage("move", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      if (!p || !m) return;
      const x = num(m.x, -64, 320), y = num(m.y, -64, 320);
      if (x !== null) p.x = x;
      if (y !== null) p.y = y;
      if (typeof m.facing === "number" && Number.isFinite(m.facing)) p.facing = m.facing & 3;
      if (typeof m.moving === "boolean") p.moving = m.moving;
      if (typeof m.inside === "boolean") p.inside = m.inside;
      if (typeof m.equip === "string") p.equip = m.equip.slice(0, 12);
      const wt = num(m.weaponTier, 0, 3), at = num(m.armorTier, 0, 3);
      if (wt !== null) p.weaponTier = wt;
      if (at !== null) p.armorTier = at;
    });

    // name is set authoritatively from the signed token at join — ignore client-set names
    this.onMessage("identify", () => {});

    // broadcast chat, throttled per client to curb spam
    this.chatTimes = new Map();
    this.onMessage("chat", (client, m) => {
      if (this._flood(client)) return;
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
    p.equip = "hoe";
    p.health = 100;
    // identity comes from a SIGNED token (issued by login/register), never the raw
    // name the client claims — so accounts/economy can't be impersonated.
    const authed = verify(options.token || ""); // lowercased account key, or null
    if (authed) {
      // display the client's name only if it matches the token account (case aside)
      const display = (typeof options.name === "string" && options.name.toLowerCase() === authed) ? options.name : authed;
      p.name = display.slice(0, 16);
      const acct = loadAccount(authed); // account is keyed by the TOKEN, not the display name
      p.coins = acct.coins;
      this.invs.set(client.sessionId, acct.inv); // only authed players get a server inventory + persistence
      console.log(`+ ${p.name} joined (authed, ${this.state.players.size + 1} online, ${p.coins} coins)`);
    } else {
      p.name = ("~" + String(options.name || "guest")).replace(/[^a-zA-Z0-9_~]/g, "").slice(0, 16) || "~guest";
      p.coins = 0; // guests have no economy (can't buy/sell/persist)
      console.log(`+ ${p.name} joined (guest, ${this.state.players.size + 1} online)`);
    }
    this.state.players.set(client.sessionId, p);
  }

  onLeave(client) {
    // persist this account's balance + inventory
    const p = this.state.players.get(client.sessionId);
    const inv = this.invs.get(client.sessionId);
    if (p && inv) store.saveAccount(p.name, p.coins, inv);
    this.invs.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (this.chatTimes) this.chatTimes.delete(client.sessionId);
    if (this.msgWin) this.msgWin.delete(client.sessionId);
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
