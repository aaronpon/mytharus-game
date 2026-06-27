// Username validation: format, reserved staff names, slur filter (+ leet evasion), uniqueness, idempotency.
process.env.MYTHARUS_DB = "/tmp/mytharus-uname-test.db";
import { test } from "node:test";
import assert from "node:assert/strict";
const store = await import("./store.js");
store._reset();

test("format + reserved + slur filter", () => {
  assert.equal(store.setUsername("0xa", "Doran").ok, true);          // valid
  assert.equal(store.setUsername("0xa", "ab").ok, false);            // too short
  assert.equal(store.setUsername("0xa", "has space").ok, false);     // invalid char
  assert.equal(store.setUsername("0xa", "admin").ok, false);         // reserved
  assert.equal(store.setUsername("0xa", "Moderator").ok, false);     // reserved, case-insensitive
  assert.equal(store.setUsername("0xa", "a_d_m_i_n").ok, false);     // reserved via separators
  assert.equal(store.setUsername("0xa", "mytharus").ok, false);       // reserved brand
  assert.equal(store.setUsername("0xa", "nigger").ok, false);        // slur
  assert.equal(store.setUsername("0xa", "n1gg3r").ok, false);        // leet slur
  assert.equal(store.setUsername("0xa", "Draper").ok, true);         // NOT a false positive (contains 'rape')
  assert.equal(store.setUsername("0xa", "Tycoon").ok, true);         // NOT a false positive (contains 'coon')
});

test("unique across addresses, idempotent per address", () => {
  assert.equal(store.setUsername("0xAAA", "Faulkner").ok, true);
  assert.equal(store.setUsername("0xBBB", "Faulkner").ok, false);    // taken by another address
  assert.equal(store.setUsername("0xAAA", "Faulkner").ok, true);     // same address re-set OK
  assert.equal(store.setUsername("0xAAA", "Greer").ok, true);        // change name
});
