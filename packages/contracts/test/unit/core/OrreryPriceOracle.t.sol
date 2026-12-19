// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {CoreBase} from "./CoreBase.sol";
import {OrreryPriceOracle} from "../../../src/core/OrreryPriceOracle.sol";
import {IOrreryPriceOracle} from "../../../src/interfaces/IOrreryPriceOracle.sol";
import {MockAggregator} from "../../mocks/core/MockAggregator.sol";

contract OrreryPriceOracleTest is CoreBase {
    // ---------------- borrow mode ----------------

    function test_borrow_crypto() public view {
        assertEq(oracle.getBorrowPriceWad(address(weth)), 2000e18);
        assertEq(oracle.getBorrowPriceWad(address(cbbtc)), 50_000e18);
    }

    function test_borrow_stockAppliesMultiplier() public view {
        assertEq(oracle.getBorrowPriceWad(address(nvda)), 100e18 * NVDA_MULT / 1e18);
    }

    function test_borrow_revertsOnStalePrimary() public {
        vm.warp(block.timestamp + 3601);
        vm.expectRevert(abi.encodeWithSelector(OrreryPriceOracle.PrimaryOracleStale.selector, address(weth)));
        oracle.getBorrowPriceWad(address(weth));
    }

    function test_borrow_exactlyAtStaleBoundaryOk() public {
        vm.warp(block.timestamp + 3600);
        assertEq(oracle.getBorrowPriceWad(address(weth)), 2000e18);
    }

    function test_borrow_revertsOnInvalidPrimary() public {
        wethFeed.setAnswer(0);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.PrimaryOracleInvalid.selector, address(weth)));
        oracle.getBorrowPriceWad(address(weth));

        wethFeed.setAnswer(-1);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.PrimaryOracleInvalid.selector, address(weth)));
        oracle.getBorrowPriceWad(address(weth));

        wethFeed.setAnswer(2000e8);
        wethFeed.setRound(5, 4);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.PrimaryOracleInvalid.selector, address(weth)));
        oracle.getBorrowPriceWad(address(weth));

        wethFeed.setRound(5, 5);
        wethFeed.setUpdatedAt(block.timestamp + 1);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.PrimaryOracleInvalid.selector, address(weth)));
        oracle.getBorrowPriceWad(address(weth));

        wethFeed.setUpdatedAt(block.timestamp);
        wethFeed.setShouldRevert(true);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.PrimaryOracleInvalid.selector, address(weth)));
        oracle.getBorrowPriceWad(address(weth));
    }

    function test_borrow_revertsForUnconfiguredToken() public {
        address unknown = makeAddr("unknown");
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.PrimaryOracleInvalid.selector, unknown));
        oracle.getBorrowPriceWad(unknown);
    }

    function test_borrow_revertsWhenIssuerPaused() public {
        nvda.setOraclePaused(true);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.IssuerOraclePaused.selector, address(nvda)));
        oracle.getBorrowPriceWad(address(nvda));
    }

    function test_borrow_deviationBreaker() public {
        // 3% allowed: 50_000 vs 48_500 => exactly 300 bps OK
        btcFeed.setAnswer(48_500e8);
        assertEq(oracle.getBorrowPriceWad(address(cbbtc)), 50_000e18);
        // 48_400 => 320 bps > 300
        btcFeed.setAnswer(48_400e8);
        vm.expectRevert(
            abi.encodeWithSelector(IOrreryPriceOracle.OracleDeviationExceeded.selector, address(cbbtc), uint256(320))
        );
        oracle.getBorrowPriceWad(address(cbbtc));
    }

    function test_borrow_staleOrRevertingSecondaryIgnored() public {
        btcFeed.setAnswer(10_000e8);
        btcFeed.setUpdatedAt(block.timestamp - 86_401);
        assertEq(oracle.getBorrowPriceWad(address(cbbtc)), 50_000e18);
        btcFeed.setUpdatedAt(block.timestamp);
        btcFeed.setShouldRevert(true);
        assertEq(oracle.getBorrowPriceWad(address(cbbtc)), 50_000e18);
    }

    // ---------------- liquidation mode ----------------

    function test_liq_minOfPrimaryAndSecondary() public {
        btcFeed.setAnswer(49_000e8);
        assertEq(oracle.getLiquidationPriceWad(address(cbbtc)), 49_000e18);
        btcFeed.setAnswer(51_000e8);
        assertEq(oracle.getLiquidationPriceWad(address(cbbtc)), 50_000e18);
        // Deviation does NOT block liquidation mode
        btcFeed.setAnswer(30_000e8);
        assertEq(oracle.getLiquidationPriceWad(address(cbbtc)), 30_000e18);
    }

    function test_liq_staleSecondaryDoesNotBrick() public {
        btcFeed.setAnswer(10_000e8);
        btcFeed.setUpdatedAt(block.timestamp - 100_000);
        assertEq(oracle.getLiquidationPriceWad(address(cbbtc)), 50_000e18);
        btcFeed.setShouldRevert(true);
        assertEq(oracle.getLiquidationPriceWad(address(cbbtc)), 50_000e18);
    }

    function test_liq_stalePrimaryWithoutFallbackReverts() public {
        vm.warp(block.timestamp + 86_401);
        btcFeed.setAnswer(49_000e8);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.AllOraclesStale.selector, address(cbbtc)));
        oracle.getLiquidationPriceWad(address(cbbtc));
    }

    function test_liq_stalePrimaryFallsBackWhenAllowed() public {
        vm.prank(owner);
        oracle.setFallbackAllowed(address(cbbtc), true);
        vm.warp(block.timestamp + 86_401);
        btcFeed.setAnswer(49_000e8);
        assertEq(oracle.getLiquidationPriceWad(address(cbbtc)), 49_000e18);
        // invalid primary also falls back
        cbbtcFeed.setShouldRevert(true);
        assertEq(oracle.getLiquidationPriceWad(address(cbbtc)), 49_000e18);
        // both stale -> revert
        vm.warp(block.timestamp + 86_401);
        cbbtcFeed.setShouldRevert(false);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.AllOraclesStale.selector, address(cbbtc)));
        oracle.getLiquidationPriceWad(address(cbbtc));
    }

    function test_liq_invalidPrimaryNoFallbackReverts() public {
        cbbtcFeed.setAnswer(0);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.PrimaryOracleInvalid.selector, address(cbbtc)));
        oracle.getLiquidationPriceWad(address(cbbtc));
    }

    function test_liq_stockIgnoresIssuerPauseAndAppliesMultiplier() public {
        nvda.setOraclePaused(true);
        assertEq(oracle.getLiquidationPriceWad(address(nvda)), 100e18 * NVDA_MULT / 1e18);
    }

    // ---------------- display mode ----------------

    function test_display_fresh() public {
        (uint256 p, bool stale, bool paused) = oracle.getDisplayPriceWad(address(nvda));
        assertEq(p, 100e18 * NVDA_MULT / 1e18);
        assertFalse(stale);
        assertFalse(paused);
        nvda.setOraclePaused(true);
        (, stale, paused) = oracle.getDisplayPriceWad(address(nvda));
        assertFalse(stale);
        assertTrue(paused);
    }

    function test_display_staleUsesSecondaryThenLastAnswer() public {
        vm.warp(block.timestamp + 86_401);
        btcFeed.setAnswer(49_000e8);
        (uint256 p, bool stale,) = oracle.getDisplayPriceWad(address(cbbtc));
        assertEq(p, 49_000e18);
        assertTrue(stale);

        btcFeed.setShouldRevert(true);
        (p, stale,) = oracle.getDisplayPriceWad(address(cbbtc));
        assertEq(p, 50_000e18);
        assertTrue(stale);

        cbbtcFeed.setShouldRevert(true);
        (p, stale,) = oracle.getDisplayPriceWad(address(cbbtc));
        assertEq(p, 0);
        assertTrue(stale);
    }

    function test_display_unconfiguredNeverReverts() public {
        (uint256 p, bool stale, bool paused) = oracle.getDisplayPriceWad(makeAddr("x"));
        assertEq(p, 0);
        assertTrue(stale);
        assertFalse(paused);
    }

    // ---------------- admin / misc ----------------

    function test_setFallbackAllowed_onlyOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vm.prank(alice);
        oracle.setFallbackAllowed(address(weth), true);

        vm.expectEmit(true, false, false, true, address(oracle));
        emit OrreryPriceOracle.FallbackAllowedSet(address(weth), true);
        vm.prank(owner);
        oracle.setFallbackAllowed(address(weth), true);
        assertTrue(oracle.fallbackAllowed(address(weth)));
    }

    function test_constructor_zeroRegistry() public {
        vm.expectRevert(OrreryPriceOracle.ZeroAddress.selector);
        new OrreryPriceOracle(address(0), owner);
    }

    function test_feedDecimalsScaling() public {
        MockAggregator f18 = new MockAggregator(18, 3e18);
        MockAggregator f20 = new MockAggregator(20, 3e20);
        (OrreryPriceOracle.FeedStatus s1, uint256 p1,) = oracle.readFeed(address(f18), 60);
        (OrreryPriceOracle.FeedStatus s2, uint256 p2,) = oracle.readFeed(address(f20), 60);
        assertEq(uint8(s1), uint8(OrreryPriceOracle.FeedStatus.OK));
        assertEq(uint8(s2), uint8(OrreryPriceOracle.FeedStatus.OK));
        assertEq(p1, 3e18);
        assertEq(p2, 3e18);
        (OrreryPriceOracle.FeedStatus s3,,) = oracle.readFeed(makeAddr("noCode"), 60);
        assertEq(uint8(s3), uint8(OrreryPriceOracle.FeedStatus.INVALID));
    }
}
