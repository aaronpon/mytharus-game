// Unit tests for the MYTH settlement core (server/myth.js).
//  1) Pure/config tests (no env): disabled-by-default, fund-move refusal, exact 5% fee, conservation, base units.
//  2) Settlement ORCHESTRATION via injected fake chain clients: FEE-first then seller (95/5), verify-before-
//     credit, the onSent reconciliation hook, idempotency, and every failure path — no live RPC needed.
import test from "node:test";
import assert from "node:assert/strict";
import * as myth from "./myth.js";

// ---------------------------------------------------------------- layer 1: pure/config
test("DISABLED by default when no env is configured", () => {
  assert.equal(myth.mythEnabled(), false);
  const s = myth.mythStatus();
  assert.equal(s.ready, false);
  assert.ok(s.missing.includes("MYTH_ENABLED"));
  assert.equal(s.spender, null);
  assert.equal(s.feeBps, 500, "default fee is 5%");
});

test("settle() refuses to move funds while disabled/unconfigured", async () => {
  await assert.rejects(
    () => myth.settle({ tradeId: "t1", buyer: "0x0000000000000000000000000000000000000001", seller: "0x0000000000000000000000000000000000000002", units: 100n }),
    /not configured|not enabled|MYTH_ENABLED/i
  );
});

test("feeSplit takes exactly 5% (floored) and CONSERVES value (never mints/burns)", () => {
  for (const [amt, fee, seller] of [[100n, 5n, 95n], [1n, 0n, 1n], [19n, 0n, 19n], [20n, 1n, 19n], [1_000_000n, 50_000n, 950_000n]]) {
    const r = myth.feeSplit(amt);
    assert.equal(r.fee, fee, `fee for ${amt}`);
    assert.equal(r.toSeller, seller, `toSeller for ${amt}`);
    assert.equal(r.fee + r.toSeller, amt, `conserved for ${amt}`);
  }
});

test("base-unit conversion round-trips at 18 decimals", () => {
  assert.equal(myth.toBaseUnits("1"), 10n ** 18n);
  assert.equal(myth.toBaseUnits("1.5"), 1_500_000_000_000_000_000n);
  assert.equal(myth.fromBaseUnits(10n ** 18n), "1");
});

// ---------------------------------------------------------------- layer 2: settlement orchestration
const A = {
  buyer:    "0x1111111111111111111111111111111111111111",
  seller:   "0x2222222222222222222222222222222222222222",
  spender:  "0x3333333333333333333333333333333333333333",
  treasury: "0x4444444444444444444444444444444444444444",
  token:    "0x5555555555555555555555555555555555555555",
  settlement: "0x6666666666666666666666666666666666666666",
};
// fee-leg tx hashes start "0xfee", seller-leg "0xseller", so receipts can be steered per leg.
function fake({ allowance, balance, sellerStatus = "success", feeStatus = "success", sellerReceiptThrows = false }) {
  const reads = [], writes = [], receipts = [];
  let n = 0;
  const pub = {
    async readContract({ functionName }) {
      reads.push(functionName);
      if (functionName === "allowance") return allowance;
      if (functionName === "balanceOf") return balance;
      throw new Error("unexpected read " + functionName);
    },
    async waitForTransactionReceipt({ hash }) {
      receipts.push(hash);
      if (sellerReceiptThrows && hash.startsWith("0xseller")) throw new Error("Timed out while waiting for the transaction receipt"); // simulate viem's 180s timeout / an RPC hiccup
      return { status: hash.startsWith("0xfee") ? feeStatus : sellerStatus, transactionHash: hash };
    },
  };
  const wallet = {
    async writeContract({ functionName, args }) {
      if (functionName === "settle") { // atomic contract: args = [tradeId, buyer, seller, amount]
        writes.push({ fn: "settle", from: String(args[1]), seller: String(args[2]), value: args[3] });
        return "0xseller" + (++n);
      }
      const to = String(args[1]); // transferFrom: args = [from, to, value]
      const isFee = to.toLowerCase() === A.treasury.toLowerCase();
      writes.push({ fn: "transferFrom", from: String(args[0]), to, value: args[2] });
      return (isFee ? "0xfee" : "0xseller") + (++n);
    },
  };
  return { clients: { chain: { id: 10143 }, account: { address: A.spender }, pub, wallet, token: A.token, treasury: A.treasury }, reads, writes, receipts };
}
function useFake(opts) { myth.__resetForTest(); const f = fake(opts); myth.__setTestClients(f.clients); return f; }

test("settle() takes the FEE first (5% -> treasury) then pays the seller 95%, confirming each; onSent gets the seller hash", async () => {
  const f = useFake({ allowance: 10_000n, balance: 10_000n });
  let sent = null;
  const r = await myth.settle({ tradeId: "trade-1", buyer: A.buyer, seller: A.seller, units: 1000n, onSent: (h) => { sent = h; } });
  assert.equal(r.ok, true);
  assert.equal(f.writes.length, 2, "fee leg + seller leg");
  assert.equal(f.writes[0].to.toLowerCase(), A.treasury, "fee leg FIRST");
  assert.equal(f.writes[0].value, 50n, "treasury gets 5%");
  assert.equal(f.writes[1].to.toLowerCase(), A.seller, "seller leg second");
  assert.equal(f.writes[1].value, 950n, "seller gets 95%");
  assert.equal(f.writes[1].from.toLowerCase(), A.buyer, "pulled from the buyer's wallet");
  assert.ok(sent && sent.startsWith("0xseller"), "onSent received the SELLER-leg hash (reconciliation anchor)");
  myth.__resetForTest();
});

test("settle() is idempotent — a repeat tradeId returns the cached result and sends NO new tx", async () => {
  const f = useFake({ allowance: 10_000n, balance: 10_000n });
  const r1 = await myth.settle({ tradeId: "dup", buyer: A.buyer, seller: A.seller, units: 1000n });
  const before = f.writes.length;
  const r2 = await myth.settle({ tradeId: "dup", buyer: A.buyer, seller: A.seller, units: 1000n });
  assert.deepEqual(r2, r1);
  assert.equal(f.writes.length, before, "no additional transfers on the second call");
  myth.__resetForTest();
});

test("settle() rejects and moves NOTHING when allowance or balance is short", async () => {
  let f = useFake({ allowance: 999n, balance: 10_000n });
  await assert.rejects(() => myth.settle({ tradeId: "a", buyer: A.buyer, seller: A.seller, units: 1000n }), /insufficient/i);
  assert.equal(f.writes.length, 0);
  f = useFake({ allowance: 10_000n, balance: 999n });
  await assert.rejects(() => myth.settle({ tradeId: "b", buyer: A.buyer, seller: A.seller, units: 1000n }), /insufficient/i);
  assert.equal(f.writes.length, 0);
  myth.__resetForTest();
});

test("settle() aborts (throws, not settled) if the SELLER leg reverts — caller must not deliver", async () => {
  const f = useFake({ allowance: 10_000n, balance: 10_000n, sellerStatus: "reverted" });
  await assert.rejects(() => myth.settle({ tradeId: "rv", buyer: A.buyer, seller: A.seller, units: 1000n }), /seller_transfer_reverted/);
  assert.equal(myth.settledResult("rv"), null, "not recorded as settled -> caller won't deliver the bond");
  myth.__resetForTest();
});

test("settle() aborts if the FEE leg reverts — the seller leg is never sent (fee-first prevents fee-skipping)", async () => {
  const f = useFake({ allowance: 10_000n, balance: 10_000n, feeStatus: "reverted" });
  await assert.rejects(() => myth.settle({ tradeId: "fr", buyer: A.buyer, seller: A.seller, units: 1000n }), /fee_transfer_reverted/);
  assert.equal(f.writes.filter((w) => w.to.toLowerCase() === A.seller).length, 0, "seller leg never sent");
  assert.equal(myth.settledResult("fr"), null);
  myth.__resetForTest();
});

test("settle() rejects a self-trade and a non-positive amount, moving nothing", async () => {
  let f = useFake({ allowance: 10_000n, balance: 10_000n });
  await assert.rejects(() => myth.settle({ tradeId: "s", buyer: A.buyer, seller: A.buyer, units: 1000n }), /self/i);
  assert.equal(f.writes.length, 0);
  f = useFake({ allowance: 10_000n, balance: 10_000n });
  await assert.rejects(() => myth.settle({ tradeId: "z", buyer: A.buyer, seller: A.seller, units: 0n }), /amount/i);
  assert.equal(f.writes.length, 0);
  myth.__resetForTest();
});

test("settle() skips the fee leg entirely when the fee floors to zero (dust)", async () => {
  const f = useFake({ allowance: 10n, balance: 10n });
  const r = await myth.settle({ tradeId: "dust", buyer: A.buyer, seller: A.seller, units: 1n }); // 1 * 5% -> 0 fee
  assert.equal(r.ok, true);
  assert.equal(f.writes.length, 1, "only the seller leg");
  assert.equal(f.writes[0].to.toLowerCase(), A.seller);
  assert.equal(f.writes[0].value, 1n);
  myth.__resetForTest();
});

test("a POST-broadcast receipt error is NOT definitive — settle throws but the caller must NOT release (NEW-C1)", async () => {
  const f = useFake({ allowance: 10_000n, balance: 10_000n, sellerReceiptThrows: true });
  let caught = null;
  try { await myth.settle({ tradeId: "unk", buyer: A.buyer, seller: A.seller, units: 1000n }); } catch (e) { caught = e; }
  assert.ok(caught, "settle threw");
  assert.equal(caught.definitive, false, "a post-broadcast timeout is UNKNOWN, not a definite failure");
  assert.ok(f.writes.some((w) => w.to.toLowerCase() === A.seller), "the seller transfer WAS broadcast (funds may still move)");
  myth.__resetForTest();
});

test("a MINED revert IS definitive (safe to release); a pre-broadcast failure is definitive too", async () => {
  let f = useFake({ allowance: 10_000n, balance: 10_000n, sellerStatus: "reverted" });
  let caught = null;
  try { await myth.settle({ tradeId: "rev2", buyer: A.buyer, seller: A.seller, units: 1000n }); } catch (e) { caught = e; }
  assert.equal(caught.definitive, true, "a mined revert is a definite no-op");
  f = useFake({ allowance: 1n, balance: 10_000n });
  caught = null;
  try { await myth.settle({ tradeId: "pre", buyer: A.buyer, seller: A.seller, units: 1000n }); } catch (e) { caught = e; }
  assert.notEqual(caught.definitive, false, "a pre-broadcast (short allowance) failure is treated as definitive");
  assert.equal(f.writes.length, 0, "nothing broadcast");
  myth.__resetForTest();
});

test("CONTRACT mode: settle() does the 95/5 split in ONE atomic tx via the settlement contract", async () => {
  myth.__resetForTest();
  const f = fake({ allowance: 10_000n, balance: 10_000n });
  f.clients.settlement = A.settlement; // atomic contract mode
  myth.__setTestClients(f.clients);
  let sent = null;
  const r = await myth.settle({ tradeId: "atomic-1", buyer: A.buyer, seller: A.seller, units: 1000n, onSent: (h) => { sent = h; } });
  assert.equal(r.ok, true);
  assert.equal(r.atomic, true, "flagged atomic");
  assert.equal(f.writes.length, 1, "ONE tx, not two");
  assert.equal(f.writes[0].fn, "settle", "calls the contract's settle()");
  assert.equal(f.writes[0].value, 1000n, "passes the FULL amount — the contract splits 95/5 on-chain");
  assert.equal(f.writes[0].seller.toLowerCase(), A.seller, "seller is the recipient");
  assert.ok(sent && sent.startsWith("0xseller"), "onSent received the settlement tx hash (reconciliation anchor)");
  myth.__resetForTest();
});

test("canSettle() reports coverage from the on-chain allowance + balance", async () => {
  useFake({ allowance: 1000n, balance: 1000n });
  assert.equal((await myth.canSettle(A.buyer, 1000n)).ok, true);
  useFake({ allowance: 999n, balance: 5000n });
  assert.equal((await myth.canSettle(A.buyer, 1000n)).ok, false);
  myth.__resetForTest();
});
