// The fail-closed single-session lock (anti multi-node escrow-dupe). An account may hold a live seat on
// at most ONE world at a time; a 2nd concurrent login from another node is REFUSED (not steal-then-evict).
// In the test env this is the SQLite backend; prod is pg.js's atomic conditional upsert (verified against
// the real DB separately). (Runs on Node 22+ — store -> db/sqlite pulls node:sqlite.)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as store from "./store.js";

const uniq = () => "wsn-" + Math.random().toString(36).slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("fresh account: the first world wins the seat", async () => {
  assert.equal((await store.acquireWorldSession(uniq(), "1", 45000)).ok, true);
});

test("a 2nd world is REFUSED while another holds a fresh seat (the anti-dupe fix)", async () => {
  const n = uniq();
  assert.equal((await store.acquireWorldSession(n, "1", 45000)).ok, true);
  const r = await store.acquireWorldSession(n, "2", 45000);
  assert.equal(r.ok, false);
  assert.equal(r.heldBy, "1");
});

test("same world reclaims its own seat (reconnect / same-node relogin)", async () => {
  const n = uniq();
  await store.acquireWorldSession(n, "1", 45000);
  assert.equal((await store.acquireWorldSession(n, "1", 45000)).ok, true);
});

test("after release, another world can take the seat", async () => {
  const n = uniq();
  await store.acquireWorldSession(n, "1", 45000);
  await store.releaseWorldSession(n, "1");
  assert.equal((await store.acquireWorldSession(n, "2", 45000)).ok, true);
});

test("a STALE seat (past the TTL, e.g. a crashed node) is taken over", async () => {
  const n = uniq();
  await store.acquireWorldSession(n, "1", 1); // min effective TTL is 1000ms
  await sleep(1100);                          // seat is now stale
  assert.equal((await store.acquireWorldSession(n, "2", 1)).ok, true);
});
