// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IOrreryPriceOracle} from "../../../src/interfaces/IOrreryPriceOracle.sol";

/// @notice Test-only oracle: independently settable borrow-mode and liquidation-mode WAD prices per token.
contract LpMockOracle is IOrreryPriceOracle {
    mapping(address => uint256) public borrowPrice;
    mapping(address => uint256) public liqPrice;
    mapping(address => bool) public borrowReverts;

    function setPrice(address token, uint256 priceWad) external {
        borrowPrice[token] = priceWad;
        liqPrice[token] = priceWad;
    }

    function setPrices(address token, uint256 borrowWad, uint256 liqWad) external {
        borrowPrice[token] = borrowWad;
        liqPrice[token] = liqWad;
    }

    function setBorrowReverts(address token, bool reverts) external {
        borrowReverts[token] = reverts;
    }

    function getBorrowPriceWad(address token) external view returns (uint256) {
        if (borrowReverts[token]) revert IssuerOraclePaused(token);
        uint256 p = borrowPrice[token];
        if (p == 0) revert PrimaryOracleInvalid(token);
        return p;
    }

    function getLiquidationPriceWad(address token) external view returns (uint256) {
        uint256 p = liqPrice[token];
        if (p == 0) revert AllOraclesStale(token);
        return p;
    }

    function getDisplayPriceWad(address token) external view returns (uint256, bool, bool) {
        return (liqPrice[token], false, borrowReverts[token]);
    }
}
