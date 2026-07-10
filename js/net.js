// Multiplayer client — connects to the Mytharus Colyseus room.
// Loads colyseus.js from a CDN so there's no build step. The game is ONLINE-ONLY:
// if the server is unreachable, connect() reports failure and the caller keeps the
// game paused behind the connection overlay (there is no offline mode).

const PROD_ENDPOINT = "wss://mytharus.com/mytharus-ws";
const CDN = "https://esm.sh/colyseus.js@0.15.26";

// Resolve the multiplayer backend URL (no build step — the frontend can be hosted anywhere, e.g.
// Vercel, while the Colyseus server stays on a persistent Node host). It comes ONLY from js/config.js
// (window.MYTHARUS_WS), which is served from our own origin, else the committed default.
//
// SECURITY: we deliberately do NOT honour a `?ws=` query param or a localStorage override. Those are
// attacker-injectable (a crafted link) and the client sends the wallet auth token to this endpoint on
// join — so an override could exfiltrate the token to a hostile server if the CSP connect-src were
// ever relaxed. To point at a different backend, set it in js/config.js (see DEPLOY.md).
function resolveEndpoint(worldId) {
  try {
    if (typeof window !== "undefined") {
      // a selected world resolves ONLY through the committed allowlist (never a caller-supplied URL)
      const w = worldId && Array.isArray(window.MYTHARUS_WORLDS) ? window.MYTHARUS_WORLDS.find((x) => x && x.id === String(worldId)) : null;
      if (w && w.ws) return String(w.ws);
      if (window.MYTHARUS_WS) return String(window.MYTHARUS_WS);
    }
  } catch { /* ignore */ }
  return PROD_ENDPOINT;
}

let ClientCtor = null;

function parseLook(s) { if (!s) return null; try { return JSON.parse(s); } catch { return null; } }

export class Net {
  constructor() {
    this.room = null;
    this.connected = false;
    this.self = null;        // our sessionId
    this.onChat = null;      // (name, text) => void
    this.onSystem = null;    // (text) => void
    this.onWorldEdit = null; // ({isAdmin, overrides}) => void  (sent on join to a surface map)
    this.onTileEdit = null;  // (override) => void  (live admin paint broadcast)
    this.onBuildingEdit = null; // (building | {remove,x,y}) => void  (live admin building place/remove)
    this.onNpcEdit = null;   // ({remove,x,y}) => void  (live admin NPC delete)
  }

  // others: array of {id,x,y,facing,moving,name,equip,inside,health}, excluding self
  others() {
    if (!this.room || !this.room.state) return [];
    const out = [];
    this.room.state.players.forEach((p, id) => {
      if (id === this.self) return;
      out.push({ id, x: p.x, y: p.y, vx: p.vx || 0, vy: p.vy || 0, facing: p.facing, moving: p.moving, name: p.name, equip: p.equip, inside: p.inside, health: p.health, combatLevel: p.combatLevel || 1, weaponTier: p.weaponTier, helmetTier: p.helmetTier, bodyTier: p.bodyTier, legsTier: p.legsTier, appearance: parseLook(p.look) });
    });
    return out;
  }
  // the local player's server-authoritative health (null while disconnected)
  selfHealth() {
    if (!this.connected || !this.room || !this.room.state) return null;
    const me = this.room.state.players.get(this.self);
    return me ? me.health : null;
  }
  // scaling Hitpoints (2026-07-10): the server-computed max pool (20 at combat L1, +2/level)
  selfMaxHealth() {
    if (!this.connected || !this.room || !this.room.state) return null;
    const me = this.room.state.players.get(this.self);
    return me && me.maxHealth > 0 ? me.maxHealth : null;
  }
  // shared server-authoritative mobs (empty while disconnected). Keyed-map -> plain array.
  serverMobs() {
    if (!this.connected || !this.room || !this.room.state || !this.room.state.mobs) return [];
    const out = [];
    this.room.state.mobs.forEach((m, id) => out.push({ id, type: m.type, ax: m.ax, ay: m.ay, vx: m.vx || 0, vy: m.vy || 0, facing: m.facing, hp: m.hp, maxHp: m.maxHp, moving: m.moving, elite: !!m.elite })); // dead-reckoning intent (+ elite variant flag; optional until the server schema ships it)

    return out;
  }
  serverTombs() {
    if (!this.connected || !this.room || !this.room.state || !this.room.state.tombstones) return [];
    const out = [];
    this.room.state.tombstones.forEach((t, id) => out.push({ id, x: t.x, y: t.y, owner: t.owner, count: t.count }));
    return out;
  }
  sendLootTomb(id) { if (this.connected && this.room) this.room.send("loottomb", { id }); }
  sendAttackPlayer(target) { if (this.connected && this.room) this.room.send("attackPlayer", { target }); } // PvP: server validates zone/range/cooldown
  sendLeaderboard() { if (this.connected && this.room) this.room.send("leaderboard", {}); }
  sendSpin() { if (this.connected && this.room) this.room.send("spin", {}); }
  sendOnline() { if (this.connected && this.room) this.room.send("online", {}); }
  sendGatherSwing(tool) { if (this.connected && this.room) this.room.send("gatherswing", { tool }); }
  sendSetUsername(name) { if (this.connected && this.room) this.room.send("set_username", { name }); }
  sendQuests(q) { if (this.connected && this.room) this.room.send("set_quests", q); } // persist quest progress server-side
  sendDismount() { if (this.connected && this.room) this.room.send("dismount", {}); } // release mount (server-authoritative)
  sendFriend(op, name) { if (this.connected && this.room) this.room.send("friend", { op, name }); }
  sendDm(to, text) { if (this.connected && this.room) this.room.send("dm", { to, text }); }
  sendSetTile(o) { if (this.connected && this.room) this.room.send("admin_settile", o); } // admin map edit (server-gated)
  sendSetBuilding(o) { if (this.connected && this.room) this.room.send("admin_setbuilding", o); } // admin building place/remove (server-gated)
  sendSetMapConn(connections) { if (this.connected && this.room) this.room.send("admin_setmapconn", { connections }); } // admin: save the map-connection graph
  sendSetNpc(o) { if (this.connected && this.room) this.room.send("admin_setnpc", o); } // admin NPC delete (server-gated)
  sendSetInterior(o) { if (this.connected && this.room) this.room.send("admin_setinterior", o); } // admin furniture edit on a building kind's interior template (server-gated)
  // ---- Prayer (client sends toggle/altar intents; the SERVER owns points + drain) ----
  sendPrayToggle(id) { if (this.connected && this.room) this.room.send("pray_toggle", { id }); }
  sendPrayAltar() { if (this.connected && this.room) this.room.send("pray_altar", {}); }
  // the local player's synced prayer state, mirroring selfHealth() — null while disconnected
  // OR until the server schema ships the prayerPoints/prayerMax/prayers fields (defensive).
  selfPrayer() {
    if (!this.connected || !this.room || !this.room.state) return null;
    const me = this.room.state.players.get(this.self);
    if (!me || typeof me.prayerPoints !== "number") return null;
    return { points: me.prayerPoints, max: Math.max(1, me.prayerMax || 1), mask: me.prayers | 0 };
  }
  // the local player's server-authoritative marketplace coin balance (null while disconnected)
  selfCoins() {
    if (!this.connected || !this.room || !this.room.state) return null;
    const me = this.room.state.players.get(this.self);
    return me ? me.coins : null;
  }

  // EXPERIMENT single-surface-room: every overworld cell ("1_1", "1_0"…) joins the ONE "surface"
  // room, so walking between arms never reconnects (no load screen). Instanced maps unchanged.
  _normMap(m) { return /^\d_\d$/.test(String(m || "")) ? "surface" : m; }

  async connect(name, spawn, token, map) {
    try {
      // prefer the self-hosted library; fall back to the CDN only if it's missing
      if (!ClientCtor) {
        if (globalThis.Colyseus && globalThis.Colyseus.Client) ClientCtor = globalThis.Colyseus.Client;
        else { const mod = await import(/* @vite-ignore */ CDN); ClientCtor = mod.Client; }
      }
      this.client = new ClientCtor(resolveEndpoint(this.worldId));
      this._joinOpts = { name, token: token || "", x: spawn.x, y: spawn.y, map: this._normMap(map || "1_1"), wev: this.wev || 0 }; // wev: world-edit version we already hold (0 = none -> full payload)
      this._left = false;
      const room = await this.client.joinOrCreate("mytharus", this._joinOpts);
      this._bind(room);
      if (this.onSystem) this.onSystem(`Connected — playing online as ${name}`);
      return true;
    } catch (e) {
      this.connected = false;
      this.lastJoinError = (e && e.message) || ""; // e.g. "WORLD_BUSY:1" — the caller can show a specific message instead of retrying
      console.warn("[net] connect failed:", e && e.message);
      return false; // caller must surface an error — the game is online-only, no offline fallback
    }
  }

  mapId() { return this._joinOpts ? this._joinOpts.map : null; }
  switching() { return !!this._switching; } // true while a map switch is in flight (leave old room -> join new)

  // switch to another quadrant's room: leave the current room (consented, no reconnect)
  // and join the target map, then re-sync. Account/inventory/market persist via the DB.
  async switchMap(map, x, y, extra) {
    map = this._normMap(map); // all surface cells are one room -> arm crossings return here (no rejoin)
    if (!this.client || this._switching || !this._joinOpts || this._joinOpts.map === map) return;
    this._switching = true;
    const oldRoom = this.room; // keep the old connection OPEN while the new room handshakes, so the WS/TLS
    this._joinOpts = { ...this._joinOpts, map, x, y, wev: this.wev || 0, ...(extra || {}) }; // setup overlaps instead of paying a leave round-trip first; wev = cached world-edit version so an unchanged map skips the heavy overrides payload (extra: e.g. {combat} for the deep-Wilderness gate)
    try {
      const room = await this.client.joinOrCreate("mytharus", this._joinOpts); // JOIN NEW FIRST
      this._left = false;
      this._bind(room);
      if (oldRoom) { try { oldRoom.leave(true); } catch (e) { /* server already freed the old seat when the new one joined */ } } // then drop the old room (consented, fire-and-forget)
      if (this.onReconnect) this.onReconnect(true); // silent: a deliberate map switch, not a dropped-connection recovery
    } catch (e) {
      if (this.onSystem) this.onSystem("Map load failed — retrying…");
      this._recover(0);
    } finally {
      this._switching = false;
    }
  }

  // wire up a (re)connected room: register handlers + capture the reconnection token
  _bind(room) {
    this.room = room;
    this.self = room.sessionId;
    this.reconnectionToken = room.reconnectionToken;
    this.connected = true;
    room.send("identify", { name: this._joinOpts.name });
    room.onMessage("chat", (m) => { if (this.onChat) this.onChat(m.name, m.text); });
    room.onMessage("died", (m) => { if (this.onDied) this.onDied(m.by); });
    room.onMessage("pvphit", (m) => { if (this.onPvpHit) this.onPvpHit(m.by); });
    room.onMessage("pvpsplat", (m) => { if (this.onPvpSplat) this.onPvpSplat(m); }); // a PvP hit landed -> float the damage over the target (attacker + everyone sees it)
    room.onMessage("econ", (s) => { if (this.onEcon) this.onEcon(s); }); // authoritative inventory snapshot
    room.onMessage("market", (m) => { if (this.onMarket) this.onMarket(m.listings || []); });
    room.onMessage("worldedit", (d) => { if (this.onWorldEdit) this.onWorldEdit(d); }); // admin flag + tile overrides
    room.onMessage("tileedit", (o) => { if (this.onTileEdit) this.onTileEdit(o); });     // live admin paint
    room.onMessage("buildingedit", (o) => { if (this.onBuildingEdit) this.onBuildingEdit(o); }); // live admin building edit
    room.onMessage("npcedit", (o) => { if (this.onNpcEdit) this.onNpcEdit(o); }); // live admin NPC delete
    room.onMessage("interioredit", (o) => { if (this.onInteriorEdit) this.onInteriorEdit(o); }); // live admin furniture edit
    room.onMessage("propgather", (m) => { if (this.onPropGather) this.onPropGather(m); }); // another player chopped/mined a node -> show it depleted
    room.onMessage("swing", (m) => { if (this.onSwing) this.onSwing(m); }); // another player's gather swing -> animate their arm
    room.onMessage("market_note", (m) => { if (this.onMarketNote) this.onMarketNote(m); });
    room.onMessage("market_error", (m) => { if (this.onMarketError) this.onMarketError(m); });
    room.onMessage("ge", (m) => { if (this.onGeBook) this.onGeBook(m); });            // Grand Exchange order book for an item
    room.onMessage("ge_prices", (m) => { if (this.onGePrices) this.onGePrices(m); }); // bulk guide/buy/sell for the marketplace grid
    room.onMessage("ge_mine", (m) => { if (this.onGeMine) this.onGeMine(m); });        // my open offers + collection box
    room.onMessage("ge_box", (m) => { if (this.onGeMine) this.onGeMine(m); });         // a counterparty filled my offer -> box changed
    room.onMessage("ge_note", (m) => { if (this.onGeNote) this.onGeNote(m); });
    room.onMessage("ge_error", (m) => { if (this.onGeError) this.onGeError(m); });
    room.onMessage("myth_config", (m) => { if (this.onMythConfig) this.onMythConfig(m); });       // bond<->MYTH: spender/token/chain/decimals/fee the client must approve
    room.onMessage("myth_listings", (m) => { if (this.onMythListings) this.onMythListings(m); });  // the MYTH bond book (+ mine)
    room.onMessage("myth_mine", (m) => { if (this.onMythMine) this.onMythMine(m); });              // my MYTH listings
    room.onMessage("myth_note", (m) => { if (this.onMythNote) this.onMythNote(m); });              // listed / cancelled / bought
    room.onMessage("mobkill", (m) => { if (this.onMobKill) this.onMobKill(m); });
    room.onMessage("hitsplat", (m) => { if (this.onHitSplat) this.onHitSplat(m); }); // server-rolled damage for the hit splat
    room.onMessage("mobattack", (m) => { if (this.onMobAttack) this.onMobAttack(m); });
    room.onMessage("event", (m) => { if (this.onEvent) this.onEvent(m); }); // room-wide world events, e.g. {kind:"bloodmoon", until}
    room.onMessage("leaderboard", (m) => { if (this.onLeaderboard) this.onLeaderboard(m.rows || []); });
    room.onMessage("youare", (m) => { if (this.onYouAre) this.onYouAre(m); }); // wallet identity + whether to prompt for a username
    room.onMessage("authfail", () => { if (this.onAuthFail) this.onAuthFail(); });
    room.onMessage("mount_note", (m) => { if (this.onMountNote) this.onMountNote(m); }); // server-rolled tame // the join carried a token the server rejected -> stored session is dead (re-login required)
    room.onMessage("username_err", (m) => { if (this.onUsernameErr) this.onUsernameErr(m); });
    room.onMessage("spin", (m) => { if (this.onSpin) this.onSpin(m); });
    room.onMessage("online", (m) => { if (this.onOnline) this.onOnline(m.names || []); });
    room.onMessage("friends", (m) => { if (this.onFriends) this.onFriends(m.list || []); });
    room.onMessage("dm", (m) => { if (this.onDm) this.onDm(m); });
    room.onMessage("gathered", (m) => { if (this.onGathered) this.onGathered(m); }); // server-verified gather yield
    room.onLeave((code) => {
      // ignore the OLD room's leave during/after a map switch (join-before-leave keeps two rooms briefly; the
      // server evicts the old same-account seat with 4001 — that must NOT surface as "logged in elsewhere").
      if (this._switching || this.room !== room) return;
      this.reconnectionToken = room.reconnectionToken; // latest token for resume
      this.connected = false;
      if (code === 4001) { // evicted by a NEWER login of this account -> stop; do NOT reconnect (that would ping-pong the two sessions)
        this._left = true;
        if (this.onKicked) this.onKicked();               // dedicated "logged in elsewhere" screen (not the reconnecting overlay)
        else if (this.onDisconnect) this.onDisconnect();
        return;
      }
      if (this._left) return;                  // intentional logout / map switch -> don't reconnect
      if (this.onDisconnect) this.onDisconnect(); // pause play + show overlay (online-only)
      if (this.onSystem) this.onSystem("Connection lost — reconnecting…");
      this._recover(0);
    });
  }

  // resume after a drop: try the held seat first (network blip), then fall back to a
  // fresh join (e.g. the server restarted), with exponential backoff.
  async _recover(attempt) {
    if (this._left || this.connected) return;
    // online-only: keep retrying forever (capped backoff) — never fall back to offline play
    try {
      const room = (this.reconnectionToken && attempt < 3)
        ? await this.client.reconnect(this.reconnectionToken)
        : await this.client.joinOrCreate("mytharus", this._joinOpts);
      this._bind(room);
      if (this.onSystem) this.onSystem("Reconnected");
      if (this.onReconnect) this.onReconnect();
    } catch (e) {
      const delay = Math.min(8000, 600 * Math.pow(2, attempt));
      setTimeout(() => this._recover(attempt + 1), delay);
    }
  }

  // intentional disconnect (logout) — don't auto-reconnect
  leave() {
    this._left = true;
    if (this.room) { try { this.room.leave(true); } catch (e) { /* ignore */ } }
    this.connected = false;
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
  // ---- Grand Exchange ----
  sendGeOffer(side, item, qty, price) { if (this.connected && this.room) this.room.send("ge_offer", { side, item, qty, price }); }
  sendGeCancel(id) { if (this.connected && this.room) this.room.send("ge_cancel", { id }); }
  sendGeCollect() { if (this.connected && this.room) this.room.send("ge_collect", {}); }
  sendGeQuery(item) { if (this.connected && this.room) this.room.send("ge_query", { item }); }
  sendGePrices(items) { if (this.connected && this.room) this.room.send("ge_prices", { items }); } // bulk guide/buy/sell for the grid
  sendGeMine() { if (this.connected && this.room) this.room.send("ge_mine", {}); }
  // bond <-> MYTH marketplace (on-chain settlement; the server gates every op on the MYTH_* env)
  sendMythConfig() { if (this.connected && this.room) this.room.send("myth_config", {}); }
  sendMythListings() { if (this.connected && this.room) this.room.send("myth_listings", {}); }
  sendMythList(qty, priceUnits) { if (this.connected && this.room) this.room.send("myth_list", { qty, priceUnits: String(priceUnits) }); }
  sendMythCancel(id) { if (this.connected && this.room) this.room.send("myth_cancel", { id }); }
  sendMythBuy(id) { if (this.connected && this.room) this.room.send("myth_buy", { id }); }
  sendMintBond(account, qty) { if (this.connected && this.room) this.room.send("admin_mintbond", { account, qty }); } // admin-gated server-side
  sendAttackMob(id) {
    if (this.connected && this.room) this.room.send("attackmob", { id });
  }
  // generic economy intent: the server validates + mutates the authoritative account
  // and replies with an `econ` snapshot. type e.g. "econ_gather", payload {kind}.
  sendEcon(type, payload) {
    if (this.connected && this.room) this.room.send(type, payload || {});
  }
  econQuery() { if (this.connected && this.room) this.room.send("econ_query"); }
  sendAttack(targetId) {
    if (this.connected && this.room) this.room.send("attackPlayer", { target: targetId });
  }
}
