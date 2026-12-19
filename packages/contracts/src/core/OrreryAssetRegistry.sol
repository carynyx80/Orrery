// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";

/// @title OrreryAssetRegistry
/// @notice Central source of truth for Orrery collateral assets, their risk parameters and oracle feeds,
///         plus the immutable hard-deny list of impostor / empty-bridge / codeless token addresses (spec §2.3, §5.1).
/// @dev Non-upgradeable. The owner is intended to be the 24h `OwnerTimelock`. The hard-deny list is a `pure`
///      function over literal addresses, so no owner action can ever allow-list a denied token.
contract OrreryAssetRegistry is Ownable, IAssetRegistry {
    uint16 public constant MAX_LTV_BPS = 8500;
    uint16 public constant MAX_LIQ_THRESHOLD_BPS = 9000;
    uint16 public constant MIN_THRESHOLD_LTV_GAP_BPS = 500;
    uint16 public constant MAX_LIQ_BONUS_BPS = 1000;
    /// @notice Upper bound on the primary/secondary circuit-breaker deviation an asset may be configured with.
    uint16 public constant MAX_DEVIATION_BPS = 1000;
    uint32 public constant MIN_STALE_SECONDS = 60;
    /// @notice 7 days: generous enough for equity feeds across long market closures.
    uint32 public constant MAX_STALE_SECONDS = 604_800;

    error ZeroAddress();
    error LtvTooHigh(uint16 ltvBps);
    error LiqThresholdTooHigh(uint16 liqThresholdBps);
    error LiqThresholdBelowLtvGap(uint16 ltvBps, uint16 liqThresholdBps);
    error LiqBonusTooHigh(uint16 liqBonusBps);
    error DecimalsMismatch(address token, uint8 configured, uint8 actual);
    error DecimalsUnreadable(address token);
    error DecimalsTooLarge(uint8 decimals);
    error MissingPrimaryFeed(address token);
    error StaleWindowOutOfBounds(uint32 maxStaleSeconds);
    error DeviationOutOfBounds(uint16 maxDeviationBps);
    error SecondaryEqualsPrimary(address token);

    mapping(address token => AssetConfig) private _configs;
    mapping(address token => bool) public isListed;
    address[] private _listed;

    constructor(address owner_) Ownable(owner_) {}

    /// @inheritdoc IAssetRegistry
    function isHardDenied(address token) public pure returns (bool) {
        return token == 0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101 // Fake 18-dec WBTC
            || token == 0xd3FCec4E6C6bF5D7369A912Dd52AB810F9b266d1 // Empty gateway-derived cbBTC
            || token == 0x3BdE42a1dA8F1D95564f2c4a51a0cF73a725674C // Codeless legacy "USDT0"
            || token == 0x1c8a973a8788C4A57371BEd1611830a83FD580F4 // Unverified stock look-alike
            || token == 0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e // Unverified stock look-alike
            || token == 0xC7C2a1DbA2d58354F4DE66869D607BEC64Cfdff7; // Unverified stock look-alike
    }

    /// @notice Configure (or re-configure / disable) a collateral asset. Owner (OwnerTimelock) only.
    /// @dev Bounds (§5.1): ltv <= 8500, threshold <= 9000, threshold >= ltv + 500, bonus <= 1000.
    ///      Additionally: `decimals` must match the token's on-chain `decimals()` (<= 18), a primary feed is
    ///      required, the stale window must be within [60s, 7d] and the deviation within [0, 1000] bps.
    function setAssetConfig(address token, AssetConfig calldata cfg) external onlyOwner {
        if (isHardDenied(token)) revert TokenHardDenied(token);
        if (token == address(0)) revert ZeroAddress();
        if (cfg.ltvBps > MAX_LTV_BPS) revert LtvTooHigh(cfg.ltvBps);
        if (cfg.liqThresholdBps > MAX_LIQ_THRESHOLD_BPS) revert LiqThresholdTooHigh(cfg.liqThresholdBps);
        if (uint256(cfg.liqThresholdBps) < uint256(cfg.ltvBps) + MIN_THRESHOLD_LTV_GAP_BPS) {
            revert LiqThresholdBelowLtvGap(cfg.ltvBps, cfg.liqThresholdBps);
        }
        if (cfg.liqBonusBps > MAX_LIQ_BONUS_BPS) revert LiqBonusTooHigh(cfg.liqBonusBps);
        if (cfg.decimals > 18) revert DecimalsTooLarge(cfg.decimals);
        if (cfg.chainlinkFeed == address(0)) revert MissingPrimaryFeed(token);
        if (cfg.secondaryFeed == cfg.chainlinkFeed) revert SecondaryEqualsPrimary(token);
        if (cfg.maxStaleSeconds < MIN_STALE_SECONDS || cfg.maxStaleSeconds > MAX_STALE_SECONDS) {
            revert StaleWindowOutOfBounds(cfg.maxStaleSeconds);
        }
        if (cfg.maxDeviationBps > MAX_DEVIATION_BPS) revert DeviationOutOfBounds(cfg.maxDeviationBps);

        if (token.code.length == 0) revert DecimalsUnreadable(token);
        uint8 actual;
        try IERC20Metadata(token).decimals() returns (uint8 d) {
            actual = d;
        } catch {
            revert DecimalsUnreadable(token);
        }
        if (actual != cfg.decimals) revert DecimalsMismatch(token, cfg.decimals, actual);

        if (!isListed[token]) {
            isListed[token] = true;
            _listed.push(token);
        }
        _configs[token] = cfg;
        emit AssetConfigured(token, cfg);
    }

    /// @inheritdoc IAssetRegistry
    function getAssetConfig(address token) external view returns (AssetConfig memory) {
        return _configs[token];
    }

    /// @inheritdoc IAssetRegistry
    function isEnabled(address token) external view returns (bool) {
        return !isHardDenied(token) && _configs[token].enabled;
    }

    /// @inheritdoc IAssetRegistry
    function listedAssets() external view returns (address[] memory) {
        return _listed;
    }

    /// @notice Number of assets ever configured (enabled or not).
    function listedAssetsLength() external view returns (uint256) {
        return _listed.length;
    }
}
