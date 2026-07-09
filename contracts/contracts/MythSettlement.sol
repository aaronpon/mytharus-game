// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title MythSettlement — atomic bond⇄MYTH settlement with an on-chain fee.
/// @notice A bond BUYER approves THIS contract to spend their MYTH. The authorised `settler` (the
///         game backend) calls settle(), which moves (amount − fee) to the seller and `fee` to the
///         treasury in ONE transaction — all-or-nothing. If either transfer fails the whole call
///         reverts and nothing moves, so there is no "fee taken but seller unpaid" (or vice-versa)
///         state. The contract HOLDS NO FUNDS and can never mint: it only moves a buyer's OWN
///         approved MYTH, up to the approved amount, from buyer → seller/treasury. The fee is
///         computed + enforced on-chain, so even a compromised settler cannot skim more than `feeBps`.
///
///         Trust note: the settler chooses the `seller` recipient, so a compromised settler key could
///         still route an approved buyer's funds to an address it picks (up to the approval). Mitigated
///         by exact-amount, short-lived approvals from the client. A fully trustless version would take
///         a per-trade EIP-712 buyer signature — deliberately omitted to keep this minimal + auditable.
contract MythSettlement is Ownable {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;      // the MYTH ERC-20
    address public treasury;            // fee recipient
    address public settler;             // the ONLY address allowed to trigger settlements (the backend EOA)
    uint16 public feeBps;               // fee in basis points; capped at MAX_FEE_BPS

    uint16 public constant MAX_FEE_BPS = 2000; // 20% hard ceiling — a mis-set ~100% fee can never zero the seller

    event Settled(bytes32 indexed tradeId, address indexed buyer, address indexed seller, uint256 toSeller, uint256 fee);
    event SettlerChanged(address settler);
    event TreasuryChanged(address treasury);
    event FeeChanged(uint16 feeBps);

    error NotSettler();
    error BadFee();
    error ZeroAddress();
    error ZeroAmount();
    error SelfTrade();

    constructor(address token_, address treasury_, address settler_, uint16 feeBps_) Ownable(msg.sender) {
        if (token_ == address(0) || treasury_ == address(0) || settler_ == address(0)) revert ZeroAddress();
        if (feeBps_ > MAX_FEE_BPS) revert BadFee();
        token = IERC20(token_);
        treasury = treasury_;
        settler = settler_;
        feeBps = feeBps_;
    }

    modifier onlySettler() {
        if (msg.sender != settler) revert NotSettler();
        _;
    }

    /// @notice Atomically pull `amount` of the buyer's approved MYTH: (amount − fee) to `seller`,
    ///         `fee` to the treasury. Reverts as a unit if either leg fails.
    /// @param tradeId opaque id for off-chain correlation (emitted in the event only; not used for logic).
    function settle(bytes32 tradeId, address buyer, address seller, uint256 amount) external onlySettler {
        if (amount == 0) revert ZeroAmount();
        if (buyer == seller) revert SelfTrade();
        uint256 fee = (amount * feeBps) / 10_000;
        uint256 toSeller = amount - fee;
        // both pulls are from `buyer`, who approved THIS contract — one tx, all-or-nothing
        token.safeTransferFrom(buyer, seller, toSeller);
        if (fee > 0) token.safeTransferFrom(buyer, treasury, fee);
        emit Settled(tradeId, buyer, seller, toSeller, fee);
    }

    // ---- admin (owner only) ----
    function setSettler(address s) external onlyOwner {
        if (s == address(0)) revert ZeroAddress();
        settler = s;
        emit SettlerChanged(s);
    }

    function setTreasury(address t) external onlyOwner {
        if (t == address(0)) revert ZeroAddress();
        treasury = t;
        emit TreasuryChanged(t);
    }

    function setFeeBps(uint16 f) external onlyOwner {
        if (f > MAX_FEE_BPS) revert BadFee();
        feeBps = f;
        emit FeeChanged(f);
    }
}
