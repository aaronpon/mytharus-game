// SQLite backend for the server-authoritative economy + world (Node's built-in node:sqlite).
// This is the DEFAULT backend (no external service needed) used for local dev + the test suite.
// The Postgres backend (./pg.js) mirrors this exact async API; store.js picks one by DATABASE_URL.
//
// The public API is ASYNC (returns promises) even though SQLite is synchronous, so the backend can
// be swapped for a networked DB (Postgres/Redis) without touching any call site. Callers MUST await
// these + serialise read-modify-write per account (see withAccountLock in index.js) so concurrent
// operations can't race to dupe items or double-spend.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DB_PATH = process.env.MYTHARUS_DB || "/home/ec2-user/mytharus-game/server/data/mytharus.db";
let db = null;

function init() {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  if (!DB_PATH.startsWith("/tmp/")) { try { db.exec("PRAGMA journal_mode = WAL"); db.exec("PRAGMA synchronous = NORMAL"); } catch {} } // prod durability/concurrency (skip for /tmp test DBs)
  db.exec(`CREATE TABLE IF NOT EXISTS accounts (
    name  TEXT PRIMARY KEY,
    coins INTEGER NOT NULL DEFAULT 0,
    inv   TEXT    NOT NULL DEFAULT '{}'
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS world (
    seed      INTEGER PRIMARY KEY,
    mutations TEXT    NOT NULL DEFAULT '{}',
    day       INTEGER NOT NULL DEFAULT 1
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS market (
    id   INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT    NOT NULL DEFAULT '{}'
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS exchange (
    id   INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT    NOT NULL DEFAULT '{}'
  );`);
  // append-only audit of admin Bond mints (the supply lever) — never updated/deleted
  db.exec(`CREATE TABLE IF NOT EXISTS bond_mints (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    by     TEXT    NOT NULL,
    target TEXT    NOT NULL,
    qty    INTEGER NOT NULL,
    at     INTEGER NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS usernames (
    uname TEXT PRIMARY KEY COLLATE NOCASE,
    addr  TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS world_sessions (
    name  TEXT PRIMARY KEY,
    world TEXT    NOT NULL,
    seen  INTEGER NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS pending_credits (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    name  TEXT    NOT NULL,
    coins INTEGER NOT NULL,
    at    INTEGER NOT NULL
  );`);
  return db;
}

const key = (name) => String(name || "").trim().toLowerCase();

export async function getAccount(name) {
  const row = init().prepare("SELECT coins, inv FROM accounts WHERE name = ?").get(key(name));
  if (!row) return { name: key(name), coins: 0, inv: {} };
  let inv = {};
  try { inv = JSON.parse(row.inv || "{}"); } catch { inv = {}; }
  return { name: key(name), coins: Number(row.coins) || 0, inv }; // NOT `| 0`: that wraps balances > 2^31 to negative -> next save clamps to 0 = balance destroyed
}

export async function saveAccount(name, coins, inv) {
  init().prepare(
    "INSERT INTO accounts(name, coins, inv) VALUES(?,?,?) " +
    "ON CONFLICT(name) DO UPDATE SET coins = excluded.coins, inv = excluded.inv"
  ).run(key(name), Math.max(0, Math.floor(coins || 0)), JSON.stringify(inv || {}));
}

// top accounts by wealth (coins) for the leaderboard
export async function topAccounts(n) {
  return init().prepare("SELECT name, coins FROM accounts ORDER BY coins DESC LIMIT ?").all(Math.max(1, Math.min(50, n | 0)));
}

export async function loadWorld(seed) {
  const row = init().prepare("SELECT mutations, day FROM world WHERE seed = ?").get(seed | 0);
  if (!row) return { mutations: {}, day: 1 };
  let mutations = {};
  try { mutations = JSON.parse(row.mutations || "{}"); } catch { mutations = {}; }
  return { mutations, day: row.day | 0 || 1 };
}

export async function saveWorld(seed, mutations, day) {
  init().prepare(
    "INSERT INTO world(seed, mutations, day) VALUES(?,?,?) " +
    "ON CONFLICT(seed) DO UPDATE SET mutations = excluded.mutations, day = excluded.day"
  ).run(seed | 0, JSON.stringify(mutations || {}), day | 0 || 1);
}

// the single global marketplace row (listings + nextId)
export async function loadMarket() {
  const row = init().prepare("SELECT data FROM market WHERE id = 1").get();
  if (!row) return {};
  try { return JSON.parse(row.data || "{}"); } catch { return {}; }
}
export async function saveMarket(data) {
  init().prepare(
    "INSERT INTO market(id, data) VALUES(1, ?) " +
    "ON CONFLICT(id) DO UPDATE SET data = excluded.data"
  ).run(JSON.stringify(data || {}));
}

// the single global Grand Exchange row (orders + collection boxes + trades + guide)
export async function loadExchange() {
  const row = init().prepare("SELECT data FROM exchange WHERE id = 1").get();
  if (!row) return {};
  try { return JSON.parse(row.data || "{}"); } catch { return {}; }
}
export async function saveExchange(data) {
  init().prepare(
    "INSERT INTO exchange(id, data) VALUES(1, ?) " +
    "ON CONFLICT(id) DO UPDATE SET data = excluded.data"
  ).run(JSON.stringify(data || {}));
}

// Transactional read-modify-write of the Grand Exchange row (matches the Postgres primitive).
// `mutator(data)` receives the parsed exchange blob and returns { data, result }; we persist data
// and return result. The mutator may await, which yields the event loop BETWEEN our read and write —
// so we serialise calls through an in-process promise chain (SQLite has no row lock). Postgres uses
// SELECT ... FOR UPDATE instead. Without this, concurrent callers would read the same blob and the
// later writer would clobber the earlier (lost update).
let exchangeChain = Promise.resolve();
export async function migrateExchangeToGlobal() { return 0; } // SQLite is single-server: the one exchange row is already "global"
export function withExchange(mutator) {
  const run = exchangeChain.then(async () => {
    const d = init();
    const row = d.prepare("SELECT data FROM exchange WHERE id = 1").get();
    let data = {};
    try { data = JSON.parse((row && row.data) || "{}"); } catch { data = {}; }
    const { data: next, result } = await mutator(data);
    d.prepare("INSERT INTO exchange(id, data) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data")
      .run(JSON.stringify(next || {}));
    return result;
  });
  exchangeChain = run.then(() => {}, () => {}); // keep the chain alive past success OR failure
  return run;
}

// Serialise a critical section per key. SQLite is single-process, so an in-memory promise chain is the whole
// story (multi-node prod uses pg.js's Postgres advisory lock). Used to serialise MYTH on-chain settlement.
const settleChains = new Map();
export function withSettleLock(key, fn) {
  const k = String(key);
  const prev = settleChains.get(k) || Promise.resolve();
  const run = prev.then(fn, fn);                     // run after the previous settle for this key (regardless of its outcome)
  settleChains.set(k, run.then(() => {}, () => {})); // keep the chain alive past success OR failure
  return run;
}

// ---- cross-world session lock (API parity with pg.js; SQLite deployments are single-world dev/test) ----
export async function acquireWorldSession(name, world, ttlMs) { // FAIL-CLOSED single-session lock (mirrors pg.js)
  const d = init(), now = Date.now(), stale = now - Math.max(1000, ttlMs | 0);
  const row = d.prepare("SELECT world, seen FROM world_sessions WHERE name = ?").get(key(name));
  if (row && row.world !== String(world) && row.seen >= stale) return { ok: false, heldBy: row.world }; // another world holds a FRESH seat -> refuse (single-threaded, so this check+set is atomic)
  d.prepare("INSERT INTO world_sessions(name, world, seen) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET world = excluded.world, seen = excluded.seen")
    .run(key(name), String(world), now);
  return { ok: true };
}
export async function heartbeatWorldSessions(names, world) { // returns names seized by another world (API parity with pg.js)
  if (!names || !names.length) return [];
  const d = init(), now = Date.now(), seized = [];
  const up = d.prepare("INSERT INTO world_sessions(name, world, seen) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET seen = excluded.seen WHERE world_sessions.world = excluded.world");
  const who = d.prepare("SELECT world FROM world_sessions WHERE name = ?");
  for (const n of names) {
    up.run(key(n), String(world), now);
    const row = who.get(key(n));
    if (row && row.world !== String(world)) seized.push(key(n));
  }
  return seized;
}
export async function getWorldSession(name) {
  const row = init().prepare("SELECT world, seen FROM world_sessions WHERE name = ?").get(key(name));
  return row ? { world: row.world, seen: row.seen } : null;
}
export async function queueCredit(name, coins) {
  init().prepare("INSERT INTO pending_credits(name, coins, at) VALUES(?,?,?)").run(key(name), Math.max(0, Math.floor(coins || 0)), Date.now());
}
export async function drainCredits(names) {
  if (!names || !names.length) return [];
  const d = init(), sums = new Map();
  for (const n of names) {
    const rows = d.prepare("SELECT id, coins FROM pending_credits WHERE name = ?").all(key(n));
    if (!rows.length) continue;
    d.prepare(`DELETE FROM pending_credits WHERE id IN (${rows.map(() => "?").join(",")})`).run(...rows.map((r) => r.id));
    sums.set(key(n), rows.reduce((a, r) => a + r.coins, 0));
  }
  return [...sums].map(([name, coins]) => ({ name, coins }));
}
export async function takeStaleCredits(olderThanMs, seatTtlMs) {
  const d = init(), now = Date.now();
  const rows = d.prepare(`SELECT id, name, coins FROM pending_credits WHERE at < ? AND name NOT IN (SELECT name FROM world_sessions WHERE seen >= ?)`)
    .all(now - Math.max(60000, olderThanMs | 0), now - Math.max(1000, seatTtlMs | 0));
  if (!rows.length) return [];
  d.prepare(`DELETE FROM pending_credits WHERE id IN (${rows.map(() => "?").join(",")})`).run(...rows.map((r) => r.id));
  const sums = new Map();
  for (const r of rows) sums.set(r.name, (sums.get(r.name) || 0) + r.coins);
  return [...sums].map(([name, coins]) => ({ name, coins }));
}
export async function releaseWorldSession(name, world) {
  init().prepare("DELETE FROM world_sessions WHERE name = ? AND world = ?").run(key(name), String(world));
}

// ---- admin Bond mints: append-only audit (the supply lever). ----
export async function logBondMint(by, target, qty, at) {
  init().prepare("INSERT INTO bond_mints(by, target, qty, at) VALUES(?,?,?,?)")
    .run(key(by), key(target), Math.max(0, Math.floor(qty || 0)), Math.floor(at || 0));
}
export async function bondMintedSince(ts) { // total Bonds minted at/after ts (for the per-period cap)
  const row = init().prepare("SELECT COALESCE(SUM(qty),0) AS n FROM bond_mints WHERE at >= ?").get(Math.floor(ts || 0));
  return row ? (row.n | 0) : 0;
}
export async function listBondMints(n) { // recent mints (audit view)
  return init().prepare("SELECT by, target, qty, at FROM bond_mints ORDER BY id DESC LIMIT ?").all(Math.max(1, Math.min(200, n | 0)));
}

// ---- usernames: display names mapped to wallet addresses (case-insensitive unique) ----
export function usernameOwner(uname) {
  const r = init().prepare("SELECT addr FROM usernames WHERE uname = ?").get(String(uname || "").trim());
  return r ? r.addr : null;
}
// reserved/abusive display names — block impersonation of staff + slurs (curated; expand as needed)
const RESERVED_NAMES = new Set(["admin", "administrator", "mod", "moderator", "staff", "mytharus", "owner", "support", "system", "root"]);
const SLUR_SUBSTR = ["nigger", "nigga", "faggot", "kike", "tranny", "wetback"]; // unambiguous -> substring match
const SLUR_EXACT = ["coon", "spic", "chink", "rape", "retard", "fag"];          // risky as substrings (grape/tycoon) -> whole-name only
function badName(u) {
  const low = u.toLowerCase();
  // map leet -> letters + strip separators so n1gg3r / a_d_m_i_n don't slip through
  const norm = low.replace(/[_\s]/g, "").replace(/[1!|]/g, "i").replace(/3/g, "e").replace(/0/g, "o").replace(/[4@]/g, "a").replace(/[5$]/g, "s").replace(/7/g, "t");
  if (RESERVED_NAMES.has(low) || RESERVED_NAMES.has(norm)) return true;
  if (SLUR_EXACT.includes(norm)) return true;
  return SLUR_SUBSTR.some((s) => norm.includes(s));
}
export function setUsername(addr, uname) {
  const a = key(addr), u = String(uname || "").trim();
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(u)) return { ok: false, error: "3–16 letters, numbers or _" };
  if (badName(u)) return { ok: false, error: "Please choose a different name" };
  const d = init();
  const owner = d.prepare("SELECT addr FROM usernames WHERE uname = ?").get(u);
  if (owner && key(owner.addr) !== a) return { ok: false, error: "That name is taken" };
  d.prepare("DELETE FROM usernames WHERE addr = ?").run(a); // clear this address's old name (allow change)
  d.prepare("INSERT INTO usernames(uname, addr) VALUES(?,?)").run(u, a);
  return { ok: true, name: u };
}

// LAUNCH reset: wipe accounts + economy but KEEP the world/map. Deliberate (no /tmp guard) — BACK UP first.
export function resetForLaunch() {
  init();
  db.exec("DELETE FROM accounts; DELETE FROM exchange; DELETE FROM market; DELETE FROM bond_mints; DELETE FROM usernames;");
}

// test/maintenance helper
export function _reset() {
  if (!DB_PATH.startsWith("/tmp/")) throw new Error("store._reset() refused: not a /tmp test DB (prod-wipe safety)"); // a stray _reset must never wipe the live DB
  init();
  db.exec("DELETE FROM accounts; DELETE FROM world; DELETE FROM market; DELETE FROM exchange; DELETE FROM bond_mints;");
}
