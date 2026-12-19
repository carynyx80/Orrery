// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {FeeBurnFixture} from "../utils/FeeBurnFixture.sol";
import {FeeBurnRouter} from "../../src/token/FeeBurnRouter.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";

contract FeeBurnRouterFuzzTest is FeeBurnFixture {
    function setUp() public {
        _setUpFeeBurn();
    }

    /// @notice bounty == floor(min(pending, maxBurnPerCall) * bountyBps / 1e4), paid exactly to the caller, and the
    ///         remaining USDG (never more) is spent on the buyback.
    function testFuzz_bountyMath(uint256 pending, uint256 bountyBps, uint256 maxPerCall) public {
        bountyBps = bound(bountyBps, 0, 100);
        maxPerCall = bound(maxPerCall, 250e6, 50_000e6);
        pending = bound(pending, 250e6, 80_000e6);
        vm.prank(owner);
        fbr.setBurnParameters(250e6, 3600, maxPerCall, bountyBps, 200);
        _pushFee(address(usdg), pending, IFeeBurnRouter.FeeSource.SWAP);

        uint256 toProcess = pending > maxPerCall ? maxPerCall : pending;
        uint256 expectedBounty = Math.mulDiv(toProcess, bountyBps, 10_000);
        (uint256 pToProcess, uint256 pBounty) = fbr.previewBounty();
        assertEq(pToProcess, toProcess);
        assertEq(pBounty, expectedBounty);

        uint256 supplyBefore = orry.totalSupply();
        vm.prank(keeper);
        uint256 burned = fbr.executeBuybackAndBurn(1);
        assertEq(usdg.balanceOf(keeper), expectedBounty);
        assertLe(expectedBounty * 10_000, toProcess * 100); // never above the 1% hard cap
        assertEq(fbr.pendingUsdgForBurn(), pending - toProcess);
        assertEq(usdg.balanceOf(address(fbr)), pending - toProcess);
        assertEq(fbr.cumulativeUsdgBurned(), toProcess - expectedBounty);
        assertEq(fbr.cumulativeBountiesPaidUsdg(), expectedBounty);
        assertEq(orry.totalSupply(), supplyBefore - burned);
    }

    /// @notice The buyback succeeds iff the realised output meets max(minOrryOut, ref * (1 - slippage)).
    function testFuzz_slippageGuard(uint256 refPrice, uint256 slippageBps, uint256 minOrryOut, uint256 pending) public {
        slippageBps = bound(slippageBps, 10, 1_000);
        refPrice = bound(refPrice, 50e18, 200e18);
        pending = bound(pending, 250e6, 25_000e6);
        minOrryOut = bound(minOrryOut, 0, 3_000_000e18);
        vm.prank(owner);
        fbr.setBurnParameters(250e6, 3600, 25_000e6, 50, slippageBps);
        _pushFee(address(usdg), pending, IFeeBurnRouter.FeeSource.SWAP);
        uint256 usdgToSwap = pending - Math.mulDiv(pending, 50, 10_000);

        // realised output without any reference guard
        uint256 snap = vm.snapshotState();
        uint256 actual = fbr.executeBuybackAndBurn(1);
        vm.revertToState(snap);

        priceRef.set(refPrice);
        vm.prank(owner);
        fbr.setOrryPriceReference(priceRef);
        uint256 refFloor = Math.mulDiv(Math.mulDiv(usdgToSwap, refPrice, 1e6), 10_000 - slippageBps, 10_000);
        uint256 required = minOrryOut > refFloor ? minOrryOut : refFloor;
        assertEq(fbr.requiredOrryOut(usdgToSwap, minOrryOut), required);

        if (actual >= required) {
            assertEq(fbr.executeBuybackAndBurn(minOrryOut), actual);
        } else {
            vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.InsufficientOrryOut.selector, actual, required));
            fbr.executeBuybackAndBurn(minOrryOut);
        }
    }
}
