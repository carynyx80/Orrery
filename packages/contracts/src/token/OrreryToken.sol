// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @title OrreryToken ($ORRY)
/// @notice Fixed-supply ERC20: 100,000,000 ORRY minted exactly once at construction. No owner, no mint function,
///         no transfer tax, no blacklist. Holders may burn their own tokens (used by the FeeBurnRouter buyback).
contract OrreryToken is ERC20, ERC20Burnable, ERC20Permit {
    uint256 public constant TOTAL_SUPPLY = 100_000_000e18;

    error LengthMismatch();
    error EmptyDistribution();
    error ZeroAmount(uint256 index);
    error SupplyMismatch(uint256 sum, uint256 expected);

    constructor(address[] memory recipients, uint256[] memory amounts) ERC20("Orrery", "ORRY") ERC20Permit("Orrery") {
        uint256 len = recipients.length;
        if (len != amounts.length) revert LengthMismatch();
        if (len == 0) revert EmptyDistribution();
        uint256 sum;
        for (uint256 i = 0; i < len; ++i) {
            if (amounts[i] == 0) revert ZeroAmount(i);
            sum += amounts[i];
            _mint(recipients[i], amounts[i]);
        }
        if (sum != TOTAL_SUPPLY) revert SupplyMismatch(sum, TOTAL_SUPPLY);
    }
}
