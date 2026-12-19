// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {OrreryAssetRegistry} from "../../../src/core/OrreryAssetRegistry.sol";
import {OrreryPriceOracle} from "../../../src/core/OrreryPriceOracle.sol";
import {OrreryVault} from "../../../src/core/OrreryVault.sol";
import {OrreryCredit} from "../../../src/core/OrreryCredit.sol";
import {IAssetRegistry} from "../../../src/interfaces/IAssetRegistry.sol";
import {MockERC20} from "../../mocks/core/MockERC20.sol";
import {MockStockToken} from "../../mocks/core/MockStockToken.sol";
import {MockAggregator} from "../../mocks/core/MockAggregator.sol";
import {MockFeeBurnRouter} from "../../mocks/core/MockFeeBurnRouter.sol";
import {MockPermit2} from "../../mocks/core/MockPermit2.sol";

/// @notice Shared deployment fixture for the core credit stack unit / fuzz / invariant tests.
abstract contract CoreBase is Test {
    address internal owner = makeAddr("owner");
    address internal guardian = makeAddr("guardian");
    address internal lender = makeAddr("lender");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal liquidator = makeAddr("liquidator");

    MockERC20 internal usdg;
    MockERC20 internal weth;
    MockERC20 internal cbbtc;
    MockStockToken internal nvda;

    MockAggregator internal wethFeed;
    MockAggregator internal cbbtcFeed;
    MockAggregator internal btcFeed;
    MockAggregator internal nvdaFeed;

    MockFeeBurnRouter internal feeRouter;
    MockPermit2 internal permit2;

    OrreryAssetRegistry internal registry;
    OrreryPriceOracle internal oracle;
    OrreryVault internal vault;
    OrreryCredit internal credit;

    uint256 internal constant NVDA_MULT = 1.001882e18;
    uint256 internal constant LENDER_DEPOSIT = 1_000_000e6;

    function setUp() public virtual {
        vm.warp(1_750_000_000);

        usdg = new MockERC20("Global Dollar", "USDG", 6);
        weth = new MockERC20("WETH", "WETH", 18);
        cbbtc = new MockERC20("Coinbase Wrapped BTC", "cbBTC", 8);
        nvda = new MockStockToken("NVIDIA", "NVDA", NVDA_MULT);

        wethFeed = new MockAggregator(8, 2000e8);
        cbbtcFeed = new MockAggregator(8, 50_000e8);
        btcFeed = new MockAggregator(8, 50_000e8);
        nvdaFeed = new MockAggregator(8, 100e8);

        feeRouter = new MockFeeBurnRouter();
        permit2 = new MockPermit2();

        registry = new OrreryAssetRegistry(owner);
        oracle = new OrreryPriceOracle(address(registry), owner);
        vault = new OrreryVault(address(usdg), address(feeRouter), owner, guardian);
        credit = new OrreryCredit(address(registry), address(oracle), address(vault), address(permit2), owner, guardian);

        vm.startPrank(owner);
        vault.setBorrower(address(credit), true);
        registry.setAssetConfig(
            address(weth), _cfg(false, 18, 7500, 8200, 500, 5000e18, address(wethFeed), address(0), 3600)
        );
        registry.setAssetConfig(
            address(cbbtc), _cfg(false, 8, 7500, 8200, 500, 25e8, address(cbbtcFeed), address(btcFeed), 86_400)
        );
        registry.setAssetConfig(
            address(nvda), _cfg(true, 18, 6500, 7500, 650, 30_000e18, address(nvdaFeed), address(0), 259_200)
        );
        vm.stopPrank();

        usdg.mint(lender, LENDER_DEPOSIT);
        vm.startPrank(lender);
        usdg.approve(address(vault), type(uint256).max);
        vault.deposit(LENDER_DEPOSIT, lender);
        vm.stopPrank();
    }

    function _cfg(
        bool isStock,
        uint8 dec,
        uint16 ltv,
        uint16 thr,
        uint16 bonus,
        uint256 cap,
        address feed,
        address secondary,
        uint32 maxStale
    ) internal pure returns (IAssetRegistry.AssetConfig memory c) {
        c = IAssetRegistry.AssetConfig({
            enabled: true,
            isStockToken: isStock,
            decimals: dec,
            ltvBps: ltv,
            liqThresholdBps: thr,
            liqBonusBps: bonus,
            supplyCapRaw: cap,
            chainlinkFeed: feed,
            secondaryFeed: secondary,
            maxStaleSeconds: maxStale,
            maxDeviationBps: 300
        });
    }

    function _deposit(address user, MockERC20 token, uint256 amount) internal {
        token.mint(user, amount);
        vm.startPrank(user);
        token.approve(address(credit), amount);
        credit.depositCollateral(address(token), amount);
        vm.stopPrank();
    }

    function _borrow(address user, uint256 amount) internal {
        vm.prank(user);
        credit.borrow(amount, user);
    }

    function _fundAndApproveVault(address user, uint256 amount) internal {
        usdg.mint(user, amount);
        vm.prank(user);
        usdg.approve(address(vault), type(uint256).max);
    }

    /// @dev Refreshes every feed timestamp (keeps current answers) after a warp.
    function _refreshFeeds() internal {
        wethFeed.setAnswer(wethFeed.answer());
        cbbtcFeed.setAnswer(cbbtcFeed.answer());
        btcFeed.setAnswer(btcFeed.answer());
        nvdaFeed.setAnswer(nvdaFeed.answer());
    }
}
