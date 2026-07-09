// server/myth.js
// Secure on-chain settlement for bond ⇄ MYTH trades on the Grand Exchange (Monad).
//
// SETTLEMENT MODEL (per product spec — the backend NEVER custodies user funds):
//   A bond BUYER pays in MYTH. When they place their order they sign an ERC-20
//   approve(SPENDER, exactAmount) authorising our backend (the approved SPENDER) to move
//   EXACTLY that much of THEIR MYTH — nothing else. On a GE match we settle on-chain:
//       transferFrom(buyer → seller,   amount − fee)   // proceeds to the bond seller
//       transferFrom(buyer → treasury, fee)            // platform fee (MYTH_FEE_BPS, default 5%)
//   Both legs draw from the single allowance. The backend holds no MYTH and can only move
//   funds a user explicitly approved, up to the approved amount. NOTE: a leaked SPENDER key can
//   still sweep any OUTSTANDING allowances — so approvals MUST be exact-amount + short-lived, and
//   the key is a server secret (below).
//
// SAFETY RAILS:
//   * DISABLED by default. Live only when MYTH_ENABLED=1 AND every field below is configured.
//     Importing this module is always safe; the RPC/wallet clients are built lazily on first
//     live call, so a mis/un-configured server simply reports "not ready" and never moves funds.
//   * Idempotent per tradeId within a process. ⚠ BEFORE MAINNET the GE MUST ALSO PERSIST
//     tradeId→txHash (store.js) and consult it here, so a crash/restart between the two transfer
//     legs cannot double-pay. In-memory idempotency alone is NOT restart-safe.
//   * Verify-before-credit: the caller releases the bond ONLY after settle() resolves { ok:true }.
//   * The SPENDER key (MYTH_SPENDER_KEY) is a server secret — never commit it, never log it. The
//     spender wallet needs native MON to pay gas for the transferFrom transactions.
//   * Non-atomic caveat: the two transferFrom legs are separate txs (the spec's no-contract relayer
//     model). Pre-checks guarantee the fee leg is covered once the seller leg lands, but for strict
//     atomicity + on-chain fee enforcement a tiny settlement contract is the hardening option.
//
// REQUIRED ENV (all must be set to go live):
//   MYTH_ENABLED=1
//   MONAD_RPC=https://…            Monad mainnet RPC URL
//   MONAD_CHAIN_ID=…               Monad mainnet chainId (integer)
//   MYTH_TOKEN=0x7cE32abE1d4b034C26dcd2eEdeDC007761e5CC00   MYTH ERC-20 (default: deployed address)
//   MYTH_DECIMALS=18               MYTH token decimals
//   MYTH_TREASURY=0x…              fee recipient (OPTIONAL — defaults to the spender address)
//   MYTH_SPENDER_KEY=0x…           backend private key. RELAYER mode: the approved spender. ATOMIC mode:
//                                  the settler that calls the contract. Either way needs native MON for gas.
//   MYTH_FEE_BPS=500               fee in basis points (default 500 = 5%; capped 20%)
//   MYTH_SETTLEMENT=0x…            OPTIONAL — the MythSettlement contract (contracts/MythSettlement.sol). When
//                                  set, settlement is ATOMIC: the buyer approves the CONTRACT and one tx does
//                                  the 95/5 split (all-or-nothing, fee enforced on-chain). Deploy it with the
//                                  settler = MYTH_SPENDER_KEY's address. Unset -> the two-tx relayer fallback.

import { createPublicClient, createWalletClient, http, fallback, erc20Abi, parseUnits, formatUnits, isAddress, getAddress, keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const CFG = {
  enabled: process.env.MYTH_ENABLED === "1",
  rpc: process.env.MONAD_RPC || "",
  chainId: Number(process.env.MONAD_CHAIN_ID || 0),
  token: process.env.MYTH_TOKEN || "0x7cE32abE1d4b034C26dcd2eEdeDC007761e5CC00",
  decimals: Number(process.env.MYTH_DECIMALS || 18),
  treasury: process.env.MYTH_TREASURY || "",
  feeBps: Math.max(0, Math.min(2000, Number(process.env.MYTH_FEE_BPS ?? 500))),  // cap 20% — a mis-set ~100% fee would zero the seller leg (audit M5)
  confirmations: Math.max(1, Number(process.env.MYTH_CONFIRMATIONS || 2)),        // wait N confs before treating a transfer as final (reorg safety, audit M2)
  spenderKey: process.env.MYTH_SPENDER_KEY || "",
  settlement: process.env.MYTH_SETTLEMENT || "", // OPTIONAL MythSettlement contract — if set, settle ATOMICALLY via the contract (buyer approves IT, one tx); else the two-tx relayer
};

// which required fields are missing/invalid (empty array = fully configured)
function configErrors() {
  const e = [];
  if (!CFG.rpc) e.push("MONAD_RPC");
  if (!(Number.isInteger(CFG.chainId) && CFG.chainId > 0)) e.push("MONAD_CHAIN_ID");
  if (!isAddress(CFG.token)) e.push("MYTH_TOKEN");
  if (!(Number.isInteger(CFG.decimals) && CFG.decimals >= 0 && CFG.decimals <= 36)) e.push("MYTH_DECIMALS");
  if (CFG.treasury && !isAddress(CFG.treasury)) e.push("MYTH_TREASURY"); // optional — defaults to the spender address (fee goes to the spender wallet)
  if (!/^0x[0-9a-fA-F]{64}$/.test(CFG.spenderKey)) e.push("MYTH_SPENDER_KEY");
  if (CFG.settlement && !isAddress(CFG.settlement)) e.push("MYTH_SETTLEMENT"); // optional — must be a valid address if set
  return e;
}

export function mythEnabled() { return CFG.enabled && configErrors().length === 0; }
// operator/status view — safe to expose (never returns the key)
export function mythStatus() {
  return { enabled: CFG.enabled, ready: mythEnabled(), missing: CFG.enabled ? configErrors() : ["MYTH_ENABLED"],
    token: CFG.token, chainId: CFG.chainId, decimals: CFG.decimals, feeBps: CFG.feeBps, spender: spenderAddress(), treasury: CFG.treasury || safeSpender(),
    settlement: isAddress(CFG.settlement) ? getAddress(CFG.settlement) : null, atomic: isAddress(CFG.settlement), // in atomic mode `spender` is the contract; the client approves whatever `spender` we report
    rpc: rpcList()[0] || CFG.rpc, rpcs: rpcList(), chainName: process.env.MYTH_CHAIN_NAME || "Monad" }; // rpc(s)/name so the client adds the RIGHT chain with backups (audit NEW-L2)
}
function safeSpender() { try { return /^0x[0-9a-fA-F]{64}$/.test(CFG.spenderKey) ? privateKeyToAccount(CFG.spenderKey).address : null; } catch { return null; } }
const rpcList = () => CFG.rpc.split(",").map((s) => s.trim()).filter(Boolean); // MONAD_RPC may be a comma-separated list; viem fails over to the next on error

let _clients = null, _testClients = null;
function clients() {
  if (_testClients) return _testClients; // test-only injection (see __setTestClients); production never sets this, so the gate below always runs live
  if (!mythEnabled()) throw new Error("MYTH settlement not configured/enabled (" + (CFG.enabled ? configErrors().join(",") : "MYTH_ENABLED") + ")");
  if (_clients) return _clients;
  const urls = rpcList();
  const transport = urls.length > 1 ? fallback(urls.map((u) => http(u))) : http(urls[0]); // backup RPCs: auto-failover on error
  const chain = { id: CFG.chainId, name: "Monad", nativeCurrency: { name: "Monad", symbol: "MON", decimals: 18 }, rpcUrls: { default: { http: urls } } };
  const account = privateKeyToAccount(CFG.spenderKey);
  const pub = createPublicClient({ chain, transport });
  const wallet = createWalletClient({ account, chain, transport });
  _clients = { chain, account, pub, wallet, token: getAddress(CFG.token), treasury: getAddress(CFG.treasury || account.address), settlement: isAddress(CFG.settlement) ? getAddress(CFG.settlement) : null }; // treasury defaults to the spender wallet; settlement (if set) = the atomic contract
  return _clients;
}

// the ADDRESS the buyer must approve(): the MythSettlement contract (atomic mode) or the backend EOA (relayer)
export function spenderAddress() { return isAddress(CFG.settlement) ? getAddress(CFG.settlement) : safeSpender(); }
// The wallet whose on-chain NONCE settlement consumes = the spender EOA (it signs every settle tx, in both
// relayer + atomic-contract modes). All nodes share this key, so it's the cross-node settle-lock key.
export function settleLockKey() { return "myth-settle:" + (safeSpender() || "none"); }
// MythSettlement.settle(bytes32 tradeId, address buyer, address seller, uint256 amount) — atomic 95/5 split
const SETTLE_ABI = [{ type: "function", name: "settle", stateMutability: "nonpayable", inputs: [{ name: "tradeId", type: "bytes32" }, { name: "buyer", type: "address" }, { name: "seller", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] }];
const tradeKey = (id) => keccak256(toBytes(String(id))); // stable bytes32 for the on-chain event
export function toBaseUnits(amountMyth) { return parseUnits(String(amountMyth), CFG.decimals); }
export function fromBaseUnits(units) { return formatUnits(BigInt(units), CFG.decimals); }
export function feeSplit(units) { const amt = BigInt(units); const fee = (amt * BigInt(CFG.feeBps)) / 10_000n; return { fee, toSeller: amt - fee }; }

// Pre-flight: does `buyer` currently have BOTH the allowance AND the balance to cover `units`?
export async function canSettle(buyer, units) {
  const { pub, account, token, settlement } = clients();
  const spender = settlement || account.address; // the buyer approves the contract (atomic) or the EOA (relayer)
  const owner = getAddress(buyer), amt = BigInt(units);
  const [allowance, balance] = await Promise.all([
    pub.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, spender] }),
    pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
  ]);
  return { ok: allowance >= amt && balance >= amt, allowance, balance, need: amt };
}

const _settled = new Map(); // tradeId -> result (in-process idempotency; ⚠ GE must ALSO persist before mainnet)
export function settledResult(tradeId) { return _settled.get(String(tradeId)) || null; }

// ---- test-only hooks (never invoked in production; the `__` prefix marks them internal) ----
export function __setTestClients(c) { _testClients = c; }        // inject fake pub/wallet clients to unit-test settle()/canSettle()
export function __resetForTest() { _testClients = null; _clients = null; _settled.clear(); }

// Settle one matched bond⇄MYTH trade: move `units` of the BUYER's MYTH via their approval. The FEE leg
// goes FIRST (so a buyer can't front-run/skip the 5% after the seller leg lands — audit M1), then the
// SELLER leg (which authorises bond delivery — reconciliation anchors on its tx hash via `onSent`).
// Idempotent per tradeId; waits CFG.confirmations before treating a leg as final. Throws on a failed
// pre-check or a reverted leg — the caller must then NOT deliver the bond.
export async function settle({ tradeId, buyer, seller, units, onSent }) {
  const id = String(tradeId);
  const prev = _settled.get(id);
  if (prev && prev.ok) return prev;                              // completed -> idempotent
  if (prev && prev.pending) throw Object.assign(new Error("settle_in_flight"), { definitive: false }); // concurrent same-trade -> refuse; outcome unknown, don't release (audit L1)
  const { pub, wallet, account, chain, token, treasury, settlement } = clients();
  const from = getAddress(buyer), to = getAddress(seller), amt = BigInt(units);
  if (!(amt > 0n)) throw new Error("amount<=0");
  if (from.toLowerCase() === to.toLowerCase()) throw new Error("self_trade");
  const { fee, toSeller } = feeSplit(amt);
  if (!(toSeller > 0n)) throw new Error("seller_amount_zero");   // guard the degenerate all-fee case
  const pre = await canSettle(from, amt);
  if (!pre.ok) throw new Error("insufficient_allowance_or_balance");
  _settled.set(id, { pending: true });                          // reserve the id before ANY funds move
  let broadcast = false;                                        // has ANY transferFrom been sent to the network yet?
  try {
    let sellerTx, feeTx = null;
    if (settlement) {
      // ATOMIC contract path: the buyer approved the CONTRACT; ONE call does the 95/5 split (all-or-nothing).
      // No fee-leg/seller-leg ambiguity — a revert is a definite no-op, a success moves both.
      sellerTx = await wallet.writeContract({ address: settlement, abi: SETTLE_ABI, functionName: "settle", args: [tradeKey(id), from, to, amt], account, chain }); broadcast = true;
      if (onSent) { try { await onSent(sellerTx); } catch (_) {} }
      const r = await pub.waitForTransactionReceipt({ hash: sellerTx, confirmations: CFG.confirmations });
      if (r.status !== "success") throw Object.assign(new Error("settlement_reverted"), { definitive: true }); // mined revert -> nothing moved
    } else {
      // relayer fallback (no contract): FEE leg FIRST (audit M1), then the seller leg — two txs.
      if (fee > 0n) {
        feeTx = await wallet.writeContract({ address: token, abi: erc20Abi, functionName: "transferFrom", args: [from, treasury, fee], account, chain }); broadcast = true;
        const rf = await pub.waitForTransactionReceipt({ hash: feeTx, confirmations: CFG.confirmations });
        if (rf.status !== "success") throw Object.assign(new Error("fee_transfer_reverted"), { definitive: true });
      }
      sellerTx = await wallet.writeContract({ address: token, abi: erc20Abi, functionName: "transferFrom", args: [from, to, toSeller], account, chain }); broadcast = true;
      if (onSent) { try { await onSent(sellerTx); } catch (_) { /* durable-mark failed; the caller's "settling" state + this hash still drive reconciliation */ } }
      const r1 = await pub.waitForTransactionReceipt({ hash: sellerTx, confirmations: CFG.confirmations });
      if (r1.status !== "success") throw Object.assign(new Error("seller_transfer_reverted"), { definitive: true });
    }
    const result = { ok: true, tradeId: id, units: amt.toString(), toSeller: toSeller.toString(), fee: fee.toString(), sellerTx, feeTx, atomic: !!settlement };
    _settled.set(id, result);
    return result;
  } catch (err) {
    _settled.delete(id);
    // `definitive` = the outcome is KNOWN to be a no-op: a pre-broadcast error, or a MINED revert. A
    // post-broadcast error with NO receipt (viem's 180s timeout / an RPC hiccup) is UNKNOWN — the tx may
    // still mine — so the caller must NOT release/re-sell; reconciliation resolves it from the chain (audit NEW-C1).
    if (err.definitive === undefined) err.definitive = !broadcast;
    throw err;
  }
}

// --- reconciliation helpers (used at boot to resolve a reservation whose settlement was in flight) ---
export async function txSucceeded(hash) {                        // did a sent transfer confirm to CFG.confirmations depth?
  if (!hash) return { found: false, success: false };
  const { pub } = clients();
  try {
    const r = await pub.getTransactionReceipt({ hash });
    const depth = (await pub.getBlockNumber()) - r.blockNumber + 1n;
    if (depth < BigInt(CFG.confirmations)) return { found: false, success: false }; // too shallow (reorg-able) -> treat as "not yet", leave for a later pass (audit NEW-L1)
    return { found: true, success: r.status === "success" };
  } catch (_) { return { found: false, success: false }; }       // not yet mined / dropped
}
export async function allowanceOf(buyer) {                        // remaining approval the buyer left our spender (contract or EOA)
  const { pub, account, token, settlement } = clients();
  return pub.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [getAddress(buyer), settlement || account.address] });
}

// Operator sanity check (run once after configuring): reads symbol/decimals from the configured
// token + reports the derived spender/treasury so you can confirm the wiring before enabling.
export async function probe() {
  const { pub, account, token, treasury } = clients();
  const [symbol, decimals] = await Promise.all([
    pub.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }).catch(() => "?"),
    pub.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }).catch(() => null),
  ]);
  return { token, symbol, onchainDecimals: decimals, configuredDecimals: CFG.decimals, spender: account.address, treasury, feeBps: CFG.feeBps, chainId: CFG.chainId };
}
