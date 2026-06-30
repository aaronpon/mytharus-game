// One-shot data migration: copy the live SQLite economy/world into Postgres for the cutover.
// The server defaults to SQLite; run this BEFORE flipping it to Postgres so existing players keep
// their coins, items, names and the world's edits (instead of seeing an empty fresh DB).
//
//   DATABASE_URL=postgres://mytharus:...@host:5432/mytharus \
//   MYTHARUS_DB=/home/ec2-user/mytharus-game/server/data/mytharus.db \
//   node scripts/migrate-sqlite-to-pg.mjs            # refuses if the target already has accounts
//   ...  FORCE=1 node scripts/migrate-sqlite-to-pg.mjs   # upsert over an existing target
//
// Safe to read the live SQLite file while the server runs (WAL). Idempotent under FORCE=1 (upserts);
// bond_mints is replaced wholesale (append-only audit).
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import pglib from "pg";

const SQLITE = process.env.MYTHARUS_DB || "/home/ec2-user/mytharus-game/server/data/mytharus.db";
const URL = process.env.DATABASE_URL || process.env.MYTHARUS_PG;
const FORCE = process.env.FORCE === "1";
if (!URL) { console.error("set DATABASE_URL to the target Postgres"); process.exit(1); }
if (!existsSync(SQLITE)) { console.error(`source SQLite DB not found: ${SQLITE} (set MYTHARUS_DB)`); process.exit(1); }

const sq = new DatabaseSync(SQLITE, { readOnly: true });
const sel = (q) => { try { return sq.prepare(q).all(); } catch { return []; } };

const pool = new pglib.Pool({ connectionString: URL, ssl: /sslmode=require|supabase|rds\.amazonaws/i.test(URL) ? { rejectUnauthorized: false } : undefined });
const pg = await pool.connect();

async function ensureSchema() {
  await pg.query(`CREATE TABLE IF NOT EXISTS accounts (name TEXT PRIMARY KEY, coins BIGINT NOT NULL DEFAULT 0, inv JSONB NOT NULL DEFAULT '{}'::jsonb);`);
  await pg.query(`CREATE TABLE IF NOT EXISTS world (seed BIGINT PRIMARY KEY, mutations JSONB NOT NULL DEFAULT '{}'::jsonb, day INTEGER NOT NULL DEFAULT 1);`);
  await pg.query(`CREATE TABLE IF NOT EXISTS market (id INTEGER PRIMARY KEY CHECK (id=1), data JSONB NOT NULL DEFAULT '{}'::jsonb);`);
  await pg.query(`CREATE TABLE IF NOT EXISTS exchange (id INTEGER PRIMARY KEY CHECK (id=1), data JSONB NOT NULL DEFAULT '{}'::jsonb);`);
  await pg.query(`CREATE TABLE IF NOT EXISTS bond_mints (id BIGSERIAL PRIMARY KEY, "by" TEXT NOT NULL, target TEXT NOT NULL, qty BIGINT NOT NULL, at BIGINT NOT NULL);`);
  await pg.query(`CREATE TABLE IF NOT EXISTS usernames (uname TEXT PRIMARY KEY, addr TEXT NOT NULL);`);
  await pg.query(`CREATE UNIQUE INDEX IF NOT EXISTS ux_usernames_lower ON usernames (lower(uname));`);
}

try {
  await ensureSchema();
  const existing = (await pg.query("SELECT count(*)::int AS n FROM accounts")).rows[0].n;
  if (existing > 0 && !FORCE) {
    console.error(`target already has ${existing} accounts — re-run with FORCE=1 to upsert over it`);
    process.exit(2);
  }

  await pg.query("BEGIN");
  let n;

  // NB: avoid `| 0` — it truncates to 32-bit and would corrupt large coin balances and ms timestamps.
  const int = (v) => Math.floor(Number(v) || 0);

  const accts = sel("SELECT name, coins, inv FROM accounts");
  for (const a of accts) await pg.query(
    "INSERT INTO accounts(name,coins,inv) VALUES($1,$2,$3::jsonb) ON CONFLICT(name) DO UPDATE SET coins=EXCLUDED.coins, inv=EXCLUDED.inv",
    [a.name, Math.max(0, int(a.coins)), a.inv || "{}"]);
  console.log(`accounts: ${accts.length}`);

  const worlds = sel("SELECT seed, mutations, day FROM world");
  for (const w of worlds) await pg.query(
    "INSERT INTO world(seed,mutations,day) VALUES($1,$2::jsonb,$3) ON CONFLICT(seed) DO UPDATE SET mutations=EXCLUDED.mutations, day=EXCLUDED.day",
    [int(w.seed), w.mutations || "{}", int(w.day) || 1]);
  console.log(`world rows: ${worlds.length}`);

  for (const t of ["market", "exchange"]) {
    const row = sel(`SELECT data FROM ${t} WHERE id=1`)[0];
    if (row) { await pg.query(`INSERT INTO ${t}(id,data) VALUES(1,$1::jsonb) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data`, [row.data || "{}"]); }
    console.log(`${t}: ${row ? "copied" : "empty"}`);
  }

  const mints = sel("SELECT by, target, qty, at FROM bond_mints ORDER BY id ASC");
  await pg.query("TRUNCATE bond_mints");
  for (const m of mints) await pg.query(`INSERT INTO bond_mints("by",target,qty,at) VALUES($1,$2,$3,$4)`, [m.by, m.target, Math.max(0, int(m.qty)), int(m.at)]);
  console.log(`bond_mints: ${mints.length}`);

  const names = sel("SELECT uname, addr FROM usernames");
  for (const u of names) await pg.query("INSERT INTO usernames(uname,addr) VALUES($1,$2) ON CONFLICT(uname) DO UPDATE SET addr=EXCLUDED.addr", [u.uname, u.addr]);
  console.log(`usernames: ${names.length}`);

  await pg.query("COMMIT");
  console.log("\n✔ migration complete — set DATABASE_URL on the server and restart to cut over.");
} catch (e) {
  try { await pg.query("ROLLBACK"); } catch {}
  console.error("migration failed:", e.message);
  process.exitCode = 1;
} finally {
  pg.release();
  await pool.end();
  sq.close();
}
