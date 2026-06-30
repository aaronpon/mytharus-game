// Integration coverage for scripts/migrate-sqlite-to-pg.mjs — the cutover tool that copies live
// SQLite data into Postgres. This is the data-safety path ("don't wipe players"), so it's worth
// driving the real script end-to-end.
//
// OPT-IN (same gate as pg.test.js): set MYTHARUS_PG_TEST_URL to a *test* Postgres. Plain `npm test`
// skips. Builds a throwaway SQLite source, runs the script, and checks the data landed in Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { rmSync } from "node:fs";

const TEST_URL = process.env.MYTHARUS_PG_TEST_URL || "";
const enabled = /^postgres/i.test(TEST_URL) && /test/i.test(TEST_URL);
const skip = enabled ? false : "set MYTHARUS_PG_TEST_URL to a test Postgres (URL must contain 'test')";

const SRC = "/tmp/mytharus-migrate-src-test.db";
const SCRIPT = fileURLToPath(new URL("../scripts/migrate-sqlite-to-pg.mjs", import.meta.url));

// run the migration script as a real subprocess; return { code, out }
function runMigrate(extraEnv = {}) {
  try {
    const out = execFileSync("node", [SCRIPT], {
      env: { ...process.env, DATABASE_URL: TEST_URL, MYTHARUS_DB: SRC, ...extraEnv },
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout || "") + (e.stderr || "") };
  }
}

test("migrate-sqlite-to-pg copies data, then refuses to clobber without FORCE", { skip }, async () => {
  for (const f of [SRC, `${SRC}-wal`, `${SRC}-shm`]) rmSync(f, { force: true });

  // 1. build a throwaway SQLite source with one of each kind of record
  process.env.MYTHARUS_DB = SRC;
  const sq = await import("./db/sqlite.js");
  await sq.saveAccount("Alice", 4_000_000_000, { items: { wood: 7 } }); // bigint coins survive the copy
  await sq.saveWorld(1337, { "5": { g: 2 } }, 9);
  await sq.saveExchange({ orders: [{ id: 1, item: "wood", price: 5 }], nextId: 2 });
  sq.setUsername("0xabc", "Alice");
  await sq.logBondMint("0xAdmin", "alice", 250, 1000);

  // 2. target Postgres starts empty
  process.env.DATABASE_URL = TEST_URL;
  const pg = await import("./db/pg.js");
  await pg._reset();

  // 3. run the migration
  const r1 = runMigrate();
  assert.equal(r1.code, 0, `migration should succeed:\n${r1.out}`);

  // 4. verify every kind of record landed in Postgres
  const a = await pg.getAccount("alice");
  assert.equal(a.coins, 4_000_000_000);
  assert.deepEqual(a.inv, { items: { wood: 7 } });
  assert.deepEqual(await pg.loadWorld(1337), { mutations: { "5": { g: 2 } }, day: 9 });
  assert.deepEqual((await pg.loadExchange()).orders, [{ id: 1, item: "wood", price: 5 }]);
  assert.equal(await pg.usernameOwner("alice"), "0xabc");
  assert.equal(await pg.bondMintedSince(0), 250);

  // 5. re-running must REFUSE (target now has accounts) unless FORCE=1 — the anti-clobber guard
  const r2 = runMigrate();
  assert.equal(r2.code, 2, `second run should refuse without FORCE:\n${r2.out}`);
  const r3 = runMigrate({ FORCE: "1" });
  assert.equal(r3.code, 0, `FORCE=1 should upsert over an existing target:\n${r3.out}`);

  await pg._reset();
  await pg.close();
  for (const f of [SRC, `${SRC}-wal`, `${SRC}-shm`]) rmSync(f, { force: true });
});
