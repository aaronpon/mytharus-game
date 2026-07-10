// Sign-In With Ethereum (SIWE / EIP-4361) auth: the player connects an EVM wallet and signs a
// nonce'd message; we verify the signature (viem), then issue the same HMAC session token the
// game server already trusts — now keyed by the lowercased wallet ADDRESS. Replaces AuthMe.
import http from "node:http";
import crypto from "node:crypto";
import { verifyMessage } from "viem";
import { sign, verify } from "./token.js";
import * as store from "./store.js"; // username lookup/set for the lobby (accounts live in the shared DB)

// Domains we accept in the SIWE message (anti-phishing: a malicious site signs for ITS own
// domain, which we reject). Both prod URLs + localhost for dev.
const ALLOWED_DOMAINS = new Set(
  (process.env.MYTHARUS_DOMAINS || "mytharus.com,www.mytharus.com,game.jailmine.co.uk,jailmine.co.uk,localhost").split(",").map((s) => s.trim()).filter(Boolean)
);
// Browser ORIGINS allowed to read auth responses. SECURITY: with `Access-Control-Allow-Origin: *`
// an attacker page could fetch a nonce and READ BACK the token after phishing a signature, taking
// over the account. We only echo ACAO for an allowlisted origin, so a cross-site page can't read the
// response — and we reject the request outright. Same-origin/native requests send no Origin (allowed);
// localhost is allowed for dev. Override in prod with MYTHARUS_ORIGINS.
const ALLOWED_ORIGINS = new Set(
  (process.env.MYTHARUS_ORIGINS || "https://mytharus.com,https://www.mytharus.com,https://jailmine.co.uk,https://game.jailmine.co.uk").split(",").map((s) => s.trim()).filter(Boolean)
);
function originAllowed(origin) {
  if (!origin) return true;                       // no Origin header: same-origin GET or a non-browser client
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try { const h = new URL(origin).hostname; if (h === "localhost" || h === "127.0.0.1") return true; } catch { /* malformed origin */ }
  return false;
}
// SIWE `domain` is the page's host INCLUDING any port (location.host), so local dev signs
// "localhost:8080". Accept a port only on loopback; real domains must match exactly.
function domainAllowed(domain) {
  if (!domain) return false;
  if (ALLOWED_DOMAINS.has(domain)) return true;
  const m = /^(localhost|127\.0\.0\.1):\d{1,5}$/.exec(domain);
  return !!m && ALLOWED_DOMAINS.has("localhost");
}
const NONCE_TTL = 5 * 60 * 1000; // 5 min
const nonces = new Map(); // nonce -> issuedAt (single-use, expiring)
function gcNonces() {
  const now = Date.now();
  if (nonces.size > 20000) for (const [n, t] of nonces) if (now - t > NONCE_TTL) nonces.delete(n);
}

// per-IP rate limit (verify is signature-bound so safe, but cap abuse / nonce spam)
const RL_WINDOW = 60_000, RL_MAX = 30;
const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  if (attempts.size > 5000) for (const [k, v] of attempts) if (now - v.ts > RL_WINDOW) attempts.delete(k);
  const rec = attempts.get(ip);
  if (!rec || now - rec.ts > RL_WINDOW) { attempts.set(ip, { count: 1, ts: now }); return false; }
  rec.count++;
  return rec.count > RL_MAX;
}
function clientIp(req) {
  const xff = String(req.headers["x-forwarded-for"] || "");
  return xff.split(",").pop().trim() || req.socket.remoteAddress || "?";
}
function cors(req, res) {
  const origin = req && req.headers && req.headers.origin;
  if (origin && originAllowed(origin)) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
  // NB: no ACAO for a disallowed/absent origin -> a cross-site attacker can't READ the response
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}
function send(req, res, code, obj) {
  cors(req, res);
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); // never cache: a cached /nonce = "used nonce" on the next login
  res.end(JSON.stringify(obj));
}

// Parse the EIP-4361 fields we security-check. (viem verifyMessage proves the SIGNATURE binds the
// address+message; we additionally bind domain + nonce + expiry from the message text.)
function parseSiwe(message) {
  const m = String(message || "");
  return {
    domain: (m.match(/^([^\s]+) wants you to sign in/) || [])[1],
    addr: (m.match(/\n(0x[a-fA-F0-9]{40})\n/) || [])[1],
    nonce: (m.match(/\nNonce: (\S+)/) || [])[1],
    exp: (m.match(/\nExpiration Time: (\S+)/) || [])[1],
  };
}

export function createAuthServer() {
  return http.createServer((req, res) => {
    const path = (req.url || "").split("?")[0].replace(/\/+$/, "") || "/"; // strip query (the client cache-busts /nonce?t=...)
    if (req.method === "OPTIONS") { cors(req, res); res.writeHead(204); res.end(); return; }
    if (path === "/health") return send(req, res, 200, { ok: true });

    // SECURITY: reject any browser request whose Origin isn't ours (blocks the cross-site phishing
    // flow at the source — the attacker can neither fetch a usable nonce nor POST a verify).
    if (req.headers.origin && !originAllowed(req.headers.origin)) return send(req, res, 403, { ok: false, error: "Forbidden origin" });

    // validate a REMEMBERED session token — the lobby calls this at wallet-connect time so a dead
    // session (expired, or signed with a pre-restart secret) lands on the login screen instead of
    // joining the game as a guest. Signature-checked server-side; the client can only read expiry.
    // No login rate-limit: it's one cheap HMAC and mustn't eat the caller's sign-in budget.
    if (req.method === "POST" && path === "/session") {
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 4000) req.destroy(); });
      req.on("end", async () => {
        try {
          const { token } = JSON.parse(body || "{}");
          const addr = verify(String(token || ""));
          if (!addr) return send(req, res, 200, { ok: false, error: "Invalid session" });
          let username = null;
          try { username = (await store.getAccount(addr)).inv.username || null; } catch { /* optional */ }
          return send(req, res, 200, { ok: true, address: addr, username });
        } catch { return send(req, res, 400, { ok: false, error: "Bad request" }); }
      });
      return;
    }

    // set the display name from the LOBBY (first login, before any game join). Token-authenticated;
    // refused while the account has a live world seat (the in-game set_username path owns it then,
    // and a direct DB write would be clobbered by that world's write-behind).
    if (req.method === "POST" && path === "/username") {
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 4000) req.destroy(); });
      req.on("end", async () => {
        try {
          const { token, name } = JSON.parse(body || "{}");
          const addr = verify(String(token || ""));
          if (!addr) return send(req, res, 401, { ok: false, error: "Invalid session" });
          const seat = await store.getWorldSession(addr).catch(() => null);
          if (seat && Date.now() - seat.seen < 45000) return send(req, res, 409, { ok: false, error: "You're in-game — set your name there" });
          const r = await store.setUsername(addr, String(name || ""));
          if (!r.ok) return send(req, res, 200, r);
          const acct = await store.getAccount(addr);
          acct.inv.username = r.name;
          await store.saveAccount(addr, acct.coins, acct.inv);
          return send(req, res, 200, { ok: true, name: r.name });
        } catch { return send(req, res, 400, { ok: false, error: "Bad request" }); }
      });
      return;
    }

    // issue a single-use nonce for a sign-in attempt
    if (path === "/nonce") {
      if (rateLimited(clientIp(req))) return send(req, res, 429, { ok: false, error: "Too many attempts — wait a minute" });
      gcNonces();
      const nonce = crypto.randomBytes(16).toString("hex");
      nonces.set(nonce, Date.now());
      return send(req, res, 200, { ok: true, nonce });
    }

    // verify a signed SIWE message -> issue the address-keyed session token
    if (req.method === "POST" && path === "/verify") {
      if (rateLimited(clientIp(req))) return send(req, res, 429, { ok: false, error: "Too many attempts — wait a minute" });
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 8000) req.destroy(); });
      req.on("end", async () => {
        try {
          const { message, signature } = JSON.parse(body || "{}");
          const { domain, addr, nonce, exp } = parseSiwe(message);
          if (!addr || !nonce || !signature || !message) return send(req, res, 400, { ok: false, error: "Bad request" });
          if (!domainAllowed(domain)) return send(req, res, 401, { ok: false, error: "Untrusted domain" });
          if (!exp) return send(req, res, 401, { ok: false, error: "Message must set an expiration" }); // SECURITY: require message-level expiry (don't rely only on the nonce TTL)
          if (Date.now() > Date.parse(exp)) return send(req, res, 401, { ok: false, error: "Message expired" });
          const issued = nonces.get(nonce);
          if (issued === undefined) return send(req, res, 401, { ok: false, error: "Invalid or used nonce" }); // replay/forgery guard
          if (Date.now() - issued > NONCE_TTL) { nonces.delete(nonce); return send(req, res, 401, { ok: false, error: "Nonce expired" }); }
          // the signature must recover to the address claimed in the message (viem; never trust a separate client address)
          const valid = await verifyMessage({ address: addr, message, signature });
          if (!valid) return send(req, res, 401, { ok: false, error: "Bad signature" });
          nonces.delete(nonce); // single-use: consume only on success (a captured message can't be replayed)
          const a = String(addr).toLowerCase();
          let username = null;
          try { username = (await store.getAccount(a)).inv.username || null; } catch { /* greet by address */ }
          return send(req, res, 200, { ok: true, address: a, token: sign(a), username });
        } catch {
          return send(req, res, 400, { ok: false, error: "Verification failed" });
        }
      });
      return;
    }
    send(req, res, 404, { ok: false, error: "Not found" });
  });
}
