// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IAssetRegistry {
    struct AssetConfig {
        bool enabled;
        bool isStockToken;
        uint8 decimals;
        uint16 ltvBps;
        uint16 liqThresholdBps;
        uint16 liqBonusBps;
        uint256 supplyCapRaw;
        address chainlinkFeed;
        address secondaryFeed;
        uint32 maxStaleSeconds;
        uint16 maxDeviationBps;
    }

    error TokenHardDenied(address token);

    event AssetConfigured(address indexed token, AssetConfig cfg);

    function isHardDenied(address token) external pure returns (bool);
    function getAssetConfig(address token) external view returns (AssetConfig memory);
    function isEnabled(address token) external view returns (bool);
    function listedAssets() external view returns (address[] memory);
}
