// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IOrreryPriceOracle} from "../../../src/interfaces/IOrreryPriceOracle.sol";
import {IOrryPriceReference} from "../../../src/interfaces/IOrryPriceReference.sol";

contract MockOracle is IOrreryPriceOracle {
    struct P {
        uint256 price;
        bool stale;
        bool paused;
    }

    mapping(address => P) public prices;

    function setPrice(address token, uint256 priceWad) external {
        prices[token].price = priceWad;
    }

    function setFlags(address token, bool stale, bool paused) external {
        prices[token].stale = stale;
        prices[token].paused = paused;
    }

    function getBorrowPriceWad(address token) external view returns (uint256) {
        P memory p = prices[token];
        if (p.paused) revert IssuerOraclePaused(token);
        if (p.stale || p.price == 0) revert AllOraclesStale(token);
        return p.price;
    }

    function getLiquidationPriceWad(address token) external view returns (uint256) {
        P memory p = prices[token];
        if (p.price == 0) revert AllOraclesStale(token);
        return p.price;
    }

    function getDisplayPriceWad(address token) external view returns (uint256, bool, bool) {
        P memory p = prices[token];
        return (p.price, p.stale, p.paused);
    }
}

contract MockOrryPriceReference is IOrryPriceReference {
    uint256 public value;

    function set(uint256 v) external {
        value = v;
    }

    function orryPerUsdgWad() external view returns (uint256) {
        return value;
    }
}
