// Multiplayer client — connects to the Mytharus Colyseus room.
// Loads colyseus.js from a CDN so there's no build step. Fails soft: if the
// server is unreachable the game just stays single-player.

const ENDPOINT = "wss://jailmine.co.uk/mytharus-ws";
const CDN = "https://esm.sh/colyseus.js@0.15.26";

let ClientCtor = null;

function parseLook(s) { if (!s) return null; try { return JSON.parse(s); } catch { return null; } }

export class Net {
  constructor() {
    this.room = null;
    this.connected = false;
    this.self = null;        // our sessionId
    this.onChat = null;      // (name, text) => void
    this.onSystem = null;    // (text) => void
  }

  // others: array of {id,x,y,facing,moving,name,equip,inside,health}, excluding self
  others() {
    if (!this.room || !this.room.state) return [];
    const out = [];
    this.room.state.players.forEach((p, id) => {
      if (id === this.self) return;
      out.push({ id, x: p.x, y: p.y, facing: p.facing, moving: p.moving, name: p.name, equip: p.equip, inside: p.inside, health: p.health, weaponTier: p.weaponTier, armorTier: p.armorTier, appearance: parseLook(p.look) });
    });
    return out;
  }
  // the local player's server-authoritative health (null if offline)
  selfHealth() {
    if (!this.connected || !this.room || !this.room.state) return null;
    const me = this.room.state.players.get(this.self);
    return me ? me.health : null;
  }
  // shared server-authoritative mobs (empty offline). Keyed-map -> plain array.
  serverMobs() {
    if (!this.connected || !this.room || !this.room.state || !this.room.state.mobs) return [];
    const out = [];
    this.room.state.mobs.forEach((m, id) => out.push({ id, type: m.type, x: m.x, y: m.y, facing: m.facing, hp: m.hp, maxHp: m.maxHp, moving: m.moving }));
    return out;
  }
  // the local player's server-authoritative marketplace coin balance (null if offline)
  selfCoins() {
    if (!this.connected || !this.room || !this.room.state) return null;
    const me = this.room.state.players.get(this.self);
    return me ? me.coins : null;
  }

  async connect(name, spawn, token) {
    try {
      // prefer the self-hosted library; fall back to the CDN only if it's missing
      if (!ClientCtor) {
        if (globalThis.Colyseus && globalThis.Colyseus.Client) ClientCtor = globalThis.Colyseus.Client;
        else { const mod = await import(/* @vite-ignore */ CDN); ClientCtor = mod.Client; }
      }
      const client = new ClientCtor(ENDPOINT);
      this.room = await client.joinOrCreate("mytharus", { name, token: token || "", x: spawn.x, y: spawn.y });
      this.self = this.room.sessionId;
      this.connected = true;
      this.room.send("identify", { name });
      this.room.onMessage("chat", (m) => { if (this.onChat) this.onChat(m.name, m.text); });
      this.room.onMessage("died", (m) => { if (this.onDied) this.onDied(m.by); });
      this.room.onMessage("pvphit", (m) => { if (this.onPvpHit) this.onPvpHit(m.by); });
      this.room.onMessage("econ", (s) => { if (this.onEcon) this.onEcon(s); }); // authoritative inventory snapshot
      this.room.onMessage("market", (m) => { if (this.onMarket) this.onMarket(m.listings || []); });
      this.room.onMessage("market_note", (m) => { if (this.onMarketNote) this.onMarketNote(m); });
      this.room.onMessage("market_error", (m) => { if (this.onMarketError) this.onMarketError(m); });
      this.room.onMessage("mobkill", (m) => { if (this.onMobKill) this.onMobKill(m); });
      this.room.onLeave(() => { this.connected = false; if (this.onSystem) this.onSystem("Disconnected from server"); });
      if (this.onSystem) this.onSystem(`Connected — playing online as ${name}`);
      return true;
    } catch (e) {
      this.connected = false;
      console.warn("[net] connect failed, staying single-player:", e && e.message);
      if (this.onSystem) this.onSystem("Offline (single-player)");
      return false;
    }
  }

  sendMove(s) {
    if (this.connected && this.room) this.room.send("move", s);
  }
  sendChat(text) {
    if (this.connected && this.room) this.room.send("chat", { text });
  }
  sendAppearance(look) {
    if (this.connected && this.room) this.room.send("appearance", { look });
  }
  sendMarketList(item, qty, price) {
    if (this.connected && this.room) this.room.send("market_list", { item, qty, price });
  }
  sendMarketBuy(id, qty) {
    if (this.connected && this.room) this.room.send("market_buy", { id, qty });
  }
  sendMarketCancel(id) {
    if (this.connected && this.room) this.room.send("market_cancel", { id });
  }
  sendMarketQuery() {
    if (this.connected && this.room) this.room.send("market_query");
  }
  sendAttackMob(id) {
    if (this.connected && this.room) this.room.send("attackmob", { id });
  }
  // generic economy intent: the server validates + mutates the authoritative account
  // and replies with an `econ` snapshot. type e.g. "econ_gather", payload {kind}.
  sendEcon(type, payload) {
    if (this.connected && this.room) this.room.send(type, payload || {});
  }
  econQuery() { if (this.connected && this.room) this.room.send("econ_query"); }
  sendMobhit(dmg) {
    if (this.connected && this.room) this.room.send("mobhit", { dmg });
  }
  sendAttack(targetId) {
    if (this.connected && this.room) this.room.send("attackPlayer", { target: targetId });
  }
}
