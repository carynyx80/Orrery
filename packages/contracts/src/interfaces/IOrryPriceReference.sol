// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Governance-selected reference price for the $ORRY / USDG buyback sandwich guard.
///         Uniswap v4 pools carry no built-in oracle, so the time-weighted reference (e.g. a 30-minute TWAP
///         exposed by an oracle hook or an external TWAP keeper) is supplied by a contract implementing this.
interface IOrryPriceReference {
    /// @return 18-decimal amount of whole $ORRY obtained per ONE whole USDG (WAD-scaled).
    function orryPerUsdgWad() external view returns (uint256);
}
