// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AggregatorV3Interface} from "../../../src/interfaces/AggregatorV3Interface.sol";

/// @notice Test-only Chainlink AggregatorV3 with fully settable round data and a revert switch.
contract MockAggregator is AggregatorV3Interface {
    uint8 public immutable decimals;
    uint80 public roundId = 1;
    int256 public answer;
    uint256 public updatedAt;
    uint80 public answeredInRound = 1;
    bool public shouldRevert;

    constructor(uint8 decimals_, int256 answer_) {
        decimals = decimals_;
        answer = answer_;
        updatedAt = block.timestamp;
    }

    function description() external pure returns (string memory) {
        return "MOCK / USD";
    }

    /// @notice Sets a fresh answer stamped with the current block timestamp.
    function setAnswer(int256 a) external {
        answer = a;
        updatedAt = block.timestamp;
        roundId++;
        answeredInRound = roundId;
    }

    function setUpdatedAt(uint256 t) external {
        updatedAt = t;
    }

    function setRound(uint80 r, uint80 air) external {
        roundId = r;
        answeredInRound = air;
    }

    function setShouldRevert(bool r) external {
        shouldRevert = r;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!shouldRevert, "MockAggregator: revert");
        return (roundId, answer, updatedAt, updatedAt, answeredInRound);
    }
}
