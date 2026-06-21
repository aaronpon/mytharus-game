// Buildable-structure economy — server-authoritative cost + refund (pure functions).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as econ from "./economy.js";

test("build deducts cost + tracks count; unbuild refunds only if you own one", () => {
  const a = econ.ensureEcon({ inv: {} });
  a.inv.items.wood = 60; a.inv.items.stone = 30;

  assert.equal(econ.build(a, "shack", { wood: 50, stone: 20 }), true, "build succeeds with enough resources");
  assert.equal(a.inv.items.wood, 10); assert.equal(a.inv.items.stone, 10);
  assert.equal(a.inv.structures.shack, 1);

  assert.equal(econ.build(a, "shack", { wood: 50, stone: 20 }), false, "build refused when short on resources");

  assert.equal(econ.unbuild(a, "shack", { wood: 25, stone: 10 }), true, "unbuild refunds");
  assert.equal(a.inv.items.wood, 35); assert.equal(a.inv.items.stone, 20);
  assert.equal(a.inv.structures.shack, 0);

  assert.equal(econ.unbuild(a, "shack", { wood: 25, stone: 10 }), false, "can't unbuild what you don't have (no free refund)");
  assert.equal(a.inv.items.wood, 35, "no phantom refund");
});
