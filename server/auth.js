// Temporary login: authenticate against the JailMine AuthMe (Minecraft) accounts
// so existing players can onboard. Read-only against AuthMe's SQLite DB. This is a
// stop-gap that will be replaced by crypto-wallet auth later.
import http from "node:http";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { sign } from "./token.js";

const DB_PATH = process.env.AUTHME_DB || "/home/ec2-user/authlobby/plugins/AuthMe/authme.db";
let db = null;
function getDb() { if (!db) db = new DatabaseSync(DB_PATH, { readOnly: true }); return db; }
// separate read-write handle for registration (login stays read-only)
let wdb = null;
function getWriteDb() {
  if (!wdb) { wdb = new DatabaseSync(DB_PATH); wdb.exec("PRAGMA busy_timeout = 4000;"); }
  return wdb;
}

// build an AuthMe-format password hash: $SHA$<salt>$<sha256(sha256(pw)+salt)>
function hashAuthme(password) {
  const salt = crypto.randomBytes(8).toString("hex");
  const inner = crypto.createHash("sha256").update(String(password), "utf8").digest("hex");
  const outer = crypto.createHash("sha256").update(inner + salt, "utf8").digest("hex");
  return `$SHA$${salt}$${outer}`;
}
const USERNAME_RE = /^[a-zA-Z0-9_]{3,16}$/;

// AuthMe SHA256: stored = "$SHA$<salt>$<hash>", hash = sha256(sha256(pw)+salt)
function verifyAuthme(password, stored) {
  const parts = String(stored || "").split("$"); // ['', 'SHA', salt, hash]
  if (parts.length !== 4 || parts[1] !== "SHA") return false;
  const inner = crypto.createHash("sha256").update(String(password), "utf8").digest("hex");
  const outer = crypto.createHash("sha256").update(inner + parts[2], "utf8").digest("hex");
  const a = Buffer.from(outer), b = Buffer.from(parts[3]);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
}

// per-IP rate limit so the login can't be used to brute-force AuthMe passwords
const RL_WINDOW = 60_000, RL_MAX = 8;
const MAX_ACCOUNTS_PER_NETWORK = 8; // accounts allowed to register from one IP (anti-alt gate; raised from 1)
const attempts = new Map(); // ip -> { count, ts }
function rateLimited(ip) {
  const now = Date.now();
  if (attempts.size > 5000) for (const [k, v] of attempts) if (now - v.ts > RL_WINDOW) attempts.delete(k);
  const rec = attempts.get(ip);
  if (!rec || now - rec.ts > RL_WINDOW) { attempts.set(ip, { count: 1, ts: now }); return false; }
  rec.count++;
  return rec.count > RL_MAX;
}
function clientIp(req) {
  // Apache appends the real client IP as the LAST X-Forwarded-For entry, so use the
  // last value — a client-supplied (spoofed) XFF only adds earlier, ignored entries.
  const xff = String(req.headers["x-forwarded-for"] || "");
  const last = xff.split(",").pop().trim();
  return last || req.socket.remoteAddress || "?";
}
function send(res, code, obj) {
  cors(res);
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

export function createAuthServer() {
  return http.createServer((req, res) => {
    const path = (req.url || "").replace(/\/+$/, "") || "/";
    if (req.method === "OPTIONS") { cors(res); res.writeHead(204); res.end(); return; }
    if (path === "/health") return send(res, 200, { ok: true });
    if (req.method === "POST" && path === "/login") {
      if (rateLimited(clientIp(req))) return send(res, 429, { ok: false, error: "Too many attempts — wait a minute" });
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 4000) req.destroy(); });
      req.on("end", () => {
        try {
          const { username, password } = JSON.parse(body || "{}");
          const u = String(username || "").trim().toLowerCase();
          if (!u || !password) return send(res, 400, { ok: false, error: "Username and password required" });
          const row = getDb().prepare("select realname, password from authme where username = ?").get(u);
          if (!row || !verifyAuthme(String(password), row.password)) {
            return send(res, 401, { ok: false, error: "Wrong username or password" });
          }
          attempts.delete(clientIp(req)); // successful login clears the counter
          return send(res, 200, { ok: true, name: row.realname || username, token: sign(u) });
        } catch {
          return send(res, 400, { ok: false, error: "Bad request" });
        }
      });
      return;
    }
    if (req.method === "POST" && path === "/register") {
      const ip = clientIp(req);
      if (rateLimited(ip)) return send(res, 429, { ok: false, error: "Too many attempts — wait a minute" });
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 4000) req.destroy(); });
      req.on("end", () => {
        try {
          const { username, password } = JSON.parse(body || "{}");
          const name = String(username || "").trim();
          if (!USERNAME_RE.test(name)) return send(res, 400, { ok: false, error: "Username must be 3–16 letters, numbers or _" });
          if (String(password || "").length < 4) return send(res, 400, { ok: false, error: "Password must be at least 4 characters" });
          const dbw = getWriteDb();
          const lower = name.toLowerCase();
          if (dbw.prepare("SELECT 1 FROM authme WHERE username = ?").get(lower)) {
            return send(res, 409, { ok: false, error: "That username is taken" });
          }
          const regCount = dbw.prepare("SELECT COUNT(*) AS n FROM authme WHERE regip = ?").get(ip).n;
          if (regCount >= MAX_ACCOUNTS_PER_NETWORK) {
            return send(res, 403, { ok: false, error: `This network has reached its account limit (${MAX_ACCOUNTS_PER_NETWORK})` });
          }
          dbw.prepare(
            "INSERT INTO authme (username, realname, password, regip, regdate, world, x, y, z, isLogged, hasSession) " +
            "VALUES (?, ?, ?, ?, ?, 'world', 0, 0, 0, 0, 0)"
          ).run(lower, name, hashAuthme(String(password)), ip, Date.now());
          return send(res, 200, { ok: true, name, token: sign(lower) });
        } catch (e) {
          return send(res, 400, { ok: false, error: "Registration failed — try again" });
        }
      });
      return;
    }
    send(res, 404, { ok: false, error: "Not found" });
  });
}
