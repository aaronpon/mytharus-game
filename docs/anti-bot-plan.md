# Mytharus — anti-bot plan (layered defence)

> 2026-06-27. Tailored to Mytharus: a Colyseus browser game, AuthMe login, server-authoritative
> economy, with a future on-chain Bond that will sharply raise the bot incentive. No single trick
> stops botting — the 2025 consensus is a LAYERED defence: edge + server-side behaviour + friction
> on the suspicious + reduce the payoff. Mytharus's server-authority is a big head start.

## Why we're already ahead
The economy is **server-authoritative**, so a bot can't dupe or fabricate value — it can only GRIND
at the cooldown rate. That also means every bot advantage shows up as an **observable server-side
action** = a ground-truth dataset that's tamper-proof (the bot can't hide it client-side). Behavioural
detection on the server is the strongest, hardest-to-evade method, and we're positioned for it.

## Layer 1 — Edge: Cloudflare (highest ROI, ~hours)
Put Cloudflare in front of game.jailmine.co.uk. This ALSO closes the DDoS/WAF gap from the
prod-readiness review. Gives us:
- **Turnstile** — free, invisible CAPTCHA-alternative on signup/login: confirms a real browser with
  no puzzle friction for humans, blocks naive headless bots.
- **Bot Management / "bot score"** — behavioural + JS-signal scoring at the edge, blocks bad bots
  without challenging real users.
- **Per-IP rate-limiting + connection caps** on the WS/HTTP endpoints.
This catches the bulk of low-effort bots and protects availability in one move.

## Layer 2 — Server-side behavioural detection (the core)
Bots betray themselves through timing + repetition. Compute a per-account **bot score** from
server-observed actions (we already see them all):
- **Timing variance** — humans are jittery; bots act at near-constant intervals or sit exactly at the
  1/sec gather cap / 450ms attack cap continuously. Low inter-action variance = suspicious.
- **Session length / 24-7 activity** — multi-hour unbroken play, no idle, login-at-fixed-times.
- **Path/loop repetition** — identical movement loops, gather the same nodes in the same order.
- **Velocity outliers** — gather/kill/coin rates that are statistical outliers vs the player
  population (z-score). 
- **IP/account clustering** (the GTA playbook): many accounts per IP, datacenter/VPS IP ranges
  (bots rarely run on residential), shared device fingerprints → flag alt/bot farms.
Log the score; don't auto-ban on it (false positives) — use it to TRIGGER friction (Layer 3) and to
queue accounts for review.

## Layer 3 — Friction on the suspicious only (not everyone)
- Fire a **Turnstile / proof-of-work challenge** when an account's bot score is high, periodically,
  or before a sensitive action (a large GE trade, later a withdrawal). Humans almost never see it;
  bots hit a wall.
- **New-account / trust gating** (extend the NewbieGuard idea): fresh accounts get lower caps and
  can't make big trades until they age + clear a challenge. Raises the cost of disposable bot accounts.

## Layer 4 — Make grinding script-resistant
- **Randomise gather mechanics** — vary node positions/timing, or a tiny skill-check (tap the moving
  target) to gather. Breaks fixed-coordinate macros. (Use sparingly — it adds human friction too.)
- **Honeypots** — invisible trap tiles/actions a human never triggers but a blind script does → instant flag.

## Layer 5 — Response (when confident)
- **Shadowban first** — the bot keeps "playing" but its gains silently don't count / it's isolated.
  It doesn't tip off the operator to adapt, and it wastes their compute. Then escalate to
  account/IP/fingerprint bans.

## Layer 6 — Reduce the PAYOFF (most important for the crypto era)
- Server-authority (done) means the only payoff is grindable currency → **RMT** (real-money trading).
- The **on-chain Bond is the bot magnet** (real $). KEEP it gated until Layers 1-3 are solid; when it
  ships, add **daily withdrawal caps**, the existing **bond-mint caps**, and **KYC on withdrawal**.
- **Soft caps / diminishing returns** on grinding so 24/7 farming yields less per hour.

## Recommended order
1. **Cloudflare (Turnstile + Bot Management + rate-limit)** — biggest impact, also fixes DDoS. Do first.
2. **Server-side bot-score** (timing variance, session, rate-at-cap, velocity z-score, IP clustering) — log + flag.
3. **Turnstile challenge on flagged accounts + new-account trust gating.**
4. **Shadowban** pipeline for confirmed bots.
5. Keep **crypto gated** until 1-3 are solid; cap + KYC withdrawals when it ships.

Net: Cloudflare + a server-side bot-score (cheap to start, leverages our server-authority) covers most
of it; the rest is incremental. The real urgency is doing 1-3 BEFORE the Bond goes live, because that's
when botting becomes financially worth automating.
