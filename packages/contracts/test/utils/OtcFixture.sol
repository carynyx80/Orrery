// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {MockERC20} from "../mocks/trading/MockERC20.sol";
import {MockRegistry} from "../mocks/trading/MockRegistry.sol";
import {OrreryOTC} from "../../src/trading/OrreryOTC.sol";
import {FeeBurnRouter} from "../../src/token/FeeBurnRouter.sol";
import {IOrreryPriceOracle} from "../../src/interfaces/IOrreryPriceOracle.sol";

abstract contract OtcFixture is Test {
    MockERC20 internal sellTok; // e.g. a stock token, 18 decimals
    MockERC20 internal usdg; // 6 decimals
    MockRegistry internal registry;
    FeeBurnRouter internal fbr;
    OrreryOTC internal otc;

    address internal owner = makeAddr("timelock");
    address internal guardian = makeAddr("guardian");
    address internal maker = makeAddr("maker");
    address internal taker = makeAddr("taker");
    address internal taker2 = makeAddr("taker2");

    function _setUpOtc() internal {
        sellTok = new MockERC20("NVIDIA", "NVDA", 18);
        usdg = new MockERC20("Global Dollar", "USDG", 6);
        registry = new MockRegistry();
        // FeeBurnRouter is only used for fee intake here; the PoolManager address is never called.
        fbr = new FeeBurnRouter(
            IPoolManager(address(0xdead)), address(usdg), address(0), IOrreryPriceOracle(address(0)), owner
        );
        otc = new OrreryOTC(registry, fbr, owner, guardian);
        vm.prank(owner);
        fbr.setFeeSource(address(otc), true);

        sellTok.mint(maker, 1e30);
        vm.prank(maker);
        sellTok.approve(address(otc), type(uint256).max);
        usdg.mint(taker, 1e30);
        usdg.mint(taker2, 1e30);
        vm.prank(taker);
        usdg.approve(address(otc), type(uint256).max);
        vm.prank(taker2);
        usdg.approve(address(otc), type(uint256).max);
        vm.warp(1_800_000_000);
    }

    function _create(uint256 sellAmt, uint256 minFill, uint256 buyAmt, uint64 cliff, uint64 vest, address allowed)
        internal
        returns (uint256)
    {
        vm.prank(maker);
        return otc.createDeal(
            allowed,
            address(sellTok),
            sellAmt,
            minFill,
            address(usdg),
            buyAmt,
            uint64(block.timestamp + 7 days),
            cliff,
            vest
        );
    }
}
