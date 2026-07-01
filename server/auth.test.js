// Regression tests for the SIWE auth-server hardening (2026-07-01): cross-site Origin is rejected
// and never gets ACAO:* (so a phishing page can't read a token), and the message must set an expiry.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_ORIGINS = "https://game.example";
process.env.MYTHARUS_DOMAINS = "game.example";
const { createAuthServer } = await import("./auth.js");

const PORT = 2620, BASE = `http://127.0.0.1:${PORT}`;
let srv;
before(async () => { srv = createAuthServer(); await new Promise((r) => srv.listen(PORT, r)); });
after(async () => { await new Promise((r) => srv.close(r)); });

test("rejects a cross-site Origin (blocks the SIWE phishing flow at the source)", async () => {
  const res = await fetch(`${BASE}/nonce`, { headers: { origin: "https://evil.com" } });
  assert.equal(res.status, 403);
  assert.notEqual(res.headers.get("access-control-allow-origin"), "*");       // never wildcard
  assert.notEqual(res.headers.get("access-control-allow-origin"), "https://evil.com");
});

test("allows an allowlisted Origin and echoes it back (not *)", async () => {
  const res = await fetch(`${BASE}/nonce`, { headers: { origin: "https://game.example" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://game.example");
  assert.ok((await res.json()).nonce);
});

test("allows a no-Origin request (same-origin GET / native client)", async () => {
  assert.equal((await fetch(`${BASE}/nonce`)).status, 200);
});

test("allows localhost origins for dev", async () => {
  const res = await fetch(`${BASE}/nonce`, { headers: { origin: "http://localhost:8080" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:8080");
});

test("/verify rejects a SIWE message with no Expiration Time", async () => {
  const nr = await (await fetch(`${BASE}/nonce`)).json();
  const message = `game.example wants you to sign in with your Ethereum account:\n0x0000000000000000000000000000000000000001\n\nSign in to Mytharus.\n\nURI: https://game.example\nVersion: 1\nChain ID: 8453\nNonce: ${nr.nonce}\nIssued At: 2026-01-01T00:00:00.000Z`;
  const res = await fetch(`${BASE}/verify`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, signature: "0x" + "00".repeat(65) }) });
  assert.equal(res.status, 401);
  assert.match((await res.json()).error, /expiration/i);
});
