// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MockERC20} from "./MockERC20.sol";
import {IERC8056} from "../../../src/interfaces/IERC8056.sol";

/// @notice Test-only ERC-8056 stock token with settable uiMultiplier and oraclePaused.
contract MockStockToken is MockERC20, IERC8056 {
    uint256 public uiMultiplier;
    bool public oraclePaused;

    constructor(string memory name_, string memory symbol_, uint256 multiplier_) MockERC20(name_, symbol_, 18) {
        uiMultiplier = multiplier_;
    }

    function setUiMultiplier(uint256 m) external {
        uiMultiplier = m;
    }

    function setOraclePaused(bool p) external {
        oraclePaused = p;
    }
}
