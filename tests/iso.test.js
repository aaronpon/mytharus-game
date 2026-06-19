import { test } from "node:test";
import assert from "node:assert/strict";
import { gridToWorld, worldToGrid, Camera, TILE_W, TILE_H } from "../js/iso.js";

test("gridToWorld <-> worldToGrid round-trips", () => {
  for (const [gx, gy] of [[0, 0], [7, 3], [12, 40], [80, 1], [33, 33]]) {
    const w = gridToWorld(gx, gy);
    const g = worldToGrid(w.x, w.y);
    assert.ok(Math.abs(g.gx - gx) < 1e-9, `gx ${g.gx} != ${gx}`);
    assert.ok(Math.abs(g.gy - gy) < 1e-9, `gy ${g.gy} != ${gy}`);
  }
});

test("tile dimensions are a 2:1 isometric diamond", () => {
  assert.equal(TILE_W, TILE_H * 2);
});

test("camera screenToWorld inverts worldToScreen", () => {
  const cam = new Camera();
  cam.vw = 800; cam.vh = 600; cam.zoom = 1.5; cam.x = 120; cam.y = -40;
  const s = cam.worldToScreen(200, 90);
  const w = cam.screenToWorld(s.x, s.y);
  assert.ok(Math.abs(w.x - 200) < 1e-6);
  assert.ok(Math.abs(w.y - 90) < 1e-6);
});

test("camera.follow centres on the tile's world position", () => {
  const cam = new Camera();
  cam.vw = 800; cam.vh = 600; cam.zoom = 1;
  cam.follow(10, 4);
  const w = gridToWorld(10, 4);
  assert.equal(cam.x, w.x);
  assert.equal(cam.y, w.y);
  const s = cam.worldToScreen(w.x, w.y);
  assert.equal(s.x, 400); // centred horizontally
  assert.equal(s.y, 300);
});
