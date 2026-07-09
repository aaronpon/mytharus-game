// store.withSettleLock — the mutex that serialises MYTH on-chain settlement. In the test env this is the
// SQLite backend's in-process promise chain; in multi-node prod it's pg.js's Postgres advisory lock. Both
// must guarantee: only ONE settle critical section runs per key at a time (so the shared spender wallet's
// tx nonce can't collide). (Runs on Node 22+ — store -> db/sqlite pulls node:sqlite.)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as store from "./store.js";
import * as myth from "./myth.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("withSettleLock serialises concurrent calls on the SAME key — never overlap", async () => {
  let active = 0, maxActive = 0;
  const body = async () => { active++; maxActive = Math.max(maxActive, active); await sleep(8); active--; };
  await Promise.all([0, 1, 2, 3, 4].map(() => store.withSettleLock("spender", body)));
  assert.equal(maxActive, 1, "only one settle critical section runs at a time for a key");
});

test("withSettleLock returns fn's result, propagates its rejection, and keeps serialising after a failure", async () => {
  assert.equal(await store.withSettleLock("k", async () => 42), 42);
  await assert.rejects(() => store.withSettleLock("k", async () => { throw new Error("boom"); }), /boom/);
  assert.equal(await store.withSettleLock("k", async () => "ok"), "ok"); // a rejection must not break the chain
});

test("withSettleLock lets DIFFERENT keys run concurrently", async () => {
  let active = 0, maxActive = 0;
  const body = async () => { active++; maxActive = Math.max(maxActive, active); await sleep(8); active--; };
  await Promise.all([store.withSettleLock("a", body), store.withSettleLock("b", body)]);
  assert.equal(maxActive, 2, "independent keys don't block each other");
});

test("myth.settleLockKey is a stable, non-empty, spender-derived string", () => {
  const k = myth.settleLockKey();
  assert.equal(typeof k, "string");
  assert.ok(k.startsWith("myth-settle:"));
  assert.equal(myth.settleLockKey(), k); // stable across calls
});
