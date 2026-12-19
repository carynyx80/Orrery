// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice All prices are 18-decimal USD per ONE WHOLE TOKEN unit (per 10**decimals raw),
///         already multiplied by uiMultiplier/1e18 for stock tokens.
interface IOrreryPriceOracle {
    error IssuerOraclePaused(address token);
    error OracleDeviationExceeded(address token, uint256 deviationBps);
    error AllOraclesStale(address token);
    error PrimaryOracleInvalid(address token);

    function getBorrowPriceWad(address token) external view returns (uint256 effectivePriceWad);
    function getLiquidationPriceWad(address token) external view returns (uint256 effectivePriceWad);
    function getDisplayPriceWad(address token)
        external
        view
        returns (uint256 effectivePriceWad, bool isStale, bool isIssuerPaused);
}
