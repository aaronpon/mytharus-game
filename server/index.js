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
import { sanitizeLook, DEFAULT_LOOK } from "../js/looks.js";
import { createMarket, serialize as serializeMarket, viewListings, listItem, cancelListing, buyListing } from "./market.js";
import { MOB_TYPES, MOB_SPAWN } from "../js/mobtypes.js";

const WEAPON_DMG = [16, 28, 44];      // by weaponTier 1..3 (mirrors client WEAPONS)
const ARMOR_REDUCE = [0.2, 0.4, 0.6]; // by armorTier 1..3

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
  look: "string",      // JSON of the sanitized character appearance (cosmetic sync)
});

// authoritative shared mob (position/HP owned by the server, synced to all clients)
class Mob extends Schema {}
defineTypes(Mob, {
  type: "string",
  x: "number",
  y: "number",
  facing: "uint8",
  hp: "number",
  maxHp: "number",
  moving: "boolean",
});

class State extends Schema {
  constructor() {
    super();
    this.players = new MapSchema();
    this.mobs = new MapSchema();
  }
}
defineTypes(State, { players: { map: Player }, mobs: { map: Mob } });

// ---- room ----
class MytharusRoom extends Room {
  onCreate() {
    // one shared global world: a high cap so joinOrCreate funnels everyone into the
    // same room rather than sharding into separate instances
    this.maxClients = 200;
    this.setState(new State());
    this.setPatchRate(50); // 20 Hz state patches
    this.world = new World(80, 80, WORLD_SEED); // authoritative world for mob collision
    this.mobAI = new Map(); // mob id -> server-only AI state {wt,wd,at}
    this.mobSeq = 1;
    this.invs = new Map(); // sessionId -> authoritative server inventory
    this.acctKeys = new Map(); // sessionId -> authed account key (lowercased), authed only
    this.market = createMarket(store.loadMarket()); // global player marketplace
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
    // PvE: attack a shared mob. Server validates range + decides damage from the
    // player's equipped weapon; on kill it removes the mob, schedules a respawn, and
    // tells the killer what dropped (loot still applied client-side until inventory
    // is server-owned — see the migration plan).
    this.onMessage("attackmob", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const key = m && String(m.id);
      const mob = key && this.state.mobs.get(key);
      if (!p || !mob || p.inside) return;
      if (Math.hypot(p.x - mob.x, p.y - mob.y) > 2.0) return; // must be adjacent
      const dealt = Math.max(8, p.weaponTier > 0 ? WEAPON_DMG[p.weaponTier - 1] : 8) + 2;
      mob.hp = Math.max(0, mob.hp - dealt);
      // knockback away from the attacker (respecting collisions)
      const kx = mob.x - p.x, ky = mob.y - p.y, kl = Math.hypot(kx, ky) || 1;
      const nx = mob.x + (kx / kl) * 0.5, ny = mob.y + (ky / kl) * 0.5;
      if (!this.world.isSolid(Math.round(nx), Math.round(mob.y))) mob.x = nx;
      if (!this.world.isSolid(Math.round(mob.x), Math.round(ny))) mob.y = ny;
      if (mob.hp <= 0) {
        const def = MOB_TYPES[mob.type] || MOB_TYPES.wolf;
        const type = mob.type;
        this.state.mobs.delete(key);
        this.mobAI.delete(key);
        client.send("mobkill", { type, meat: def.meat });
        this.clock.setTimeout(() => this.spawnServerMob(type), 8000); // keep the population stable
      }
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

    // ---- player marketplace (server-authoritative coins, listings & trades) ----
    this.persistMarket = () => store.saveMarket(serializeMarket(this.market));
    this.broadcastMarket = () => this.broadcast("market", { listings: viewListings(this.market) });
    // find the live session id for an account key (to update an online seller's coins)
    this.sessionForAcct = (key) => {
      for (const [sid, k] of this.acctKeys) if (k === key) return sid;
      return null;
    };
    // credit coins to a seller whether they're online (live schema) or offline (db),
    // persisting immediately either way so a crash can't lose the sale proceeds
    this.creditSeller = (key, amount) => {
      const sid = this.sessionForAcct(key);
      if (sid) {
        const sp = this.state.players.get(sid);
        if (sp) { sp.coins += amount; const sinv = this.invs.get(sid); if (sinv) store.saveAccount(key, sp.coins, sinv); return; }
      }
      const a = store.getAccount(key); store.saveAccount(key, (a.coins | 0) + amount, a.inv);
    };

    this.onMessage("market_list", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const key = this.acctKeys.get(client.sessionId);
      if (!p || !key || !m) return client.send("market_error", { error: "auth" });
      const r = listItem(this.market, key, p.name, m.item, m.qty, m.price);
      if (r.error) return client.send("market_error", { error: r.error, item: String(m.item || ""), qty: Number(m.qty) || 0 });
      this.persistMarket();
      this.broadcastMarket();
      client.send("market_ok", { kind: "listed", item: r.listing.item, qty: r.listing.qty, price: r.listing.price });
    });

    // a client asks for the current listings (sent on opening the market — avoids any
    // join-time race where the initial push arrives before handlers are registered)
    this.onMessage("market_query", (client) => {
      if (this._flood(client)) return;
      client.send("market", { listings: viewListings(this.market) });
    });

    this.onMessage("market_cancel", (client, m) => {
      if (this._flood(client)) return;
      const key = this.acctKeys.get(client.sessionId);
      if (!key || !m) return client.send("market_error", { error: "auth" });
      const r = cancelListing(this.market, key, m.id);
      if (r.error) return client.send("market_error", { error: r.error });
      this.persistMarket();
      this.broadcastMarket();
      client.send("market_returned", { item: r.item, qty: r.qty }); // client re-adds to backpack
    });

    this.onMessage("market_buy", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      const key = this.acctKeys.get(client.sessionId);
      if (!p || !key || !m) return client.send("market_error", { error: "auth" });
      const r = buyListing(this.market, key, p.coins, m.id, m.qty);
      if (r.error) return client.send("market_error", { error: r.error });
      p.coins -= r.cost;                               // debit buyer (authoritative)
      this.creditSeller(r.seller, r.cost);             // credit seller (online or offline)
      const inv = this.invs.get(client.sessionId);
      if (inv) store.saveAccount(p.name, p.coins, inv); // persist buyer balance now
      this.persistMarket();
      this.broadcastMarket();
      client.send("market_bought", { item: r.item, qty: r.qty, cost: r.cost }); // client adds items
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

    // cosmetic appearance: server sanitizes to the allowed palette, then broadcasts
    // it via shared state and persists it on the account so it survives reconnects.
    this.onMessage("appearance", (client, m) => {
      if (this._flood(client)) return;
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      const look = sanitizeLook(m && m.look);
      p.look = JSON.stringify(look);
      const inv = this.invs.get(client.sessionId);
      if (inv) { inv.look = look; store.saveAccount(p.name, p.coins, inv); } // authed only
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

    // ---- spawn the shared mob population + run the authoritative AI loop ----
    // (MYTHARUS_NO_MOBS lets the deterministic player/economy tests opt out)
    if (!process.env.MYTHARUS_NO_MOBS) {
      for (const type in MOB_SPAWN) for (let i = 0; i < MOB_SPAWN[type]; i++) this.spawnServerMob(type);
      this.setSimulationInterval((deltaMs) => this.updateMobs(deltaMs / 1000), 66); // ~15 Hz
    }
  }

  // place one mob on a free, non-solid tile away from spawn
  spawnServerMob(type) {
    const def = MOB_TYPES[type];
    if (!def) return;
    for (let tries = 0; tries < 200; tries++) {
      const x = 8 + Math.floor(Math.random() * (this.world.w - 16));
      const y = 8 + Math.floor(Math.random() * (this.world.h - 16));
      if (this.world.isSolid(x, y)) continue;
      if (Math.hypot(x - SPAWN.x, y - SPAWN.y) < 12) continue;
      const mob = new Mob();
      mob.type = type; mob.x = x; mob.y = y; mob.facing = 0; mob.hp = def.hp; mob.maxHp = def.hp; mob.moving = false;
      const id = String(this.mobSeq++);
      this.state.mobs.set(id, mob);
      this.mobAI.set(id, { wt: Math.random() * 3, wd: Math.random() * Math.PI * 2, at: 0 });
      return;
    }
  }

  clientForPlayer(p) {
    for (const c of this.clients) if (this.state.players.get(c.sessionId) === p) return c;
    return null;
  }

  // authoritative mob AI — chase/flee/wander toward the nearest outdoor player, move
  // with collision, and bite players in range (server applies the damage).
  updateMobs(dt) {
    if (dt <= 0 || dt > 0.5) return; // ignore pauses/huge steps
    const players = [];
    this.state.players.forEach((p) => { if (!p.inside) players.push(p); });
    this.state.mobs.forEach((m, key) => {
      const def = MOB_TYPES[m.type] || MOB_TYPES.wolf;
      const ai = this.mobAI.get(key); if (!ai) return;
      if (ai.at > 0) ai.at -= dt;
      let near = null, nd = 1e9;
      for (const p of players) { const d = Math.hypot(p.x - m.x, p.y - m.y); if (d < nd) { nd = d; near = p; } }
      let mvx = 0, mvy = 0, chasing = false;
      const wander = () => { ai.wt -= dt; if (ai.wt <= 0) { ai.wt = 1 + Math.random() * 2.5; ai.wd = Math.random() * Math.PI * 2; } mvx = Math.cos(ai.wd) * 0.5; mvy = Math.sin(ai.wd) * 0.5; };
      if (def.passive) {
        if (near && nd < (def.fleeRange || 5)) { chasing = true; if (nd > 0.1) { mvx = -(near.x - m.x) / nd; mvy = -(near.y - m.y) / nd; } }
        else wander();
      } else if (near && nd < def.aggro) {
        chasing = true;
        if (nd > 1.0) { mvx = (near.x - m.x) / nd; mvy = (near.y - m.y) / nd; }
        if (nd < 1.4 && ai.at <= 0) {
          ai.at = def.attackCd;
          const red = near.armorTier > 0 ? ARMOR_REDUCE[near.armorTier - 1] : 0;
          near.health = Math.max(0, near.health - def.dmg * (1 - red));
          if (near.health <= 0) this.respawn(near, this.clientForPlayer(near), def.label);
        }
      } else wander();
      const sp = def.speed * (chasing ? 1 : 0.5) * dt;
      const nx = m.x + mvx * sp, ny = m.y + mvy * sp;
      if (!this.world.isSolid(Math.round(nx), Math.round(m.y))) m.x = nx;
      if (!this.world.isSolid(Math.round(m.x), Math.round(ny))) m.y = ny;
      const moving = Math.abs(mvx) + Math.abs(mvy) > 0.01;
      m.moving = moving;
      if (moving) { // facing indexes voxel.js rotate(): 0=+y 1=+x 2=-y 3=-x
        if (Math.abs(mvx) >= Math.abs(mvy)) m.facing = mvx > 0 ? 1 : 3;
        else m.facing = mvy > 0 ? 0 : 2;
      }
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
    p.look = JSON.stringify(DEFAULT_LOOK);
    // identity comes from a SIGNED token (issued by login/register), never the raw
    // name the client claims — so accounts/economy can't be impersonated.
    const authed = verify(options.token || ""); // lowercased account key, or null
    if (authed) {
      // display the client's name only if it matches the token account (case aside)
      const display = (typeof options.name === "string" && options.name.toLowerCase() === authed) ? options.name : authed;
      p.name = display.slice(0, 16);
      const acct = loadAccount(authed); // account is keyed by the TOKEN, not the display name
      p.coins = acct.coins;
      if (acct.inv && acct.inv.look) p.look = JSON.stringify(sanitizeLook(acct.inv.look)); // restore saved look
      this.invs.set(client.sessionId, acct.inv); // only authed players get a server inventory + persistence
      this.acctKeys.set(client.sessionId, authed); // marketplace identity (token account, not display name)
      console.log(`+ ${p.name} joined (authed, ${this.state.players.size + 1} online, ${p.coins} coins)`);
    } else {
      p.name = ("~" + String(options.name || "guest")).replace(/[^a-zA-Z0-9_~]/g, "").slice(0, 16) || "~guest";
      p.coins = 0; // guests have no economy (can't buy/sell/persist)
      console.log(`+ ${p.name} joined (guest, ${this.state.players.size + 1} online)`);
    }
    this.state.players.set(client.sessionId, p);
    client.send("market", { listings: viewListings(this.market) }); // current marketplace
  }

  onLeave(client) {
    // persist this account's balance + inventory
    const p = this.state.players.get(client.sessionId);
    const inv = this.invs.get(client.sessionId);
    if (p && inv) store.saveAccount(p.name, p.coins, inv);
    this.invs.delete(client.sessionId);
    this.acctKeys.delete(client.sessionId);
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
