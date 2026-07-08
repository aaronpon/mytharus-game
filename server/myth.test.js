// Unit tests for the MYTH settlement core (server/myth.js).
//
// Two layers:
//  1) Pure/config tests with NO env: disabled-by-default, fund-move refusal, exact 5% fee,
//     value conservation, base-unit math.
//  2) Settlement ORCHESTRATION tests via injected fake chain clients (__setTestClients): correct
//     recipients + amounts (95/5), verify-before-credit, idempotency, and every failure path —
//     without needing a live RPC. The real viem/RPC round-trip is validated by the testnet dry-run.
import test from "node:test";
import assert from "node:assert/strict";
import * as myth from "./myth.js";

// ---------------------------------------------------------------- layer 1: pure/config
test("DISABLED by default when no env is configured", () => {
  assert.equal(myth.mythEnabled(), false);
  const s = myth.mythStatus();
  assert.equal(s.ready, false);
  assert.ok(s.missing.includes("MYTH_ENABLED"), "reports MYTH_ENABLED missing");
  assert.equal(s.spender, null, "no spender address without a key");
  assert.equal(s.feeBps, 500, "default fee is 5%");
});

test("settle() refuses to move funds while disabled/unconfigured", async () => {
  await assert.rejects(
    () => myth.settle({ tradeId: "t1", buyer: "0x0000000000000000000000000000000000000001", seller: "0x0000000000000000000000000000000000000002", units: 100n }),
    /not configured|not enabled|MYTH_ENABLED/i,
    "must throw rather than attempt a transfer"
  );
});

test("feeSplit takes exactly 5% (floored) and CONSERVES value (never mints/burns)", () => {
  const cases = [[100n, 5n, 95n], [1n, 0n, 1n], [19n, 0n, 19n], [20n, 1n, 19n], [1_000_000n, 50_000n, 950_000n]];
  for (const [amt, fee, seller] of cases) {
    const r = myth.feeSplit(amt);
    assert.equal(r.fee, fee, `fee for ${amt}`);
    assert.equal(r.toSeller, seller, `toSeller for ${amt}`);
    assert.equal(r.fee + r.toSeller, amt, `value conserved for ${amt}`);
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
};

// build fake viem clients that record reads/writes and return canned allowance/balance/receipts.
// seller-leg tx hashes start "0xseller", fee-leg "0xfee" so receipts can be steered per leg.
function fake({ allowance, balance, sellerStatus = "success", feeStatus = "success", feeThrows = false }) {
  const reads = [], writes = [], receipts = [];
  let n = 0;
  const pub = {
    async readContract({ functionName }) {
      reads.push(functionName);
      if (functionName === "allowance") return allowance;
      if (functionName === "balanceOf") return balance;
      if (functionName === "symbol") return "MYTH";
      if (functionName === "decimals") return 18;
      throw new Error("unexpected read " + functionName);
    },
    async waitForTransactionReceipt({ hash }) {
      receipts.push(hash);
      return { status: hash.startsWith("0xfee") ? feeStatus : sellerStatus, transactionHash: hash };
    },
  };
  const wallet = {
    async writeContract({ functionName, args }) {
      const to = String(args[1]);
      const isFee = to.toLowerCase() === A.treasury.toLowerCase();
      if (isFee && feeThrows) throw new Error("fee send failed");
      writes.push({ functionName, from: String(args[0]), to, value: args[2] });
      return (isFee ? "0xfee" : "0xseller") + (++n);
    },
  };
  return { clients: { chain: { id: 10143 }, account: { address: A.spender }, pub, wallet, token: A.token, treasury: A.treasury }, reads, writes, receipts };
}
function useFake(opts) { myth.__resetForTest(); const f = fake(opts); myth.__setTestClients(f.clients); return f; }

test("settle() moves 95% to the seller and 5% to the treasury, in order, after confirming receipts", async () => {
  const f = useFake({ allowance: 10_000n, balance: 10_000n });
  const r = await myth.settle({ tradeId: "trade-1", buyer: A.buyer, seller: A.seller, units: 1000n });
  assert.equal(r.ok, true);
  assert.equal(f.writes.length, 2, "exactly two transferFrom legs");
  assert.equal(f.writes[0].functionName, "transferFrom");
  assert.equal(f.writes[0].to.toLowerCase(), A.seller, "seller leg first");
  assert.equal(f.writes[0].value, 950n, "seller gets 95%");
  assert.equal(f.writes[1].to.toLowerCase(), A.treasury, "fee leg second");
  assert.equal(f.writes[1].value, 50n, "treasury gets 5%");
  assert.equal(f.writes[0].from.toLowerCase(), A.buyer, "pulled from the buyer's wallet");
  assert.ok(f.receipts.length >= 1, "waited for the seller receipt before returning ok (verify-before-credit)");
  myth.__resetForTest();
});

test("settle() is idempotent — a repeat tradeId returns the cached result and sends NO new tx", async () => {
  const f = useFake({ allowance: 10_000n, balance: 10_000n });
  const r1 = await myth.settle({ tradeId: "dup", buyer: A.buyer, seller: A.seller, units: 1000n });
  const before = f.writes.length;
  const r2 = await myth.settle({ tradeId: "dup", buyer: A.buyer, seller: A.seller, units: 1000n });
  assert.deepEqual(r2, r1, "same result returned");
  assert.equal(f.writes.length, before, "no additional transfers on the second call");
  myth.__resetForTest();
});

test("settle() rejects and moves NOTHING when the allowance is short", async () => {
  const f = useFake({ allowance: 999n, balance: 10_000n });
  await assert.rejects(() => myth.settle({ tradeId: "lo-allow", buyer: A.buyer, seller: A.seller, units: 1000n }), /insufficient/i);
  assert.equal(f.writes.length, 0, "no transfer attempted");
  myth.__resetForTest();
});

test("settle() rejects and moves NOTHING when the balance is short", async () => {
  const f = useFake({ allowance: 10_000n, balance: 999n });
  await assert.rejects(() => myth.settle({ tradeId: "lo-bal", buyer: A.buyer, seller: A.seller, units: 1000n }), /insufficient/i);
  assert.equal(f.writes.length, 0, "no transfer attempted");
  myth.__resetForTest();
});

test("settle() aborts (does NOT pay the fee, does NOT credit) if the seller leg reverts", async () => {
  const f = useFake({ allowance: 10_000n, balance: 10_000n, sellerStatus: "reverted" });
  await assert.rejects(() => myth.settle({ tradeId: "revert", buyer: A.buyer, seller: A.seller, units: 1000n }), /revert/i);
  assert.equal(f.writes.length, 1, "only the seller leg was attempted");
  assert.equal(myth.settledResult("revert"), null, "not recorded as settled -> caller won't release the bond");
  myth.__resetForTest();
});

test("settle() still completes (seller paid) if only the FEE leg fails — trade stands, fee flagged", async () => {
  for (const opts of [{ feeStatus: "reverted" }, { feeThrows: true }]) {
    const f = useFake({ allowance: 10_000n, balance: 10_000n, ...opts });
    const r = await myth.settle({ tradeId: "fee-" + JSON.stringify(opts), buyer: A.buyer, seller: A.seller, units: 1000n });
    assert.equal(r.ok, true, "seller was paid, so the trade stands");
    assert.equal(f.writes.find((w) => w.to.toLowerCase() === A.seller).value, 950n, "seller still got 95%");
    assert.ok(r.feeTx && r.feeTx.warn, "fee failure is surfaced for off-band reconciliation");
    myth.__resetForTest();
  }
});

test("settle() rejects a self-trade and a non-positive amount", async () => {
  let f = useFake({ allowance: 10_000n, balance: 10_000n });
  await assert.rejects(() => myth.settle({ tradeId: "self", buyer: A.buyer, seller: A.buyer, units: 1000n }), /self/i);
  assert.equal(f.writes.length, 0);
  f = useFake({ allowance: 10_000n, balance: 10_000n });
  await assert.rejects(() => myth.settle({ tradeId: "zero", buyer: A.buyer, seller: A.seller, units: 0n }), /amount/i);
  assert.equal(f.writes.length, 0);
  myth.__resetForTest();
});

test("settle() skips the fee leg entirely when the fee floors to zero (dust)", async () => {
  const f = useFake({ allowance: 10n, balance: 10n });
  const r = await myth.settle({ tradeId: "dust", buyer: A.buyer, seller: A.seller, units: 1n }); // 1 * 5% -> 0 fee
  assert.equal(r.ok, true);
  assert.equal(f.writes.length, 1, "only the seller leg");
  assert.equal(f.writes[0].value, 1n, "seller gets the whole amount");
  assert.equal(r.feeTx, null, "no fee tx");
  myth.__resetForTest();
});

test("canSettle() reports coverage from the on-chain allowance + balance", async () => {
  useFake({ allowance: 1000n, balance: 1000n });
  assert.equal((await myth.canSettle(A.buyer, 1000n)).ok, true, "exact coverage passes");
  useFake({ allowance: 999n, balance: 5000n });
  assert.equal((await myth.canSettle(A.buyer, 1000n)).ok, false, "short allowance fails");
  myth.__resetForTest();
});
