// PostgreSQL backend for the server-authoritative economy + world.
// Mirrors db/sqlite.js's exact API so store.js can pick it by DATABASE_URL with no call-site changes.
// This is the backend for horizontal scaling: multiple game nodes share ONE Postgres, so accounts,
// world, marketplace and Grand Exchange state are consistent across nodes (vs. per-process SQLite).
//
// `pg` is a pure-JS driver (no native build) — safe to deploy anywhere Node runs. Supabase is just a
// managed Postgres, so a Supabase connection string drops straight into DATABASE_URL.
import pglib from "pg";
const { Pool } = pglib;

// int8 (bigint) comes back as a string by default to avoid precision loss; coins fit in JS safe ints.
pglib.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

const CONN = process.env.DATABASE_URL || process.env.MYTHARUS_PG;
let pool = null;
let ready = null;

function getPool() {
  if (pool) return pool;
  pool = new Pool({
    connectionString: CONN,
    max: Number(process.env.MYTHARUS_PG_POOL) || 10,
    idleTimeoutMillis: 30_000,
    // managed Postgres (Supabase/RDS) requires TLS; allow opting in without bundling a CA
    ssl: /sslmode=require|supabase|rds\.amazonaws/i.test(CONN || "") ? { rejectUnauthorized: false } : undefined,
  });
  return pool;
}

// idempotent schema migration — runs once per process before the first query
async function init() {
  if (ready) return ready;
  ready = (async () => {
    const p = getPool();
    await p.query(`CREATE TABLE IF NOT EXISTS accounts (
      name  TEXT PRIMARY KEY,
      coins BIGINT NOT NULL DEFAULT 0,
      inv   JSONB  NOT NULL DEFAULT '{}'::jsonb
    );`);
    await p.query(`CREATE TABLE IF NOT EXISTS world (
      seed      BIGINT PRIMARY KEY,
      mutations JSONB  NOT NULL DEFAULT '{}'::jsonb,
      day       INTEGER NOT NULL DEFAULT 1
    );`);
    await p.query(`CREATE TABLE IF NOT EXISTS market (
      id   INTEGER PRIMARY KEY CHECK (id = 1),
      data JSONB   NOT NULL DEFAULT '{}'::jsonb
    );`);
    await p.query(`CREATE TABLE IF NOT EXISTS exchange (
      id   INTEGER PRIMARY KEY CHECK (id = 1),
      data JSONB   NOT NULL DEFAULT '{}'::jsonb
    );`);
    await p.query(`CREATE TABLE IF NOT EXISTS bond_mints (
      id     BIGSERIAL PRIMARY KEY,
      "by"   TEXT   NOT NULL,
      target TEXT   NOT NULL,
      qty    BIGINT NOT NULL,
      at     BIGINT NOT NULL
    );`);
    await p.query(`CREATE TABLE IF NOT EXISTS usernames (
      uname TEXT PRIMARY KEY,
      addr  TEXT NOT NULL
    );`);
    // case-insensitive uniqueness for display names (SQLite used COLLATE NOCASE)
    await p.query(`CREATE UNIQUE INDEX IF NOT EXISTS ux_usernames_lower ON usernames (lower(uname));`);
    return p;
  })();
  return ready;
}

const key = (name) => String(name || "").trim().toLowerCase();
const jnum = (v) => (typeof v === "number" ? v : Number(v) || 0);

export async function getAccount(name) {
  const p = await init();
  const r = await p.query("SELECT coins, inv FROM accounts WHERE name = $1", [key(name)]);
  if (!r.rows[0]) return { name: key(name), coins: 0, inv: {} };
  const row = r.rows[0];
  return { name: key(name), coins: jnum(row.coins), inv: row.inv && typeof row.inv === "object" ? row.inv : {} };
}

export async function saveAccount(name, coins, inv) {
  const p = await init();
  await p.query(
    "INSERT INTO accounts(name, coins, inv) VALUES($1,$2,$3::jsonb) " +
    "ON CONFLICT(name) DO UPDATE SET coins = EXCLUDED.coins, inv = EXCLUDED.inv",
    [key(name), Math.max(0, Math.floor(coins || 0)), JSON.stringify(inv || {})]
  );
}

export async function topAccounts(n) {
  const p = await init();
  const r = await p.query("SELECT name, coins FROM accounts ORDER BY coins DESC LIMIT $1", [Math.max(1, Math.min(50, n | 0))]);
  return r.rows.map((row) => ({ name: row.name, coins: jnum(row.coins) }));
}

export async function loadWorld(seed) {
  const p = await init();
  const r = await p.query("SELECT mutations, day FROM world WHERE seed = $1", [seed | 0]);
  if (!r.rows[0]) return { mutations: {}, day: 1 };
  const row = r.rows[0];
  return { mutations: row.mutations && typeof row.mutations === "object" ? row.mutations : {}, day: (row.day | 0) || 1 };
}

export async function saveWorld(seed, mutations, day) {
  const p = await init();
  await p.query(
    "INSERT INTO world(seed, mutations, day) VALUES($1,$2::jsonb,$3) " +
    "ON CONFLICT(seed) DO UPDATE SET mutations = EXCLUDED.mutations, day = EXCLUDED.day",
    [seed | 0, JSON.stringify(mutations || {}), (day | 0) || 1]
  );
}

const BLOB_TABLES = new Set(["market", "exchange"]); // whitelist: `table` is interpolated into SQL, so never let it be caller-derived
async function loadBlob(p, table) {
  if (!BLOB_TABLES.has(table)) throw new Error("bad blob table");
  const r = await p.query(`SELECT data FROM ${table} WHERE id = 1`);
  return r.rows[0] && r.rows[0].data && typeof r.rows[0].data === "object" ? r.rows[0].data : {};
}
async function saveBlob(p, table, data) {
  if (!BLOB_TABLES.has(table)) throw new Error("bad blob table");
  await p.query(
    `INSERT INTO ${table}(id, data) VALUES(1, $1::jsonb) ON CONFLICT(id) DO UPDATE SET data = EXCLUDED.data`,
    [JSON.stringify(data || {})]
  );
}

export async function loadMarket() { return loadBlob(await init(), "market"); }
export async function saveMarket(data) { return saveBlob(await init(), "market", data); }
export async function loadExchange() { return loadBlob(await init(), "exchange"); }
export async function saveExchange(data) { return saveBlob(await init(), "exchange", data); }

// Transactional read-modify-write of the Grand Exchange row (multi-node-safe primitive).
// Locks the single exchange row with SELECT ... FOR UPDATE so concurrent GE ops on ANY node serialise
// (fine: the GE is not high-frequency). `mutator(data)` returns { data, result }; we persist + return result.
export async function withExchange(mutator) {
  const p = await init();
  const client = await p.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO exchange(id, data) VALUES(1, '{}'::jsonb) ON CONFLICT(id) DO NOTHING");
    const r = await client.query("SELECT data FROM exchange WHERE id = 1 FOR UPDATE");
    const data = r.rows[0] && r.rows[0].data && typeof r.rows[0].data === "object" ? r.rows[0].data : {};
    const { data: next, result } = await mutator(data);
    await client.query("UPDATE exchange SET data = $1::jsonb WHERE id = 1", [JSON.stringify(next || {})]);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    throw e;
  } finally {
    client.release();
  }
}

// ---- admin Bond mints: append-only audit (the supply lever). ----
export async function logBondMint(by, target, qty, at) {
  const p = await init();
  await p.query(`INSERT INTO bond_mints("by", target, qty, at) VALUES($1,$2,$3,$4)`,
    [key(by), key(target), Math.max(0, Math.floor(qty || 0)), Math.floor(at || 0)]);
}
export async function bondMintedSince(ts) {
  const p = await init();
  const r = await p.query("SELECT COALESCE(SUM(qty),0) AS n FROM bond_mints WHERE at >= $1", [Math.floor(ts || 0)]);
  return r.rows[0] ? jnum(r.rows[0].n) : 0;
}
export async function listBondMints(n) {
  const p = await init();
  const r = await p.query(`SELECT "by", target, qty, at FROM bond_mints ORDER BY id DESC LIMIT $1`, [Math.max(1, Math.min(200, n | 0))]);
  return r.rows.map((row) => ({ by: row.by, target: row.target, qty: jnum(row.qty), at: jnum(row.at) }));
}

// ---- usernames: display names mapped to wallet addresses (case-insensitive unique) ----
export async function usernameOwner(uname) {
  const p = await init();
  const r = await p.query("SELECT addr FROM usernames WHERE lower(uname) = lower($1)", [String(uname || "").trim()]);
  return r.rows[0] ? r.rows[0].addr : null;
}
const RESERVED_NAMES = new Set(["admin", "administrator", "mod", "moderator", "staff", "mytharus", "owner", "support", "system", "root"]);
const SLUR_SUBSTR = ["nigger", "nigga", "faggot", "kike", "tranny", "wetback"];
const SLUR_EXACT = ["coon", "spic", "chink", "rape", "retard", "fag"];
function badName(u) {
  const low = u.toLowerCase();
  const norm = low.replace(/[_\s]/g, "").replace(/[1!|]/g, "i").replace(/3/g, "e").replace(/0/g, "o").replace(/[4@]/g, "a").replace(/[5$]/g, "s").replace(/7/g, "t");
  if (RESERVED_NAMES.has(low) || RESERVED_NAMES.has(norm)) return true;
  if (SLUR_EXACT.includes(norm)) return true;
  return SLUR_SUBSTR.some((s) => norm.includes(s));
}
export async function setUsername(addr, uname) {
  const a = key(addr), u = String(uname || "").trim();
  if (!/^[a-zA-Z0-9_]{3,16}$/.test(u)) return { ok: false, error: "3–16 letters, numbers or _" };
  if (badName(u)) return { ok: false, error: "Please choose a different name" };
  const p = await init();
  const client = await p.connect();
  try {
    await client.query("BEGIN");
    const owner = await client.query("SELECT addr FROM usernames WHERE lower(uname) = lower($1)", [u]);
    if (owner.rows[0] && key(owner.rows[0].addr) !== a) { await client.query("ROLLBACK"); return { ok: false, error: "That name is taken" }; }
    await client.query("DELETE FROM usernames WHERE addr = $1", [a]); // clear this address's old name (allow change)
    await client.query("INSERT INTO usernames(uname, addr) VALUES($1,$2)", [u, a]);
    await client.query("COMMIT");
    return { ok: true, name: u };
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    // unique-violation race -> name taken
    if (e && e.code === "23505") return { ok: false, error: "That name is taken" };
    throw e;
  } finally {
    client.release();
  }
}

// LAUNCH reset: wipe accounts + economy but KEEP the world/map. Deliberate — BACK UP first.
export async function resetForLaunch() {
  const p = await init();
  await p.query("TRUNCATE accounts, exchange, market, bond_mints, usernames");
}

// test/maintenance helper — refuses unless the DB name looks like a throwaway test DB.
export async function _reset() {
  if (!/test|_tmp|scratch/i.test(CONN || "")) throw new Error("pg._reset() refused: DATABASE_URL is not a test DB (prod-wipe safety)");
  const p = await init();
  await p.query("TRUNCATE accounts, world, market, exchange, bond_mints");
}

// graceful shutdown (optional)
export async function close() { if (pool) { await pool.end(); pool = null; ready = null; } }
