import { test } from "node:test";
import assert from "node:assert/strict";
import { hash2, makeRng, valueNoise, fbm } from "../js/noise.js";

test("hash2 stays in [0,1) and uses the full range", () => {
  let min = 1, max = 0;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const v = hash2(x, y, 7);
    assert.ok(v >= 0 && v < 1, `value ${v} out of range`);
    min = Math.min(min, v); max = Math.max(max, v);
  }
  assert.ok(min < 0.1, `min ${min} too high — hash not spreading low`);
  assert.ok(max > 0.9, `max ${max} too low — hash not spreading high (the old imul bug)`);
});

test("hash2 is deterministic and seed-sensitive", () => {
  assert.equal(hash2(3, 9, 1), hash2(3, 9, 1));
  assert.notEqual(hash2(3, 9, 1), hash2(3, 9, 2));
  assert.notEqual(hash2(3, 9, 1), hash2(9, 3, 1));
});

test("makeRng is deterministic for a given seed", () => {
  const a = makeRng(42), b = makeRng(42);
  for (let i = 0; i < 50; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
});

test("valueNoise is continuous (small steps -> small deltas)", () => {
  const a = valueNoise(2.0, 2.0, 3);
  const b = valueNoise(2.01, 2.0, 3);
  assert.ok(Math.abs(a - b) < 0.05, `noise jumped ${Math.abs(a - b)} for a tiny step`);
});

test("fbm is bounded and varied", () => {
  let min = 1, max = 0;
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const v = fbm(x / 10, y / 10, 1337, 4);
    assert.ok(v >= 0 && v <= 1);
    min = Math.min(min, v); max = Math.max(max, v);
  }
  assert.ok(max - min > 0.2, "fbm has too little variation");
});
