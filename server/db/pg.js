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
const WORLD = String(process.env.MYTHARUS_WORLD_ID || "1"); // worlds share accounts/usernames/map; market+GE are per-world blobs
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
    // per-world blobs (market:<w> / exchange:<w>) — the legacy single-row market/exchange tables
    // migrate into world 1's keys once, then the old tables are ignored
    await p.query(`CREATE TABLE IF NOT EXISTS blobs (
      k    TEXT PRIMARY KEY,
      data JSONB NOT NULL DEFAULT '{}'::jsonb
    );`);
    await p.query(`INSERT INTO blobs(k, data) SELECT 'market:1', data FROM market WHERE id = 1 ON CONFLICT(k) DO NOTHING`);
    await p.query(`INSERT INTO blobs(k, data) SELECT 'exchange:1', data FROM exchange WHERE id = 1 ON CONFLICT(k) DO NOTHING`);
    // cross-world session lock: one live world per account (anti item-duplication)
    await p.query(`CREATE TABLE IF NOT EXISTS world_sessions (
      name  TEXT PRIMARY KEY,
      world TEXT   NOT NULL,
      seen  BIGINT NOT NULL
    );`);
    // cross-world payments (e.g. a market sale credited to a seller who is online on ANOTHER world):
    // queued here instead of written directly, so the owning world's write-behind can't clobber them
    await p.query(`CREATE TABLE IF NOT EXISTS pending_credits (
      id    BIGSERIAL PRIMARY KEY,
      name  TEXT   NOT NULL,
      coins BIGINT NOT NULL,
      at    BIGINT NOT NULL
    );`);
    await p.query(`CREATE INDEX IF NOT EXISTS ix_pending_credits_name ON pending_credits (name);`);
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

async function loadBlob(p, k) {
  const r = await p.query("SELECT data FROM blobs WHERE k = $1", [k]);
  return r.rows[0] && r.rows[0].data && typeof r.rows[0].data === "object" ? r.rows[0].data : {};
}
async function saveBlob(p, k, data) {
  await p.query(
    "INSERT INTO blobs(k, data) VALUES($1, $2::jsonb) ON CONFLICT(k) DO UPDATE SET data = EXCLUDED.data",
    [k, JSON.stringify(data || {})]
  );
}

export async function loadMarket() { return loadBlob(await init(), "market:" + WORLD); }
export async function saveMarket(data) { return saveBlob(await init(), "market:" + WORLD, data); }
// The Grand Exchange is GLOBAL across worlds (RS-style: one economy, many worlds). Worlds used
// to keep per-world books ("exchange:<world>"); migrateExchangeToGlobal folds those into this
// one row at boot, and every op goes through withExchange's row lock so worlds can't clobber.
const EX_KEY = "exchange:global";
export async function loadExchange() { return loadBlob(await init(), EX_KEY); }
export async function saveExchange(data) { return saveBlob(await init(), EX_KEY, data); }
// One-time fold of the old per-world exchange rows into the global one. Idempotent + concurrent-
// safe: runs in a txn holding the global row's lock, and DELETES the old rows once folded so a
// second boot (or the other world booting at the same moment) finds nothing left to merge.
export async function migrateExchangeToGlobal() {
  const p = await init();
  const client = await p.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO blobs(k, data) VALUES($1, '{}'::jsonb) ON CONFLICT(k) DO NOTHING", [EX_KEY]);
    const g = await client.query("SELECT data FROM blobs WHERE k = $1 FOR UPDATE", [EX_KEY]);
    const olds = await client.query("SELECT k, data FROM blobs WHERE k LIKE 'exchange:%' AND k <> $1 ORDER BY k", [EX_KEY]);
    if (!olds.rows.length) { await client.query("COMMIT"); return 0; }
    const base = g.rows[0] && g.rows[0].data && typeof g.rows[0].data === "object" ? g.rows[0].data : {};
    const orders = Array.isArray(base.orders) ? base.orders : [];
    const boxes = base.boxes || {}, guide = base.guide || {}, buys = base.buys || {};
    let trades = Array.isArray(base.trades) ? base.trades : [], migrated = !!base.migrated;
    let nextId = Number.isInteger(base.nextId) && base.nextId > 0 ? base.nextId : 1;
    let merged = 0;
    for (const row of olds.rows) {
      const d = row.data && typeof row.data === "object" ? row.data : {};
      for (const o of (d.orders || [])) { orders.push({ ...o, id: nextId++ }); merged++; } // renumber: per-world ids collide
      for (const [k2, b] of Object.entries(d.boxes || {})) {
        const t = boxes[k2] || (boxes[k2] = { coins: 0, items: {} });
        t.coins = (t.coins | 0) + ((b && b.coins) | 0);
        for (const [it, q] of Object.entries((b && b.items) || {})) t.items[it] = (t.items[it] | 0) + (q | 0);
      }
      trades = trades.concat(Array.isArray(d.trades) ? d.trades : []);
      for (const [it, v] of Object.entries(d.guide || {})) if (guide[it] == null) guide[it] = v;
      for (const [bk, v] of Object.entries(d.buys || {})) if (!buys[bk]) buys[bk] = v;
      migrated = migrated || !!d.migrated;
    }
    trades.sort((a, b) => ((a && a.at) | 0) - ((b && b.at) | 0));
    const data = { orders, boxes, trades, guide, buys, nextId, migrated, mythbook: base.mythbook }; // carry the MYTH marketplace book — dropping it would wipe every listing/escrow/settling reservation (audit NEW-M2)
    await client.query("UPDATE blobs SET data = $1::jsonb WHERE k = $2", [JSON.stringify(data), EX_KEY]);
    await client.query("DELETE FROM blobs WHERE k LIKE 'exchange:%' AND k <> $1", [EX_KEY]);
    await client.query("COMMIT");
    return merged;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    throw e;
  } finally {
    client.release();
  }
}

// ---- cross-world session lock (one live world per account; anti-dupe) ----
// A join acquires the row; a fresh row held by ANOTHER world rejects the join. Rows go stale after
// ttlMs (crash safety) — the heartbeat keeps online accounts fresh.
export async function acquireWorldSession(name, world, ttlMs) {
  // FAIL-CLOSED single-session lock (anti-dupe). The seat is claimed ONLY IF no OTHER world already holds a
  // FRESH seat for this account. The conditional upsert is ONE atomic statement, so two simultaneous logins
  // for the same account can NEVER both win — which makes the same account being live on two nodes (the
  // multi-node escrow-duplication precondition) impossible. Same-world reclaim (reconnect / same-node relogin)
  // and taking over a STALE seat (past the TTL, e.g. a crashed node) both still succeed. Returns {ok:false,
  // heldBy} when another live node blocks the login — the caller refuses the join.
  const p = await init(), now = Date.now(), stale = now - Math.max(1000, ttlMs | 0);
  const r = await p.query(
    `INSERT INTO world_sessions(name, world, seen) VALUES($1,$2,$3)
     ON CONFLICT(name) DO UPDATE SET world = EXCLUDED.world, seen = EXCLUDED.seen
       WHERE world_sessions.world = EXCLUDED.world OR world_sessions.seen < $4::bigint
     RETURNING world`,
    [key(name), String(world), now, stale]
  );
  if (r.rows.length) return { ok: true };
  const held = await p.query("SELECT world FROM world_sessions WHERE name = $1", [key(name)]);
  return { ok: false, heldBy: held.rows[0] ? held.rows[0].world : null };
}
// Re-asserts ownership of every name (missing rows are re-inserted — self-heal after an expiry that
// nobody claimed) and returns the names it could NOT keep: those seats were seized by another world
// (only possible after this process stalled past the TTL). The caller must evict those players and
// never persist their stale account copies again.
export async function heartbeatWorldSessions(names, world) {
  if (!names || !names.length) return [];
  const p = await init();
  const r = await p.query(
    `INSERT INTO world_sessions(name, world, seen)
     SELECT unnest($1::text[]), $2, $3
     ON CONFLICT(name) DO UPDATE SET seen = EXCLUDED.seen
     WHERE world_sessions.world = EXCLUDED.world
     RETURNING name`,
    [names.map(key), String(world), Date.now()]
  );
  const kept = new Set(r.rows.map((row) => row.name));
  return names.map(key).filter((n) => !kept.has(n)); // seized by another world
}
export async function getWorldSession(name) {
  const p = await init();
  const r = await p.query("SELECT world, seen FROM world_sessions WHERE name = $1", [key(name)]);
  return r.rows[0] ? { world: r.rows[0].world, seen: jnum(r.rows[0].seen) } : null;
}

// ---- cross-world pending credits ----
export async function queueCredit(name, coins) {
  const p = await init();
  await p.query("INSERT INTO pending_credits(name, coins, at) VALUES($1,$2,$3)", [key(name), Math.max(0, Math.floor(coins || 0)), Date.now()]);
}
export async function drainCredits(names) { // atomically take all queued credits for these accounts
  if (!names || !names.length) return [];
  const p = await init();
  const r = await p.query("DELETE FROM pending_credits WHERE name = ANY($1) RETURNING name, coins", [names.map(key)]);
  const sums = new Map();
  for (const row of r.rows) sums.set(row.name, (sums.get(row.name) || 0) + jnum(row.coins));
  return [...sums].map(([name, coins]) => ({ name, coins }));
}
export async function takeStaleCredits(olderThanMs, seatTtlMs) { // sweeper: credits for accounts with NO live seat anywhere
  const p = await init(), now = Date.now();
  const r = await p.query(
    `DELETE FROM pending_credits pc WHERE pc.at < $1 AND NOT EXISTS (
       SELECT 1 FROM world_sessions ws WHERE ws.name = pc.name AND ws.seen >= $2
     ) RETURNING name, coins`,
    [now - Math.max(60000, olderThanMs | 0), now - Math.max(1000, seatTtlMs | 0)]
  );
  const sums = new Map();
  for (const row of r.rows) sums.set(row.name, (sums.get(row.name) || 0) + jnum(row.coins));
  return [...sums].map(([name, coins]) => ({ name, coins }));
}
export async function releaseWorldSession(name, world) {
  const p = await init();
  await p.query("DELETE FROM world_sessions WHERE name = $1 AND world = $2", [key(name), String(world)]);
}

// Transactional read-modify-write of the Grand Exchange row (multi-node-safe primitive).
// Cluster-wide advisory lock: only ONE connection across ALL nodes holds a given key at a time. Session-
// scoped on a dedicated pooled connection, released in finally (+ Postgres frees it automatically if the
// backend/connection dies). Used to serialise on-chain MYTH settlement across world nodes so the shared
// spender wallet's tx nonce can never collide / double-pay (audit NEW-H1).
function advisoryKeyInts(s) { // deterministic 2x signed int32 from a string -> pg_advisory_lock(int4, int4)
  let a = 0x811c9dc5 | 0, b = 0x1000193 | 0;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca77); }
  return [a | 0, b | 0];
}
export async function withSettleLock(key, fn) {
  const p = await init();
  const [k1, k2] = advisoryKeyInts(String(key));
  const client = await p.connect();
  let locked = false, cleanUnlock = false;
  try {
    await client.query("SELECT pg_advisory_lock($1, $2)", [k1, k2]); // blocks until this node acquires it
    locked = true;
    return await fn();
  } finally {
    if (locked) { try { await client.query("SELECT pg_advisory_unlock($1, $2)", [k1, k2]); cleanUnlock = true; } catch {} }
    // if we locked but couldn't unlock, the SESSION still holds it — destroy the connection (release(true)) so it
    // never returns to the pool carrying a leaked lock that would wedge every future settle. Else pool it back.
    try { client.release(locked && !cleanUnlock ? true : undefined); } catch {}
  }
}

// Locks the single exchange row with SELECT ... FOR UPDATE so concurrent GE ops on ANY node serialise
// (fine: the GE is not high-frequency). `mutator(data)` returns { data, result }; we persist + return result.
export async function withExchange(mutator) {
  const p = await init();
  const client = await p.connect();
  const k = EX_KEY; // the ONE global exchange row (shared by every world)
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO blobs(k, data) VALUES($1, '{}'::jsonb) ON CONFLICT(k) DO NOTHING", [k]);
    const r = await client.query("SELECT data FROM blobs WHERE k = $1 FOR UPDATE", [k]);
    const data = r.rows[0] && r.rows[0].data && typeof r.rows[0].data === "object" ? r.rows[0].data : {};
    const { data: next, result } = await mutator(data);
    await client.query("UPDATE blobs SET data = $1::jsonb WHERE k = $2", [JSON.stringify(next || {}), k]);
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
  await p.query("TRUNCATE accounts, exchange, market, bond_mints, usernames, blobs, world_sessions, pending_credits");
}

// test/maintenance helper — refuses unless the DB name looks like a throwaway test DB.
export async function _reset() {
  if (!/test|_tmp|scratch/i.test(CONN || "")) throw new Error("pg._reset() refused: DATABASE_URL is not a test DB (prod-wipe safety)");
  const p = await init();
  await p.query("TRUNCATE accounts, world, market, exchange, bond_mints, blobs, world_sessions, pending_credits");
}

// graceful shutdown (optional)
export async function close() { if (pool) { await pool.end(); pool = null; ready = null; } }
