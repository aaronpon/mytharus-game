// Signed session tokens that bind an authenticated account to the WS connection.
// The auth server issues a token on login/register; the game server verifies it on
// join, so a client can't impersonate another account by just claiming a name.
import crypto from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// default: data/secret NEXT TO THIS MODULE — never a hardcoded host path. The old
// /home/ec2-user default silently failed on any other box, which meant an EPHEMERAL
// secret per boot: every restart invalidated every player's session token.
const SECRET_FILE = process.env.MYTHARUS_SECRET_FILE || join(dirname(fileURLToPath(import.meta.url)), "data", "secret");
const TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

function loadSecret() {
  if (process.env.MYTHARUS_TOKEN_SECRET) return process.env.MYTHARUS_TOKEN_SECRET; // explicit operator override
  // require a real secret: an empty/truncated file (disk-full, botched deploy) must NOT
  // become the key "" — that would make every token forgeable. Fall through to regen.
  try { const s = readFileSync(SECRET_FILE, "utf8").trim(); if (s.length >= 32) return s; } catch { /* generate below */ }
  const s = crypto.randomBytes(32).toString("hex");
  try { mkdirSync(dirname(SECRET_FILE), { recursive: true }); writeFileSync(SECRET_FILE, s, { mode: 0o600 }); } catch { /* ephemeral */ }
  return s;
}
const SECRET = loadSecret();
const b64 = (s) => Buffer.from(s).toString("base64url");

export function sign(name) {
  const payload = `${String(name).toLowerCase()}.${Date.now() + TTL_MS}`;
  const sig = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
  return `${b64(payload)}.${sig}`;
}

export function verify(token) {
  try {
    const [p, sig] = String(token).split(".");
    if (!p || !sig) return null;
    const payload = Buffer.from(p, "base64url").toString("utf8");
    const expect = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
    const a = Buffer.from(sig), b = Buffer.from(expect);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const idx = payload.lastIndexOf(".");
    const name = payload.slice(0, idx), exp = Number(payload.slice(idx + 1));
    if (!name || !(Date.now() < exp)) return null;
    return name;
  } catch { return null; }
}
