# Mytharus — Web3 wallet auth transition (AuthMe → SIWE, on Base)

> 2026-06-27. User: "transition to EVM wallet auth, support all EVM wallets, drop AuthMe, launch on
> Base." This is Phase 0 of the web3 pivot and it LOCKS the chain question from the GE+Bond plan:
> **EVM / Base (chain 8453), not Solana.** Security-critical (it's the auth + the identity), so plan
> + confirm decisions before building.

## Goal
Replace AuthMe (Minecraft SHA256 password) with **Sign-In With Ethereum (SIWE / EIP-4361)**: the
player connects any EVM wallet and signs a message to log in. The account identity becomes the
wallet address. Launch on **Base**.

## Auth flow (SIWE, EIP-4361)
1. Client connects a wallet → gets the address.
2. Client asks the server for a **one-time nonce** (`/mytharus-auth/nonce`).
3. Client builds an EIP-4361 message (domain=game.jailmine.co.uk, address, statement "Sign in to
   Mytharus", uri, version, chainId=8453, nonce, issuedAt, expirationTime) and calls
   `personal_sign`.
4. Client sends `{message, signature}` → server.
5. **Server verifies** with viem `verifyMessage({address, message, signature})` (recovers the
   signer), AND checks: nonce is server-issued + single-use (consume it), domain matches, not
   expired. If the recovered address == the message address and all checks pass → authenticated.
6. Server issues the **existing HMAC session token** (token.js), now keyed by the **lowercased
   wallet address** instead of the Minecraft name. The Colyseus join still presents that token —
   minimal change to the room/economy (account key = address).

Security: nonce is cryptographically random + single-use (replay-proof), message is domain-bound
(phishing-resistant), expiry bounded. personal_sign is chain-agnostic, so login works whatever chain
the wallet is on; chainId in the message is informational (Base).

## All EVM wallets — EIP-6963 (vanilla JS, no framework)
- Fire `eip6963:requestProvider`; each installed wallet answers `eip6963:announceProvider` with its
  provider + metadata (name/icon/rdns). Collect into a Map → render a wallet picker → connect the
  chosen provider. Covers MetaMask, Coinbase, Rabby, Brave, Trust, etc. with **no conflicts** —
  perfect for our vanilla-JS client.
- **WalletConnect v2** (mobile QR / deeplink) = fast-follow (needs a WC project id + the relay in the
  CSP). EIP-6963 already covers desktop extensions + mobile-wallet in-app browsers, so v1 ships
  without it.
- **viem** (self-hosted/bundled — we run no runtime CDN) for the message build + a tiny client need;
  server uses viem `verifyMessage`. EIP-6963 itself needs no library.

## Identity & accounts
- **Account key = lowercased wallet address** (`0x…`). The DB `accounts` table is keyed by it.
- **Display name**: players pick a **username** mapped to their address (default = truncated
  `0x12..ab`); uniqueness-checked. Nicer than raw addresses in chat/leaderboard.
- The token's `name` field becomes the address; `peekCombatLevel`/admin/etc. already key by the
  authenticated name → mechanically a rename of the key source.

## Migration of existing accounts (DECISION)
The 39 current accounts are mostly test. Options: (a) **fresh wallet-only start** (cleanest for a
Base launch); (b) a one-time **"link your wallet to keep progress"** (sign in with AuthMe once, bind
a wallet, copy the account to the address key). Recommend (a) + manually linking the owner's own
character if wanted.

## CSP / hosting
- Add to the CSP `connect-src`: the Base RPC (`https://mainnet.base.org`) and (if WC) the WalletConnect
  relay. Keep everything else locked. Bundle viem locally (no runtime CDN).
- The temporary `/mytharus-auth/` (auth.js, AuthMe on :2568) is replaced by the SIWE nonce/verify
  endpoints (or moved into the Colyseus onAuth). AuthMe DB access removed.

## Build phases
1. Server: SIWE nonce + verify endpoints (viem), issue the address-keyed token; account key = address. Tests.
2. Client: EIP-6963 wallet picker + connect + SIWE sign on the title screen (replace the user/pass form).
3. Username pick (first login) + display wiring (chat/leaderboard/nameplate).
4. CSP update + bundle viem; remove AuthMe (auth.js, the :2568 service).
5. Migration per the decision; e2e with a test wallet (a known private key in the test env).
6. (Later, separate track) the Base token + the Bond bridge — still audit-gated per docs/grand-exchange-bond-plan.md.

## Decisions to confirm before building
1. **Usernames** (account=address, pick a display name) — recommend YES.
2. **Existing accounts** — fresh start vs link-to-keep — recommend FRESH (link the owner's char if wanted).
3. **Wallets** — EIP-6963 injected first, WalletConnect mobile as fast-follow — recommend YES.

This is the auth — it'll be built carefully (replay/domain/expiry), tested, and kept behind a flag
until it's verified before it becomes the only way in.
