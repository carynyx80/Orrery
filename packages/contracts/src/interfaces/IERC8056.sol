// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Robinhood Chain stock-token extension (beacon proxy tokens on chain 4663).
interface IERC8056 {
    /// @return 18-decimal corporate-action multiplier (dividends / splits).
    function uiMultiplier() external view returns (uint256);
    function oraclePaused() external view returns (bool);
}
