// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {OtcFixture} from "../utils/OtcFixture.sol";
import {OrreryOTC} from "../../src/trading/OrreryOTC.sol";

contract OrreryOTCFuzzTest is OtcFixture {
    function setUp() public {
        _setUpOtc();
    }

    uint256 internal tSell;
    uint256 internal tBuy;
    uint16 internal fBps;
    uint256 internal dealId;
    uint256 internal sumPaid;
    uint256 internal sumFee;

    /// @notice Every partial fill pays ceil(pro-rata) and the fee rounds up; the maker never receives less than the
    ///         pro-rata price net of fee, and the escrow is always fully conserved.
    function testFuzz_partialFillRounding(
        uint256 totalSell,
        uint256 totalBuy,
        uint256[5] memory fillSeeds,
        uint16 feeBps
    ) public {
        tSell = bound(totalSell, 1, 1e30);
        tBuy = bound(totalBuy, 1, 1e30);
        usdg.mint(taker, 2e30);
        fBps = uint16(bound(feeBps, 0, 50));
        vm.prank(owner);
        otc.setOtcFeeBps(fBps);
        dealId = _create(tSell, 1, tBuy, 0, 0, address(0));
        uint256 makerBefore = usdg.balanceOf(maker);
        for (uint256 i = 0; i < 5; ++i) {
            uint256 remaining = otc.getDeal(dealId).remainingSellAmount;
            if (remaining == 0) break;
            _fillAndCheck(i == 4 ? remaining : bound(fillSeeds[i], 1, remaining));
        }
        assertEq(otc.getDeal(dealId).remainingSellAmount, 0);
        assertEq(sellTok.balanceOf(taker), tSell);
        assertEq(sellTok.balanceOf(address(otc)), 0);
        assertGe(sumPaid, tBuy); // ceil rounding never under-pays the maker in aggregate
        assertEq(usdg.balanceOf(maker) - makerBefore, sumPaid - sumFee);
        assertEq(usdg.balanceOf(address(fbr)), sumFee);
    }

    function _fillAndCheck(uint256 fill) internal {
        (uint256 due, uint256 fee) = otc.quoteFill(dealId, fill);
        uint256 exact = Math.mulDiv(fill, tBuy, tSell);
        assertEq(due, Math.mulDiv(fill, tBuy, tSell, Math.Rounding.Ceil));
        assertEq(fee, Math.mulDiv(due, fBps, 10_000, Math.Rounding.Ceil));
        assertLe(fee, due);
        assertGe(due, exact);
        assertLe(due - exact, 1);
        uint256 takerBefore = usdg.balanceOf(taker);
        vm.prank(taker);
        otc.fillDeal(dealId, fill, address(0));
        assertEq(takerBefore - usdg.balanceOf(taker), due);
        sumPaid += due;
        sumFee += fee;
    }

    /// @notice Claims across arbitrary timestamps never exceed the position total and reach it exactly at the end.
    function testFuzz_vestingNeverExceedsTotal(uint256 amount, uint64 cliff, uint64 duration, uint64[6] memory steps)
        public
    {
        amount = bound(amount, 1, 1e30);
        cliff = uint64(bound(cliff, 0, 3650 days));
        duration = uint64(bound(duration, 0, 3650 days));
        vm.assume(cliff > 0 || duration > 0);
        uint256 id = _create(amount, amount, 1e6, cliff, duration, address(0));
        vm.prank(taker);
        uint256 vid = otc.fillDeal(id, amount, address(0));
        OrreryOTC.OtcVestingPosition memory p = otc.getVesting(vid);

        uint256 lastVested;
        for (uint256 i = 0; i < 6; ++i) {
            vm.warp(block.timestamp + bound(steps[i], 0, 800 days));
            uint256 vested = otc.vestedAmount(vid, uint64(block.timestamp));
            assertGe(vested, lastVested);
            assertLe(vested, amount);
            if (block.timestamp < p.cliffEnd) assertEq(vested, 0);
            lastVested = vested;
            uint256 c = otc.claimable(vid);
            if (c > 0) otc.claimVested(vid);
            assertLe(sellTok.balanceOf(taker), amount);
            assertEq(otc.getVesting(vid).claimedAmount, vested);
        }
        vm.warp(uint256(p.endTime) + 1);
        if (otc.claimable(vid) > 0) otc.claimVested(vid);
        assertEq(sellTok.balanceOf(taker), amount);
        assertEq(otc.claimable(vid), 0);
    }
}
