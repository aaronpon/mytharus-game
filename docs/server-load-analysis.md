# Mytharus server — load & state-write analysis (senior review)

> 2026-06-27. Grounded in the current server (Colyseus + node:sqlite). TL;DR: the
> architecture is genuinely well-built for its scale; there is ONE real over-write
> (per-action account persistence) that's a cheap, high-value fix.

## Verdict
We can comfortably handle **dozens** of concurrent players today, and **low hundreds**
on a decent box once we debounce account writes. We are NOT writing too much *network*
state (that's well optimized) — but we ARE writing too much *DB* state: the full account
inventory is persisted on **every** economy action. That's the one thing to fix; everything
else is sound. Real concurrency right now is tiny, so this is future-proofing, not firefighting.

## What's already well-optimized (don't touch)
- **Dead-reckoning movement.** The Player schema stores an ANCHOR (`x,y,vx,vy,mt`), not a
  per-tick position. Clients + server extrapolate; the server only broadcasts on a NEW
  move-intent. This kills the single biggest bandwidth sink in a realtime game (per-tick
  position spam). Excellent.
- **Patch 20 Hz / sim 15 Hz** (`setPatchRate(50)`, `setSimulationInterval(…,66)`) — Colyseus
  sends DELTAS only. Reasonable rates, not excessive.
- **Mob sim guards.** `updateMobs` early-returns when no players are outdoors and skips mobs
  far from any player — CPU scales with active players, not total mobs.
- **Per-client econ snapshots.** Your inventory is sent only to YOU (not in the shared
  schema), so the broadcast state stays tiny and other players never receive your inv.
- **Market + Exchange DB writes are DEBOUNCED** (`scheduleMarketSync`/`scheduleExchangeSync`,
  250 ms → ≤4 writes/sec regardless of trade spam). This is exactly the right pattern.
- **Write-behind account saves** through a per-account lock (race-safe), now on **WAL**
  (better concurrency + crash-safety). In-memory account = source of truth; disk is behind it.
- Depletion swept every 30 s (not per-tick); tombstones expire on a timer.

## The one real problem: per-action account writes
`persistAcct()` → `store.saveAccount(key, coins, inv)` is called on **every** economy action
(gather, sell, buy, plant, harvest, bury, drink, equip, …). Each call **serializes and writes
the ENTIRE `inv` JSON blob** (items, seeds, produce, fish, bank, skills, crops, slotOrder, …).

Why it matters:
- An active player gathers/acts roughly **once per second** → ~1 full-inventory write/sec/player.
- The blob only grows (more items, planted crops, bank, skills) → bigger writes over time.
- At dozens of players SQLite+WAL absorbs it fine. At low **hundreds** of *active* players it
  becomes the dominant CPU (JSON.stringify) + disk cost and the first thing to fall over.

It contrasts with the market/exchange paths, which we already (correctly) debounce — the
account path just never got the same treatment.

### Fix (high value, low risk): debounce/coalesce account persistence
Mark an account **dirty** on mutation and flush on a timer (~1–2 s) + on leave/map-switch,
instead of writing per action. The in-memory account is already authoritative and the econ
snapshot to the client is still immediate, so gameplay/anti-cheat are unchanged — only the
DISK write is deferred. Worst case on a hard crash = ≤1–2 s of an online player's progress.
Expected effect: **~10–50× fewer account writes** for active players.

Sketch:
```
const dirty = new Set();
function markDirty(key){ dirty.add(key); }              // call where persistAcct is called now
setInterval(() => { for (const k of dirty){ const a = ACCTS.get(k)?.acct; if(a) persistAcct(k,a); } dirty.clear(); }, 1500);
// keep an IMMEDIATE persistAcct on leave / map-switch / shutdown (don't lose a departing player)
```

## Secondary / optional
- **Delta econ snapshots.** We send the full `inv` to the client on every action; a
  changed-fields-only snapshot is leaner on the wire at scale. Minor — do later if needed.
- **Crops live in the account blob.** Many simultaneous crops = a bigger inv write each time
  (compounds the issue above; the debounce fixes the write side). Fine as-is.
- **Snapshot/persist cadence for buffs.** Potion buffs (`strengthUntil`/`regenUntil`) are
  in-memory only (reset on restart) — intentional for short consumables; no write cost (good).

## Scaling path (when concurrency actually grows)
Already architected for it (don't pre-build):
1. **Now → low hundreds:** single process + SQLite(WAL) + the account-write debounce. Enough.
2. **Hundreds → thousands:** SQLite → **Postgres** (store.js is the single async boundary — a
   one-file swap), cross-process session lock + presence via **Redis** (replace the in-memory
   ACCTS evict-on-rejoin), market as DB transactions, multiple Colyseus processes behind the
   existing room/`filterBy` model. The plan is in the security-mandate notes; nothing blocks it.

## Recommended action order
1. **Debounce account persistence** (the only real over-write; ~1 hr, big win, low risk).
2. Add lightweight metrics: writes/sec, slow-write log, players-per-room — so we SEE the ceiling.
3. Defer Postgres/Redis/multi-process until metrics show we're approaching the single-box limit.

Net: the server is in good shape. One focused change (debounced account writes) takes us from
"fine for dozens" to "fine for hundreds," and the scale-out path beyond that is already clear.
