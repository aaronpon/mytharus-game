# Mytharus Grand Exchange + Bond (ERC-20 bridge) — Research & Execution Plan

> Status: PLAN / for review. Author: TheFlippist. Date: 2026-06-26.
> Scope: turn the player marketplace into a RuneScape-style Grand Exchange, and add a
> **Bond** item that bridges to a project-issued **ERC-20 token**. Security is the primary lens.

---

## 0. Executive summary

Two features, sequenced so the risky (crypto) part rides on a proven foundation:

1. **Grand Exchange (GE):** replace the current direct-listing marketplace with an
   order-matching exchange — buy/sell offers with limit prices, an automatic matching
   engine, per-item price discovery + history, buy limits, partial fills, and a
   collection box. 100% server-authoritative (we already escrow items server-side, so
   this is an extension, not a rewrite).

2. **Bond:** an in-game item that is the ONLY bridge between the game economy and an
   on-chain ERC-20 token we issue. Players deposit the token → receive Bonds; trade
   Bonds on the GE for coins/items; redeem Bonds → withdraw the token. The Bond is a
   **trust boundary**: in-game value is server-authoritative, on-chain value is
   contract-authoritative, and the bridge is the single, heavily-guarded crossing.

**Hard truth up front:** the moment real, cash-convertible value enters, this stops being
a game-balance problem and becomes a **custody + smart-contract + regulatory** problem.
Two things are NON-NEGOTIABLE before any mainnet/real-value launch: (a) a professional
third-party smart-contract + bridge audit, and (b) legal review for money-transmission /
securities / gambling exposure in our operating jurisdiction. This plan covers the
technical architecture and de-risks everything we can in-house; it does not replace (a) or (b).

---

## 1. Goals & non-goals

**Goals**
- A GE that gives fair price discovery and liquidity for in-game items.
- A Bond that lets players move value in/out of a token we control, safely.
- Keep the existing cheat-proof, server-authoritative economy intact and extend it.
- Make every value-moving action auditable and reversible-by-policy where possible.

**Non-goals (initially)**
- Decentralised/non-custodial trading of items on-chain (items stay off-chain/in-DB).
- An AMM/DeFi liquidity pool for the token (out of scope; the GE is an order book for
  in-game goods, NOT a token DEX).
- Anonymous, unlimited cash-out (KYC/limits gate large withdrawals).

---

## 2. Current foundation (what we already have — reuse it)

From the server-authoritative work already shipped:
- `server/economy.js` — pure, tested functions over `{coins, inv}`; the ONLY place value changes.
- `server/market.js` + room intents `market_list/buy/cancel/query` — already **escrows items
  server-side** (`econ.take` on list, `give` on buy/cancel) and conserves coins. The
  "list items you don't own / cancel-dupe" exploit is already closed.
- Coins are server-authoritative (carried `acct.coins` + `inv.bankCoins`), with a
  death-drop model. (See `mytharus-security-mandate` memory.)
- Hardening already in place: HMAC token auth (secret off-git, 0600), anti-teleport
  move clamp, per-account shared object + evict-on-rejoin (no dupe), flood/rate guards,
  parameterized SQL, TLS/WSS, Colyseus bound to 127.0.0.1, debounced persistence,
  `withAccountLock` serialised read-modify-write, `store.js` as the single DB boundary.

**Implication:** the GE is a natural extension of `market.js`. The Bond's *in-game* side is
just another server-authoritative item. The genuinely new surface is the **on-chain bridge**.

---

## 3. PART A — Grand Exchange

### 3.1 Research: how the RuneScape GE works (the model we're adapting)
- **Offers, not listings.** Players post a BUY offer (item, qty, max price) or a SELL
  offer (item, qty, min price). No "browse a fixed stall" — the engine matches.
- **Matching = price-time priority.** A buy offer fills against the lowest-priced
  compatible sell first (and vice versa); ties broken by who posted first.
- **Price improvement to the buyer.** If a buy@100 matches a sell@90, the trade clears
  at the resting/older offer's price and the buyer is refunded the difference. (We can
  choose: clear at resting price (RS-like, buyer-friendly) or midpoint. Recommend resting price.)
- **Escrow up front.** Posting a buy escrows `qty × maxPrice` coins; posting a sell
  escrows the items. Cancelling refunds the unmatched remainder.
- **Partial fills.** Offers fill over time as counterparties appear; remainder stays live.
- **Collection box.** Filled goods + coin change land in a per-player collection box you
  claim later (decouples settlement from being online/at the GE).
- **Buy limits.** Per-item caps per rolling window (RS = every 4h) to stop one whale
  cornering an item. Essential anti-manipulation.
- **Guide price + history.** A rolling median of recent trades is shown as the "guide";
  prevents wildly mispriced panic trades and powers charts.

### 3.2 Mytharus GE design

**Data model (server-authoritative, persisted via `store.js`):**
- `orders` table/registry: `{id, account, side(buy|sell), item, qtyTotal, qtyRemaining,
  limitPrice, escrowCoins|escrowItems, status(open|partial|filled|cancelled), createdAt}`.
- `order_book` index per item: sorted heaps — sells ascending by price (then time), buys
  descending by price (then time). Kept in memory, rebuilt from DB on boot.
- `collection_box` per account: `{coins, items{...}}` awaiting claim.
- `trade_log`: every fill `{buyOrder, sellOrder, item, qty, price, at}` (audit + price history).
- `price_guide` per item: rolling median/last-N from `trade_log`.
- `buy_limit` per (account,item): qty bought in the current window.

**Matching engine (server-side, deterministic):**
1. On a new/edited offer, repeatedly match the best opposing order while prices cross
   (`buy.limit ≥ sell.limit`).
2. Fill `min(remaining)` at the **resting order's price**; refund the buyer any
   `(buy.limit − clearPrice) × qty` to their collection box.
3. Move items → buyer's collection box, coins → seller's collection box.
4. Decrement `qtyRemaining`; close orders that reach 0; persist; emit a `ge` snapshot.
5. Enforce the buyer's window buy-limit before accepting the fill.

**Intents (replace/extend `market_*`):** `ge_offer{side,item,qty,price}`,
`ge_cancel{id}`, `ge_collect{}`, `ge_query{item}` (book + guide + history), `ge_mine{}`.
All validated: ownership, funds, qty/price clamps (positive ints, sane caps), per-item
buy-limit, rate-limit, auth. **No client-supplied prices/quantities are ever trusted** —
the server recomputes escrow and clears.

**UI:** evolve the existing Market panel into a GE: per-item search → order book depth +
guide price + a small price chart, "Buy offer" / "Sell offer" forms with qty+price,
"My offers" (with cancel), and a Collection Box badge. Mobile-first (consistent with the
recent inventory/bank work).

**Migration:** keep `market.js` listings working during rollout; add the GE alongside,
then migrate open listings into sell offers and retire the old path. The item-escrow
model carries over directly.

### 3.3 GE security & anti-manipulation (no crypto yet — pure in-game)
- **Server-authoritative everything** (already our standard). Escrow on offer; settle on match.
- **Integer-only coins/qty**, overflow/negative/NaN guards (reuse the `clampInt` discipline
  from the coins work), conservation invariant tests (coins+items in == out).
- **Buy limits** per item/window — the core anti-cornering control.
- **Wash-trade / self-trade detection:** reject or ignore matches where buyer == seller
  (same account or linked accounts by IP/device — we already group by IP in other tooling);
  flag rapid round-trips that move the guide price. Wash trading matters MORE once Bonds
  carry real value (price manip → cash-out).
- **Rate limits** on offer spam (the global 60 msg/s guard + a per-action GE throttle).
- **Price sanity bands:** optional clamp of offers to e.g. ±X% of the guide to blunt
  fat-finger and pump attempts (configurable; loosen for thin markets).
- **Full `trade_log` audit trail** — every fill recorded for forensics + dispute handling.
- **Tests:** extend `marketplace.test.js`/`exploit.test.js` with GE matching, partial
  fills, escrow refunds, buy-limit enforcement, self-trade rejection, and the conservation
  invariant under concurrency (via `withAccountLock`).

---

## 4. PART B — Bond + ERC-20 token (the high-stakes part)

### 4.1 Research: how RS Bonds work (the model)
- A Bond is bought with **real money** from Jagex, becomes a **tradeable in-game item**,
  and is consumed for membership/benefits. Crucially: once in-game it trades on the GE for
  gold, giving a sanctioned gold↔real-money bridge **without** the studio handling player
  cash-outs (you can buy in with cash, but the value only flows OUT as membership, not back
  to fiat). That asymmetry is a big part of why it's legally/operationally palatable.
- **Our twist:** our Bond bridges to an ERC-20 we issue, and we (may) allow withdrawal back
  to the token — i.e., a **two-way** bridge. Two-way + cash-convertible is where the real
  risk lives, so we design it carefully and gate it.

### 4.2 Token design (ERC-20)
- **Standard, minimal, audited base.** Use OpenZeppelin ERC-20; avoid clever custom logic.
  Decide: fixed supply vs mint/burn-on-bridge. Recommend **fixed max supply** with the
  bridge moving existing tokens (not minting on deposit) → no infinite-mint bug class.
- **No rebase / fee-on-transfer / hooks** (they break bridges and invite exploits).
- **Ownership/admin minimised:** if any admin functions exist (pause, blocklist for
  sanctions), put them behind a **multisig** (e.g. Safe) + timelock; prefer renouncing mint.
- **Chain choice (OPEN — see §7):** the message says **ERC-20** (EVM). The `reference`
  spec earlier said **$KINS on Solana** (SPL ≠ ERC-20). These conflict — pick one. If EVM,
  strongly prefer an **L2 (Base / Arbitrum / Polygon)** for cent-level fees; mainnet
  Ethereum gas makes small bonds uneconomic.

### 4.3 The Bond bridge architecture

```
  On-chain (token-authoritative)        |  Off-chain (server-authoritative)
  --------------------------------------|--------------------------------------
  ERC-20 token  <-->  Bridge deposit    |  Deposit watcher  -->  mint in-game BONDS
  address (hot wallet, small float)     |  (after N confirmations, idempotent)
                                        |
  Hot wallet  <--  Withdraw signer  <---|  Withdraw request (burn BONDS) -> queue
  (limits + cold reserve behind it)     |  -> risk checks/KYC -> sign+broadcast tx
```

- **Bond = a LIMITED-SUPPLY in-game item, FLOATING price, NO fixed peg** (per user
  2026-06-26). We control total Bond issuance — that scarcity is the economic lever AND a
  hard cap on bridgeable value. The Bond floats on BOTH sides via two order books (the
  markets self-discover price → **no oracle needed**):
  - **Bond ↔ gold:** the Grand Exchange (in-game order book). Floating gold price.
  - **Bond ↔ token-credit:** a parallel token-denominated order book. Floating token price.
- **token-credit** = a 1:1, custody-backed, in-game balance representing the on-chain token.
  This keeps the chain OUT of the hot path: only DEPOSIT/WITHDRAW touch the chain; all
  trading (Bond↔gold, Bond↔token-credit) is fast/cheap off-chain order books. So the Bond is
  the bridge ASSET; token-credit is the bridge's on-chain-backed unit.
- **Deposit (token → token-credit):** user sends tokens to the bridge address; a **watcher**
  confirms after N confirmations and credits token-credit exactly once (keyed by tx hash =
  idempotency). They then BUY Bonds on the Bond↔token-credit book at the floating rate (or
  hold token-credit).
- **Withdraw (token-credit → token):** user sells Bonds for token-credit (floating), then
  requests a withdrawal → queue → risk checks (limits, velocity, KYC threshold, manual
  review) → the **signing service** (isolated, key in KMS/HSM) broadcasts the token transfer;
  idempotent by request id + nonce so a retry can't double-pay.
- **Custody:** **hot wallet** holds only a small operating float (covers expected daily
  withdrawals); the bulk sits in **cold/multisig** and is topped up manually. Caps the
  blast radius of a hot-key compromise.
- **The signing service is NOT the game server.** The Colyseus server never holds private
  keys. It posts signed *requests* to a separate, minimal signer (its own host/container,
  KMS-held key, allow-listed RPC, strict input validation). Compromising the game server
  must not = draining funds.

### 4.4 SECURITY DEEP-DIVE (the focus)

**A. Smart-contract risk**
- Use audited OZ primitives; minimise custom code; fixed supply (no mint path) kills the
  worst bug class. If a bridge/escrow contract is used, beware **reentrancy** (checks-
  effects-interactions + `nonReentrant`), **access control** (only the signer/multisig can
  move bridge funds), and **upgradeability** (a proxy admin key is a single point of total
  failure — prefer immutable or timelock+multisig the proxy admin).
- **Mandatory external audit** before mainnet. Budget for it.

**B. Custody & key management (historically THE thing that gets drained)**
- Real-world bridge losses are mostly **key/validator compromise** (Ronin: 5/9 validator
  keys stolen → ~$600M) and **signature-verification bugs** (Wormhole). So: keys in
  **HSM/KMS**, never on disk/in env on the app server; **multisig** for treasury/cold and
  for any admin action; **hot float minimised**; the signer isolated and minimal.
- Per-tx and per-window **withdrawal limits**; amounts over a threshold require manual
  multisig approval; a global **daily cap** + an **emergency pause** (circuit breaker) that
  halts withdrawals and bridging instantly.

**C. Bridge double-spend / replay**
- Deposits credited **once per tx hash** (idempotency table); require N confirmations to
  survive chain reorgs; ignore deposits to addresses not in our registry.
- Withdrawals: each request has a unique id + on-chain **nonce**; mark paid atomically
  before/with broadcast so a crash-retry can't double-send; reconcile broadcast vs DB state
  on a schedule.

**D. In-game economy integrity (extends our existing model)**
- Bonds are server-authoritative; you can only get them from a confirmed deposit (or buying
  on the GE from someone who did). Burning on withdraw is atomic with queueing.
- Conservation invariant including Bonds: `Bonds minted == on-chain deposited`,
  `Bonds burned == on-chain withdrawn (+ in flight)`. Continuous reconciliation job; alert
  on any drift; auto-pause on drift beyond epsilon.
- The GE's wash-trade/manip controls (§3.3) matter more now: manipulating an item's price
  then cashing out via Bonds is a real attack — keep buy limits, self-trade rejection, and
  monitoring.

**E. Floating-market risk (peg → FLOATING, per product decision 2026-06-26)**
- Both Bond prices are **market-discovered** (the two order books), so there is **no price
  oracle to manipulate** — actually safer than a peg in the oracle dimension. The risk moves
  to **manipulating a thin, limited-supply market**: cornering (buy up the limited Bond
  supply), wash trading to move the price then cash out, pump-and-dump. Mitigations:
  per-account Bond position + buy limits on BOTH books, self/linked-account trade rejection,
  price-band circuit breakers, volume/velocity monitoring + audit log, and the **supply
  lever** (issue more Bonds to break a squeeze). Bonus safety property: the limited Bond
  supply also CAPS the maximum token drainable via the bridge at any moment.

**F. Operational security & monitoring**
- Separate signer host; allow-listed RPC (run our own node or a reputable provider with
  failover); alerting on: hot-wallet balance, withdrawal velocity, deposit/mint drift,
  failed/reverted txs, pause events. Documented **incident response + pause runbook**.
- Reuse existing server hardening; add: secrets in KMS, least-privilege IAM, audit logging
  of every bridge action, and an immutable financial ledger (append-only) separate from
  game state.

**G. Compliance / legal (MUST resolve before real value)**
- A user-issued token + a two-way cash-convertible bridge + a marketplace can implicate
  **money transmission**, **securities**, and **gambling/loot** law depending on
  jurisdiction. **KYC/AML** likely required for withdrawals over a threshold; sanctions
  screening (blocklist) for addresses. This needs a lawyer for our jurisdiction (Taiwan/HK
  per project context) — flagged as an external blocker, not something code alone solves.

---

## 5. Execution plan (phased — each phase ships independently; crypto is gated)

**Phase 0 — Foundations & decisions (1–2 wks)**
- Resolve §7 open decisions (chain, custodial model, peg, jurisdiction).
- Threat model sign-off; pick KMS/multisig stack; choose chain + RPC provider.

**Phase 1 — Grand Exchange, no crypto (2–4 wks)** ← *highest value / lowest risk, do first*
- Build the order book + matching engine + collection box + buy limits + price guide on the
  existing server economy. New `server/exchange.js` + `ge_*` intents; new GE UI.
- Full test suite (matching, partial fills, escrow refunds, buy-limits, self-trade,
  conservation under concurrency). Migrate `market.js` listings → sell offers; retire old path.
- **Deliverable:** a working GE for in-game items. No real-money exposure.

**Phase 2 — Bond as a pure in-game item (1 wk)**
- Add a `bond` item to the server economy: tradeable on the GE, server-authoritative, with
  a fixed peg constant defined (but NO on-chain link yet). Lets us exercise GE+Bond UX and
  the conservation/ledger tooling with zero crypto risk.

**Phase 3 — ERC-20 on TESTNET (2–3 wks)**
- Deploy the OZ ERC-20 (fixed supply) + (if needed) a minimal bridge/escrow contract to a
  testnet/L2 testnet. Internal review; write contract tests; set up the multisig + KMS.

**Phase 4 — Custodial bridge on TESTNET (3–5 wks)**
- Build the **deposit watcher** (idempotent, N-confirmations) and the **isolated signing
  service** (limits, nonces, queue, manual-review threshold). Wire `bond` deposit/withdraw.
- Reconciliation job + monitoring + pause/circuit-breaker + incident runbook.
- End-to-end testnet drills incl. reorg, double-credit attempts, retry/double-pay attempts,
  pause/resume, drift alerts.

**Phase 5 — External audit + limited mainnet (gated)**
- **Professional smart-contract + bridge audit**; fix findings; re-audit deltas.
- **Legal/compliance sign-off** (KYC/AML, jurisdiction).
- Mainnet with conservative caps (small hot float, low per-tx/daily limits, KYC over
  threshold), monitored closely; raise limits only after a clean operating period.

> Phases 1–2 are safe to build now. Phases 3–5 must not go to mainnet without §5 Phase-5 gates.

---

## 6. Threat model → mitigation (summary)

| Threat | Mitigation |
|---|---|
| Forged in-game Bonds/coins/items | Server-authoritative economy + escrow + conservation tests (existing model) |
| Hot-wallet key theft | Keys in KMS/HSM, signer isolated from game server, small hot float, cold/multisig reserve, withdrawal caps + pause |
| Deposit double-credit / reorg | Idempotency by tx hash, N-confirmations, address allow-list |
| Withdrawal double-pay / replay | Unique request id + on-chain nonce, atomic mark-paid, reconciliation |
| Smart-contract bug (reentrancy, mint, upgrade) | OZ base, fixed supply, nonReentrant, multisig+timelock admin (or immutable), external audit |
| Bridge drift (in-game vs chain) | Continuous reconciliation, alert + auto-pause on drift |
| Price manipulation / wash trading → cash out | GE buy limits, self/linked-account-trade rejection, price bands, monitoring, audit log |
| Mass withdrawal / bank-run | Hot float + manual cold top-up, daily cap, circuit breaker |
| Regulatory (money transmission/securities/gambling) | KYC/AML over thresholds, sanctions blocklist, legal review (external) |
| Game-server compromise | Server can REQUEST but never SIGN; signer validates independently; least privilege |
| Admin Bond-mint abuse/compromise (Bonds are admin-created) | Multi-approval + per-period cap on Bond creation, append-only audit ledger, supply-change monitoring/reconciliation (Bond supply ONLY moves via approved admin mints); treat the mint key like the treasury |

---

## 7. Open decisions (need your input)

1. **Chain:** message says **ERC-20** (EVM); the earlier $KINS spec said **Solana** (SPL).
   Which? If EVM, which L2 (recommend **Base** or **Polygon** for low fees)?
2. **Custody:** **custodial** (we hold keys; simpler, RS-like, but a honeypot + heavier
   compliance) vs **non-custodial-leaning** (users self-custody; harder UX). Recommend
   **custodial with hot/cold split + limits** to start.
3. **Bridge direction:** one-way in (cash/token → Bonds → in-game value only, RS-style, far
   lower legal risk) vs **two-way** (also Bonds → token withdrawal). Two-way is what enables
   real cash-out and carries the real risk — confirm you want it.
4. **Peg:** RESOLVED → **FLOATING** (user 2026-06-26: "the bond should have a floating price
   between in-game gold and the token; we can limit the number of bonds"). Both sides are
   order books; limited supply is the lever. **Issuance RESOLVED → Bonds are created by the
   ADMIN in-game** (user 2026-06-26: "I create the bonds in the game") = operator-controlled
   supply. ⚠️ admin Bond-mint is a **treasury-level** action (mint → sell for token-credit →
   withdraw could drain the bridge) → gate behind multi-approval + a per-period cap + full
   audit ledger + supply-reconciliation alerts; treat the mint capability like a treasury key.
5. **Jurisdiction** for the legal review (drives KYC/AML obligations).
6. **Token economics:** fixed supply vs mint-on-bridge (recommend fixed supply).

---

## 8. External requirements (cannot be done by code alone)
- **Professional smart-contract + bridge audit** (before mainnet) — budget + lead time.
- **Legal/compliance review** (KYC/AML, securities, gambling) for our jurisdiction.
- **KMS/HSM + multisig** infrastructure (e.g. AWS KMS + Safe).
- **Chain RPC** (self-hosted node or provider with failover) + monitoring/alerting stack.

---

### Recommended immediate next step
Approve **Phase 1 (the Grand Exchange, no crypto)** — it's the highest-value, lowest-risk
piece and it hardens the matching/escrow/ledger machinery the Bond will later depend on.
In parallel, answer §7 so Phases 3–5 can be scoped concretely. I will not touch mainnet or
real value until the Phase-5 gates (audit + legal) are cleared.
