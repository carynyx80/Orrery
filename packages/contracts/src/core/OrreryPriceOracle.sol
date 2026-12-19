// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {IERC8056} from "../interfaces/IERC8056.sol";
import {IOrreryPriceOracle} from "../interfaces/IOrreryPriceOracle.sol";

/// @title OrreryPriceOracle
/// @notice Hardened dual-oracle (spec §5.2). Every price is an 18-decimal USD value of ONE WHOLE token
///         (10**decimals raw units), already multiplied by `uiMultiplier / 1e18` for ERC-8056 stock tokens.
///         - Borrow mode is strict: stale/invalid primary, issuer pause, or excessive primary/secondary deviation revert.
///         - Liquidation mode never bricks on a stalled secondary: it uses min(primary, secondary) when both are fresh,
///           the primary alone when the secondary is stale/reverting, and the fresh secondary only if the primary is
///           unusable AND `fallbackAllowed[token]` is set by the owner.
///         - Display mode never reverts.
/// @dev Uses `block.timestamp` only (Arbitrum Orbit). The secondary source is any AggregatorV3-compatible contract
///      (a secondary Chainlink reference feed or a TWAP adapter exposing the same interface). Secondary reads are
///      wrapped in try/catch: a reverting, invalid or stale secondary is treated as absent.
contract OrreryPriceOracle is Ownable, IOrreryPriceOracle {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant BPS = 10_000;

    /// @notice Primary feed exists but its latest round is older than the asset's `maxStaleSeconds`.
    error PrimaryOracleStale(address token);
    error ZeroAddress();

    event FallbackAllowedSet(address indexed token, bool allowed);

    enum FeedStatus {
        OK,
        STALE,
        INVALID
    }

    IAssetRegistry public immutable registry;

    /// @notice When true, liquidation mode may price `token` from the fresh secondary source if the primary is unusable.
    mapping(address token => bool) public fallbackAllowed;

    constructor(address registry_, address owner_) Ownable(owner_) {
        if (registry_ == address(0)) revert ZeroAddress();
        registry = IAssetRegistry(registry_);
    }

    /// @notice Owner (OwnerTimelock) toggles the liquidation-mode secondary fallback for `token`.
    function setFallbackAllowed(address token, bool allowed) external onlyOwner {
        fallbackAllowed[token] = allowed;
        emit FallbackAllowedSet(token, allowed);
    }

    /// @inheritdoc IOrreryPriceOracle
    function getBorrowPriceWad(address token) external view returns (uint256 effectivePriceWad) {
        IAssetRegistry.AssetConfig memory cfg = registry.getAssetConfig(token);
        (FeedStatus pStatus, uint256 primary,) = _readFeed(cfg.chainlinkFeed, cfg.maxStaleSeconds);
        if (pStatus == FeedStatus.INVALID) revert PrimaryOracleInvalid(token);
        if (pStatus == FeedStatus.STALE) revert PrimaryOracleStale(token);

        if (cfg.isStockToken && IERC8056(token).oraclePaused()) revert IssuerOraclePaused(token);

        (FeedStatus sStatus, uint256 secondary,) = _readFeed(cfg.secondaryFeed, cfg.maxStaleSeconds);
        if (sStatus == FeedStatus.OK) {
            uint256 diff = primary > secondary ? primary - secondary : secondary - primary;
            uint256 deviationBps = Math.mulDiv(diff, BPS, primary);
            if (deviationBps > cfg.maxDeviationBps) revert OracleDeviationExceeded(token, deviationBps);
        }
        return _applyMultiplier(token, cfg.isStockToken, primary);
    }

    /// @inheritdoc IOrreryPriceOracle
    function getLiquidationPriceWad(address token) external view returns (uint256 effectivePriceWad) {
        IAssetRegistry.AssetConfig memory cfg = registry.getAssetConfig(token);
        (FeedStatus pStatus, uint256 primary,) = _readFeed(cfg.chainlinkFeed, cfg.maxStaleSeconds);
        (FeedStatus sStatus, uint256 secondary,) = _readFeed(cfg.secondaryFeed, cfg.maxStaleSeconds);

        uint256 base;
        if (pStatus == FeedStatus.OK) {
            base = (sStatus == FeedStatus.OK && secondary < primary) ? secondary : primary;
        } else if (sStatus == FeedStatus.OK && fallbackAllowed[token]) {
            base = secondary;
        } else if (pStatus == FeedStatus.STALE) {
            revert AllOraclesStale(token);
        } else {
            revert PrimaryOracleInvalid(token);
        }
        return _applyMultiplier(token, cfg.isStockToken, base);
    }

    /// @inheritdoc IOrreryPriceOracle
    /// @dev Never reverts. Preference: fresh primary, then fresh secondary (flagged stale), then the last positive
    ///      primary answer (flagged stale). Returns 0 with `isStale = true` if no positive answer is available.
    function getDisplayPriceWad(address token)
        external
        view
        returns (uint256 effectivePriceWad, bool isStale, bool isIssuerPaused)
    {
        IAssetRegistry.AssetConfig memory cfg = registry.getAssetConfig(token);
        (FeedStatus pStatus, uint256 primary, uint256 lastPrimary) = _readFeed(cfg.chainlinkFeed, cfg.maxStaleSeconds);

        uint256 base;
        if (pStatus == FeedStatus.OK) {
            base = primary;
        } else {
            isStale = true;
            (FeedStatus sStatus, uint256 secondary,) = _readFeed(cfg.secondaryFeed, cfg.maxStaleSeconds);
            base = sStatus == FeedStatus.OK ? secondary : lastPrimary;
        }

        uint256 mult = WAD;
        if (cfg.isStockToken) {
            try IERC8056(token).oraclePaused() returns (bool paused) {
                isIssuerPaused = paused;
            } catch {}
            try IERC8056(token).uiMultiplier() returns (uint256 m) {
                mult = m;
            } catch {
                isStale = true;
            }
        }
        effectivePriceWad = Math.mulDiv(base, mult, WAD);
    }

    /// @notice Raw read of a feed for monitoring: status (0 OK, 1 STALE, 2 INVALID) and the 18-dec price.
    function readFeed(address feed, uint32 maxStaleSeconds)
        external
        view
        returns (FeedStatus status, uint256 freshPriceWad, uint256 lastPriceWad)
    {
        return _readFeed(feed, maxStaleSeconds);
    }

    /// @dev Reads an AggregatorV3 feed without ever reverting.
    /// @return status OK when answer > 0, answeredInRound >= roundId, 0 < updatedAt <= now and age <= maxStale.
    /// @return freshPriceWad 18-dec price when status == OK, else 0.
    /// @return lastPriceWad 18-dec price of the last positive answer regardless of freshness (0 if unavailable).
    function _readFeed(address feed, uint32 maxStaleSeconds)
        internal
        view
        returns (FeedStatus status, uint256 freshPriceWad, uint256 lastPriceWad)
    {
        if (feed == address(0) || feed.code.length == 0) return (FeedStatus.INVALID, 0, 0);

        uint8 dec;
        try AggregatorV3Interface(feed).decimals() returns (uint8 d) {
            dec = d;
        } catch {
            return (FeedStatus.INVALID, 0, 0);
        }
        if (dec > 36) return (FeedStatus.INVALID, 0, 0);

        uint80 roundId;
        int256 answer;
        uint256 updatedAt;
        uint80 answeredInRound;
        try AggregatorV3Interface(feed).latestRoundData() returns (uint80 r, int256 a, uint256, uint256 u, uint80 air) {
            (roundId, answer, updatedAt, answeredInRound) = (r, a, u, air);
        } catch {
            return (FeedStatus.INVALID, 0, 0);
        }
        if (answer <= 0) return (FeedStatus.INVALID, 0, 0);
        // casting to 'uint256' is safe because answer > 0 was checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 rawAnswer = uint256(answer);
        if (rawAnswer > type(uint128).max) return (FeedStatus.INVALID, 0, 0);

        uint256 priceWad = _scaleToWad(rawAnswer, dec);
        if (answeredInRound < roundId || updatedAt == 0 || updatedAt > block.timestamp) {
            return (FeedStatus.INVALID, 0, priceWad);
        }
        if (block.timestamp - updatedAt > maxStaleSeconds) return (FeedStatus.STALE, 0, priceWad);
        return (FeedStatus.OK, priceWad, priceWad);
    }

    function _scaleToWad(uint256 value, uint8 dec) internal pure returns (uint256) {
        if (dec == 18) return value;
        if (dec < 18) return value * 10 ** (18 - dec);
        return value / 10 ** (dec - 18);
    }

    function _applyMultiplier(address token, bool isStock, uint256 priceWad) internal view returns (uint256) {
        if (!isStock) return priceWad;
        return Math.mulDiv(priceWad, IERC8056(token).uiMultiplier(), WAD);
    }
}
