// Multiplayer client — connects to the Mytharus Colyseus room.
// Loads colyseus.js from a CDN so there's no build step. Fails soft: if the
// server is unreachable the game just stays single-player.

const ENDPOINT = "wss://jailmine.co.uk/mytharus-ws";
const CDN = "https://esm.sh/colyseus.js@0.15.26";

let ClientCtor = null;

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
      out.push({ id, x: p.x, y: p.y, facing: p.facing, moving: p.moving, name: p.name, equip: p.equip, inside: p.inside, health: p.health, weaponTier: p.weaponTier, armorTier: p.armorTier });
    });
    return out;
  }
  // the local player's server-authoritative health (null if offline)
  selfHealth() {
    if (!this.connected || !this.room || !this.room.state) return null;
    const me = this.room.state.players.get(this.self);
    return me ? me.health : null;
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
  sendMobhit(dmg) {
    if (this.connected && this.room) this.room.send("mobhit", { dmg });
  }
  sendAttack(targetId) {
    if (this.connected && this.room) this.room.send("attackPlayer", { target: targetId });
  }
}
