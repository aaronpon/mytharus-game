// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title Mytharus token ($KINS)
/// @notice Fixed-supply ERC-20. The ENTIRE supply is minted to the deployer at construction
///         and there is NO mint function — total supply is immutable for the life of the token.
///         Deliberately minimal + audit-friendly: no owner/admin, no pause/blocklist, no fees,
///         no rebase, no transfer hooks, no upgradeability. The bridge MOVES existing tokens;
///         it can never mint, so the "infinite-mint" bug class does not exist here.
contract KinsToken is ERC20 {
    /// 1,000,000,000 KINS (18 decimals).
    uint256 public constant MAX_SUPPLY = 1_000_000_000 * 1e18;

    constructor() ERC20("Mytharus", "KINS") {
        _mint(msg.sender, MAX_SUPPLY);
    }
}
