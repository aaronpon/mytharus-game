// SIWE (Sign-In With Ethereum) auth server — security checks: valid sig -> token; replayed nonce,
// tampered address, expired message, and wrong domain all REJECTED.
process.env.MYTHARUS_DB = "/tmp/mytharus-walletauth-test.db"; // auth.js doesn't touch store, but keep the rule
process.env.MYTHARUS_TOKEN_SECRET = "test-secret-test-secret-test-secret"; // >=32, deterministic for the test
import { test } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import { createAuthServer } from "./auth.js";

const acct = privateKeyToAccount("0x" + "11".repeat(32)); // known test wallet
const server = createAuthServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

function siweMessage(addr, nonce, { domain = "localhost", exp } = {}) {
  const issuedAt = new Date().toISOString();
  const expTime = exp || new Date(Date.now() + 600000).toISOString();
  return `${domain} wants you to sign in with your Ethereum account:\n${addr}\n\nSign in to Mytharus.\n\nURI: http://localhost\nVersion: 1\nChain ID: 8453\nNonce: ${nonce}\nIssued At: ${issuedAt}\nExpiration Time: ${expTime}`;
}
const getNonce = async () => (await (await fetch(base + "/nonce")).json()).nonce;
const verify = async (message, signature) => (await fetch(base + "/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, signature }) })).json();

test("valid SIWE signature -> address-keyed token", async () => {
  const nonce = await getNonce();
  const msg = siweMessage(acct.address, nonce);
  const r = await verify(msg, await acct.signMessage({ message: msg }));
  assert.equal(r.ok, true);
  assert.equal(r.address, acct.address.toLowerCase());
  assert.ok(r.token && r.token.length > 10);
});

test("replayed nonce is REJECTED (single-use)", async () => {
  const nonce = await getNonce();
  const msg = siweMessage(acct.address, nonce);
  const sig = await acct.signMessage({ message: msg });
  assert.equal((await verify(msg, sig)).ok, true);          // first use consumes it
  assert.notEqual((await verify(msg, sig)).ok, true);       // replay rejected
});

test("unknown/forged nonce REJECTED", async () => {
  const msg = siweMessage(acct.address, "deadbeefdeadbeef");
  assert.notEqual((await verify(msg, await acct.signMessage({ message: msg }))).ok, true);
});

test("tampered address (signature mismatch) REJECTED", async () => {
  const nonce = await getNonce();
  const msg = siweMessage(acct.address, nonce);
  const sig = await acct.signMessage({ message: msg }); // signed for acct
  const other = privateKeyToAccount("0x" + "22".repeat(32));
  const tampered = msg.replace(acct.address, other.address);
  assert.notEqual((await verify(tampered, sig)).ok, true);
});

test("expired message REJECTED", async () => {
  const nonce = await getNonce();
  const msg = siweMessage(acct.address, nonce, { exp: new Date(Date.now() - 1000).toISOString() });
  assert.notEqual((await verify(msg, await acct.signMessage({ message: msg }))).ok, true);
});

test("untrusted domain REJECTED", async () => {
  const nonce = await getNonce();
  const msg = siweMessage(acct.address, nonce, { domain: "evil.example" });
  assert.notEqual((await verify(msg, await acct.signMessage({ message: msg }))).ok, true);
});

test("re-login works with a FRESH nonce (the live 'used nonce' bug was a cached /nonce)", async () => {
  const n1 = await getNonce(); const m1 = siweMessage(acct.address, n1);
  assert.equal((await verify(m1, await acct.signMessage({ message: m1 }))).ok, true); // first login
  const n2 = await getNonce(); const m2 = siweMessage(acct.address, n2);
  assert.equal((await verify(m2, await acct.signMessage({ message: m2 }))).ok, true); // log in again, fresh nonce
});

test("/nonce is uncacheable (Cache-Control: no-store) and unique each call", async () => {
  const r1 = await fetch(base + "/nonce");
  assert.match(r1.headers.get("cache-control") || "", /no-store/); // prevents the cached-nonce re-login bug
  const a = (await r1.json()).nonce, b = await getNonce();
  assert.ok(a && b && a !== b, "each /nonce is a fresh unique value");
});

test("bad signature REJECTED (sig doesn't match the message)", async () => {
  const nonce = await getNonce(); const msg = siweMessage(acct.address, nonce);
  const wrongSig = await acct.signMessage({ message: "some other message" });
  assert.notEqual((await verify(msg, wrongSig)).ok, true);
});

test("malformed verify (missing message/signature) -> not ok", async () => {
  const r = await (await fetch(base + "/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
  assert.notEqual(r.ok, true);
});

test("/nonce works WITH a query string (client cache-busts ?t=...)", async () => {
  const r = await (await fetch(base + "/nonce?t=123456")).json();
  assert.ok(r.ok && r.nonce, "query string must not break path matching");
});

test("health check responds ok", async () => {
  assert.equal((await (await fetch(base + "/health")).json()).ok, true);
});

test.after(() => server.close());
