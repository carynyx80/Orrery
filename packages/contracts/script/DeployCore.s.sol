// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";

import {DeployBase} from "./DeployBase.s.sol";
import {OwnerTimelock} from "../src/governance/OwnerTimelock.sol";
import {OrreryAssetRegistry} from "../src/core/OrreryAssetRegistry.sol";
import {OrreryPriceOracle} from "../src/core/OrreryPriceOracle.sol";
import {OrreryVault} from "../src/core/OrreryVault.sol";
import {OrreryCredit} from "../src/core/OrreryCredit.sol";
import {OrreryLPCredit} from "../src/core/OrreryLPCredit.sol";
import {OrreryFixedCredit} from "../src/core/OrreryFixedCredit.sol";
import {FeeBurnRouter} from "../src/token/FeeBurnRouter.sol";
import {OrrerySwapRouter} from "../src/trading/OrrerySwapRouter.sol";
import {OrreryOTC} from "../src/trading/OrreryOTC.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {IAssetRegistry} from "../src/interfaces/IAssetRegistry.sol";
import {IERC8056} from "../src/interfaces/IERC8056.sol";
import {IOrreryPriceOracle} from "../src/interfaces/IOrreryPriceOracle.sol";
import {IOrreryVault} from "../src/interfaces/IOrreryVault.sol";
import {IPositionManagerMinimal} from "../src/interfaces/uniswap/IPositionManagerMinimal.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title DeployCore — Orrery Stages 1 + 2 (spec §13.3 steps 1–6)
/// @notice OwnerTimelock -> AssetRegistry -> PriceOracle -> FeeBurnRouter -> Vault -> Credit -> LPCredit ->
///         FixedCredit -> SwapRouter -> OTC. The deployer is the temporary owner of every Ownable contract, wires the
///         system, then transfers ownership of all of them to the OwnerTimelock (plain OZ `Ownable`, no 2-step accept).
///
///         forge script script/DeployCore.s.sol --rpc-url $RBH_MAINNET_RPC_URL --broadcast ... (see docs/deploy-runbook.md)
contract DeployCore is DeployBase {
    // ------------------------------------------------------------------ oracle staleness (docs/verification-log.md V4)
    /// @dev Equity / ETF feeds stop updating while US markets are closed: the 200-round sample shows weekend gaps of
    ///      up to 209,902 s (58.3 h, SPY, ended Monday 01:00 UTC). 60 h (216,000 s) clears that with ~1.7 h margin, so
    ///      borrow-mode reads do not revert every weekend. Well inside the registry cap of 7 days.
    uint32 internal constant STALE_STOCK = 216_000;
    /// @dev USDG / USD has a 24 h heartbeat: observed intervals 86,401–86,487 s. 25 h (90,000 s) gives ~58 min slack.
    uint32 internal constant STALE_USDG = 90_000;
    /// @dev Crypto feeds (deviation-triggered): max observed gap 19,836 s (5.5 h, CBBTC/USD), BTC/USD 15,215 s,
    ///      ETH/USD 10,984 s. 6 h (21,600 s) covers all of them; the secondary BTC/USD read uses the same window.
    uint32 internal constant STALE_CRYPTO = 21_600;
    /// @dev cbBTC primary (CBBTC/USD) vs secondary reference (BTC/USD) circuit breaker for borrow mode.
    uint16 internal constant CBBTC_MAX_DEVIATION_BPS = 300;

    // ------------------------------------------------------------------ verified live v4 pools (TradingFork V3)
    uint24 internal constant WETH_POOL_FEE = 200;
    int24 internal constant WETH_POOL_TICK_SPACING = 4;
    uint24 internal constant CBBTC_POOL_FEE = 1500;
    int24 internal constant CBBTC_POOL_TICK_SPACING = 15;

    OwnerTimelock public timelock;
    OrreryAssetRegistry public registry;
    OrreryPriceOracle public oracle;
    FeeBurnRouter public feeBurnRouter;
    OrreryVault public vault;
    OrreryCredit public credit;
    OrreryLPCredit public lpCredit;
    OrreryFixedCredit public fixedCredit;
    OrrerySwapRouter public swapRouter;
    OrreryOTC public otc;

    address public deployer;
    Roles internal _r;

    function run() external {
        _r = _roles();
        string memory dir = _outDir(); // reverts before any broadcast if the output policy is not satisfied
        string memory outPath = _deploymentsPath(dir);
        if (!_isRehearsal() && vm.exists(outPath)) {
            // forge-lint: disable-next-line(unsafe-cheatcode)
            string memory existing = vm.readFile(outPath);
            require(
                !vm.keyExistsJson(existing, ".contracts.OrreryVault"),
                "Core already recorded in the deployments file: refusing to redeploy over it"
            );
        }
        require(block.chainid == 4663 || block.chainid == 31_337 || _isRehearsal(), "DeployCore targets chain 4663");

        _logRoles(_r);

        deployer = _startBroadcast();
        console2.log("Deployer:", deployer);
        _deploy();
        _configureAssets();
        _wire();
        _handOver();
        vm.stopBroadcast();

        _verify();
        _write(outPath);
        _logAddresses();
    }

    // ------------------------------------------------------------------ steps

    function _deploy() internal {
        timelock = new OwnerTimelock(TIMELOCK_DELAY, _r.safe);
        registry = new OrreryAssetRegistry(deployer);
        oracle = new OrreryPriceOracle(address(registry), deployer);
        // ORRY is deployed in Stage 3; bound later through the timelock (FeeBurnRouter.setOrryToken).
        feeBurnRouter = new FeeBurnRouter(
            IPoolManager(POOL_MANAGER), USDG, address(0), IOrreryPriceOracle(address(oracle)), deployer
        );
        vault = new OrreryVault(USDG, address(feeBurnRouter), deployer, _r.guardian);
        credit = new OrreryCredit(address(registry), address(oracle), address(vault), PERMIT2, deployer, _r.guardian);
        lpCredit = new OrreryLPCredit(
            deployer,
            _r.guardian,
            IPositionManagerMinimal(POSITION_MANAGER),
            IOrreryVault(address(vault)),
            registry,
            IOrreryPriceOracle(address(oracle))
        );
        fixedCredit = new OrreryFixedCredit(deployer, _r.guardian, IERC20(USDG), registry, feeBurnRouter);
        swapRouter = new OrrerySwapRouter(IPoolManager(POOL_MANAGER), registry, feeBurnRouter, deployer);
        otc = new OrreryOTC(registry, feeBurnRouter, deployer, _r.guardian);
    }

    /// @dev §5.4 risk table. GLD is intentionally NOT listed (no accepted Chainlink feed, verification-log V5).
    function _configureAssets() internal {
        // USDG must be listed: the oracle prices it for OrreryLPCredit (debt / USDG legs) and for the FeeBurnRouter
        // conversion guard, and LPCredit.allowPool requires both pool currencies to be `enabled`. It is made
        // unusable as Credit collateral by ltv = 0 and supplyCap = 0 (any deposit exceeds the cap);
        // OrreryFixedCredit rejects USDG as collateral explicitly. liqThreshold = 500 is the registry minimum gap.
        _set(USDG, _cfg(true, false, 6, 0, 500, 0, 0, FEED_USDG_USD, address(0), STALE_USDG, 0));

        _set(WETH, _cfg(true, false, 18, 7500, 8200, 500, 5000e18, FEED_ETH_USD, address(0), STALE_CRYPTO, 0));
        _set(
            CBBTC,
            _cfg(
                true,
                false,
                8,
                7500,
                8200,
                500,
                25e8,
                FEED_CBBTC_USD,
                FEED_BTC_USD,
                STALE_CRYPTO,
                CBBTC_MAX_DEVIATION_BPS
            )
        );

        _stock(SPY, FEED_SPY, 7000, 7800, 550, 5_000_000);
        _stock(QQQ, FEED_QQQ, 7000, 7800, 550, 5_000_000);
        _stock(AAPL, FEED_AAPL, 6500, 7500, 650, 3_000_000);
        _stock(NVDA, FEED_NVDA, 6500, 7500, 650, 3_000_000);
        _stock(SLV, FEED_SLV, 6500, 7500, 650, 3_000_000);
        _stock(USO, FEED_USO, 6500, 7500, 650, 3_000_000);
        _stock(TSLA, FEED_TSLA, 5500, 6800, 750, 2_000_000);
        _stock(COIN, FEED_COIN, 5500, 6800, 750, 2_000_000);
        _stock(MSTR, FEED_MSTR, 5500, 6800, 750, 2_000_000);
    }

    function _wire() internal {
        vault.setBorrower(address(credit), true);
        vault.setBorrower(address(lpCredit), true);
        credit.setSwapRouter(address(swapRouter));

        // Every contract that calls FeeBurnRouter.notifyProtocolFee. OrreryCredit / OrreryLPCredit never push fees
        // (interest fees are swept by the vault), so they are not fee sources.
        feeBurnRouter.setFeeSource(address(swapRouter), true);
        feeBurnRouter.setFeeSource(address(vault), true);
        feeBurnRouter.setFeeSource(address(fixedCredit), true);
        feeBurnRouter.setFeeSource(address(otc), true);

        swapRouter.setDefaultPool(USDG, WETH, WETH_POOL_FEE, WETH_POOL_TICK_SPACING, address(0));
        swapRouter.setDefaultPool(USDG, CBBTC, CBBTC_POOL_FEE, CBBTC_POOL_TICK_SPACING, address(0));
        feeBurnRouter.setConversionPool(WETH, WETH_POOL_FEE, WETH_POOL_TICK_SPACING, address(0));
        feeBurnRouter.setConversionPool(CBBTC, CBBTC_POOL_FEE, CBBTC_POOL_TICK_SPACING, address(0));

        // Both currencies of each pool are enabled in the registry (USDG with ltv 0 / cap 0, see above).
        lpCredit.allowPool(_poolKey(WETH, WETH_POOL_FEE, WETH_POOL_TICK_SPACING));
        lpCredit.allowPool(_poolKey(CBBTC, CBBTC_POOL_FEE, CBBTC_POOL_TICK_SPACING));
        // Oracle fallbackAllowed stays false for every asset (default).
    }

    function _handOver() internal {
        address t = address(timelock);
        registry.transferOwnership(t);
        oracle.transferOwnership(t);
        feeBurnRouter.transferOwnership(t);
        vault.transferOwnership(t);
        credit.transferOwnership(t);
        lpCredit.transferOwnership(t);
        fixedCredit.transferOwnership(t);
        swapRouter.transferOwnership(t);
        otc.transferOwnership(t);
    }

    // ------------------------------------------------------------------ helpers

    function _cfg(
        bool enabled,
        bool stock,
        uint8 decimals,
        uint16 ltv,
        uint16 liq,
        uint16 bonus,
        uint256 cap,
        address feed,
        address secondary,
        uint32 stale,
        uint16 dev
    ) internal pure returns (IAssetRegistry.AssetConfig memory c) {
        c = IAssetRegistry.AssetConfig({
            enabled: enabled,
            isStockToken: stock,
            decimals: decimals,
            ltvBps: ltv,
            liqThresholdBps: liq,
            liqBonusBps: bonus,
            supplyCapRaw: cap,
            chainlinkFeed: feed,
            secondaryFeed: secondary,
            maxStaleSeconds: stale,
            maxDeviationBps: dev
        });
    }

    function _set(address token, IAssetRegistry.AssetConfig memory c) internal {
        registry.setAssetConfig(token, c);
    }

    /// @dev Converts a USD supply cap to raw token units at the live Chainlink price x uiMultiplier (rounded down).
    function _stock(address token, address feed, uint16 ltv, uint16 liq, uint16 bonus, uint256 capUsd) internal {
        uint256 cap = _usdCapToRaw(token, feed, capUsd);
        _set(token, _cfg(true, true, 18, ltv, liq, bonus, cap, feed, address(0), STALE_STOCK, 0));
    }

    function _usdCapToRaw(address token, address feed, uint256 capUsd) internal view returns (uint256 capRaw) {
        (, int256 answer,, uint256 updatedAt,) = AggregatorV3Interface(feed).latestRoundData();
        require(answer > 0, "feed answer <= 0");
        uint8 dec = AggregatorV3Interface(feed).decimals();
        // casting to 'uint256' is safe because answer > 0 was checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 pricePerShareWad = uint256(answer) * 10 ** (18 - dec);
        uint256 mult = IERC8056(token).uiMultiplier();
        uint256 pricePerTokenWad = Math.mulDiv(pricePerShareWad, mult, 1e18);
        capRaw = Math.mulDiv(capUsd * 1e18, 1e18, pricePerTokenWad);
        console2.log("  cap token / USD cap / raw cap:", token, capUsd, capRaw);
        console2.log(
            "    price/share (wad), uiMultiplier, feed age s:", pricePerShareWad, mult, block.timestamp - updatedAt
        );
    }

    function _poolKey(address other, uint24 fee, int24 tickSpacing) internal pure returns (PoolKey memory) {
        (address c0, address c1) = USDG < other ? (USDG, other) : (other, USDG);
        return PoolKey({
            currency0: Currency.wrap(c0),
            currency1: Currency.wrap(c1),
            fee: fee,
            tickSpacing: tickSpacing,
            hooks: IHooks(address(0))
        });
    }

    function _verify() internal view {
        address t = address(timelock);
        address[9] memory owned = [
            address(registry),
            address(oracle),
            address(feeBurnRouter),
            address(vault),
            address(credit),
            address(lpCredit),
            address(fixedCredit),
            address(swapRouter),
            address(otc)
        ];
        for (uint256 i = 0; i < owned.length; ++i) {
            require(Ownable(owned[i]).owner() == t, "ownership not handed to timelock");
        }
        require(timelock.getMinDelay() == TIMELOCK_DELAY, "timelock delay");
        require(timelock.hasRole(timelock.PROPOSER_ROLE(), _r.safe), "safe not proposer");
        require(timelock.hasRole(timelock.EXECUTOR_ROLE(), _r.safe), "safe not executor");
        require(timelock.hasRole(timelock.CANCELLER_ROLE(), _r.safe), "safe not canceller");
        require(!timelock.hasRole(timelock.DEFAULT_ADMIN_ROLE(), deployer), "deployer is timelock admin");
        require(!timelock.hasRole(timelock.PROPOSER_ROLE(), deployer) || deployer == _r.safe, "deployer proposer");
        require(
            vault.isAuthorizedBorrower(address(credit)) && vault.isAuthorizedBorrower(address(lpCredit)), "borrowers"
        );
        require(registry.listedAssetsLength() == 12, "expected 12 listed assets (USDG + 11 collateral)");
        // Smoke the oracle wiring with a display read (never reverts) for every listed asset.
        address[] memory assets = registry.listedAssets();
        for (uint256 i = 0; i < assets.length; ++i) {
            (uint256 p, bool stale,) = oracle.getDisplayPriceWad(assets[i]);
            require(p > 0, "zero display price");
            if (stale) console2.log("  WARNING display price currently stale for", assets[i]);
        }
    }

    function _write(string memory outPath) internal {
        string memory c = "contracts";
        vm.serializeAddress(c, "OwnerTimelock", address(timelock));
        vm.serializeAddress(c, "OrreryAssetRegistry", address(registry));
        vm.serializeAddress(c, "OrreryPriceOracle", address(oracle));
        vm.serializeAddress(c, "FeeBurnRouter", address(feeBurnRouter));
        vm.serializeAddress(c, "OrreryVault", address(vault));
        vm.serializeAddress(c, "OrreryCredit", address(credit));
        vm.serializeAddress(c, "OrreryLPCredit", address(lpCredit));
        vm.serializeAddress(c, "OrreryFixedCredit", address(fixedCredit));
        vm.serializeAddress(c, "OrrerySwapRouter", address(swapRouter));
        string memory contractsJson = vm.serializeAddress(c, "OrreryOTC", address(otc));

        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeString(o, "deployedAt", _isoTimestamp(block.timestamp));
        vm.serializeAddress(o, "deployer", deployer);
        string memory json = vm.serializeString(o, "contracts", contractsJson);
        vm.writeJson(json, outPath);
        console2.log("Deployments written to:", outPath);
    }

    function _logAddresses() internal view {
        console2.log("=== Orrery core (chain", block.chainid, ") ===");
        console2.log("OwnerTimelock       ", address(timelock));
        console2.log("OrreryAssetRegistry ", address(registry));
        console2.log("OrreryPriceOracle   ", address(oracle));
        console2.log("FeeBurnRouter       ", address(feeBurnRouter));
        console2.log("OrreryVault         ", address(vault));
        console2.log("OrreryCredit        ", address(credit));
        console2.log("OrreryLPCredit      ", address(lpCredit));
        console2.log("OrreryFixedCredit   ", address(fixedCredit));
        console2.log("OrrerySwapRouter    ", address(swapRouter));
        console2.log("OrreryOTC           ", address(otc));
    }
}
