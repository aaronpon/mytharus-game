# Mytharus — production-readiness & security assessment

> 2026-06-27. Senior game-dev + security review of the live build (Colyseus + node:sqlite,
> served at game.jailmine.co.uk). Grounded in the code, not aspirational.

## Verdict
**Soft-launch / public BETA: YES.** The core is server-authoritative, tested, backed-up, the
economy is hardened, auth is sound. Safe to put real players on it.
**Hard production / monetisation / crypto: NOT YET.** Gaps below — chiefly edge protection
(DDoS/WAF), monitoring, anti-bot, legal, and (for the Bond) a professional chain audit.

## What's solid (production-grade)
- **Server-authoritative economy.** Every value action is a validated server intent; the Grand
  Exchange has a conservation invariant + a 200-op randomised stress test + exploit tests
  (NaN/Infinity/negative/oversized, double-refund, self-trade). Coins-as-items, Bond, admin mint
  (gated + per-call/per-window capped + append-only audit). Client can't fabricate value.
- **Auth.** Login verifies against AuthMe (Minecraft) creds, then issues an **HMAC-SHA256** token
  with a **strong 32-byte secret** persisted at `server/data/secret` (mode 0600, gitignored — NOT
  forgeable) + a 12h TTL. Admin is a **server-side allowlist** (`MYTHARUS_ADMINS`, checked against the
  authenticated key — non-spoofable; capabilities are silent to non-admins).
- **Rate-limiting.** Per-client message flood window; gather 1/sec; attack 450ms + PvP 0.45s
  cooldowns; GE per-item buy limits (anti-corner). Mob spawns/moves now respect buildings.
- **Data.** SQLite + **WAL**; `store._reset()` throws on a non-/tmp DB (prod-wipe guard, added after
  a test wiped prod); **auto-backups every 3h** (systemd timer, keep 24); the map is baked into git
  + loaded fresh from the server (no stale per-origin cache).
- **XSS.** Strict CSP (`script-src 'self'`, restricted `connect-src`, `object-src 'none'`).
- **Transport.** HTTPS (Let's Encrypt) on both vhosts; WS proxied via Apache. Secrets not in git.
- **Tests.** 156 server tests (node --test) + headless e2e suites. Online-only (no offline-cheat surface).

## What's missing for production
1. **Monitoring / alerting** — no metrics, error tracking, or uptime alerting. You'd be blind to an
   outage or attack. (Add: process metrics, a Sentry-style error sink, an uptime ping + alert.)
2. **Edge protection** — no CDN/WAF/DDoS mitigation. One Apache + one Colyseus process directly
   exposed; a flood takes it down. (Add: Cloudflare/WAF in front; per-IP connection caps.)
3. **Anti-bot** — cooldowns cap the *rate* but there's no proof-of-human; bots can grind / RMT-farm.
4. **Scale / HA** — single process, single SQLite, no failover. Fine for dozens–low-hundreds
   concurrent (see docs/server-load-analysis.md); the Postgres+Redis+multi-process path is designed
   but unbuilt. No standby/failover.
5. **Balance** — the XP curve at the current 0.4 xp/HP is ~1.08M wolf-kills to L99 (brutal); retune
   via `server/balance.js`.
6. **Legal** — ToS, privacy policy, age-gating. **Required** before a public/monetised launch.
7. **Bond / crypto** — NOT built. Mainnet is correctly **BLOCKED** on a professional
   smart-contract/bridge audit + KYC/legal (see docs/grand-exchange-bond-plan.md).

## Security loopholes (honest, prioritised)
- **MEDIUM — AuthMe password hashing is SHA256** (`sha256(sha256(pw)+salt)`, a fast hash). If the
  AuthMe DB ever leaks, passwords are GPU-brute-forceable. Mitigate: protect that DB hard; migrate
  new accounts to bcrypt/argon2; consider a native Mytharus auth.
- **MEDIUM — no edge rate-limit / DDoS / anti-bot.** WS + HTTP are directly reachable. A flood DoSes
  the single box; bots can farm. Mitigate: Cloudflare/WAF, per-IP limits, connection throttles.
- **MEDIUM — single point of failure + no monitoring.** One host carries the game server, the SQLite
  DB, the token secret, the AuthMe DB, and the Vertex key. A host compromise = total. Harden SSH,
  least-privilege the files (the secret is already 0600), and add monitoring + offsite backups.
- **LOW — chat sanitisation** relies on the CSP. The CSP neutralises injected scripts, but also
  sanitise/escape chat server-side as defence-in-depth.
- **FUTURE (when built) — the Bond bridge is the #1 risk.** Custodial signer isolation, idempotent
  deposit/withdraw, reconciliation w/ auto-pause, multisig on the mint, and a professional audit are
  all mandatory before any mainnet value flows. Not live yet — good.

## Recommended path to a hard launch
1. Put **Cloudflare** (or a WAF) in front — instant DDoS/edge rate-limiting + caching.
2. Add **monitoring + alerting** (uptime, error rate, writes/sec) and **offsite backups**.
3. **Anti-bot** (at least per-IP account/connection limits; a captcha on signup).
4. **Tune the balance** (the XP curve) and finish the cosmetic polish.
5. **Legal**: ToS + privacy + age-gating.
6. Only then consider the **crypto Bond** track — and only behind a professional audit + legal/KYC.

Bottom line: this is a genuinely well-architected hobby/indie build — the hard part (server-authoritative,
tested, anti-dupe economy) is done right. The remaining work is operational hardening (edge, monitoring,
anti-bot), legal, and the deliberately-deferred crypto track — not core rewrites.
