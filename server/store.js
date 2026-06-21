// Persistent store for the server-authoritative economy + world.
// Uses Node's built-in SQLite (no native deps). Per-account Mytharus-coin balance
// and inventory are persisted here so the browser never owns the truth.
//
// The public API is ASYNC (returns promises) even though the SQLite backend is synchronous.
// This is deliberate: it lets us swap SQLite -> a networked DB (Postgres/Redis) for multi-server
// scaling as a ONE-FILE change, without touching any call site. Callers MUST await these +
// serialise read-modify-write per account (see withAccountLock in index.js) so that, once the
// backend is truly async, concurrent operations can't race to dupe items or double-spend.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DB_PATH = process.env.MYTHARUS_DB || "/home/ec2-user/mytharus-game/server/data/mytharus.db";
let db = null;

function init() {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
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
  return db;
}

const key = (name) => String(name || "").trim().toLowerCase();

export async function getAccount(name) {
  const row = init().prepare("SELECT coins, inv FROM accounts WHERE name = ?").get(key(name));
  if (!row) return { name: key(name), coins: 0, inv: {} };
  let inv = {};
  try { inv = JSON.parse(row.inv || "{}"); } catch { inv = {}; }
  return { name: key(name), coins: row.coins | 0, inv };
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

// test/maintenance helper
export function _reset() {
  init();
  db.exec("DELETE FROM accounts; DELETE FROM world; DELETE FROM market;");
}
