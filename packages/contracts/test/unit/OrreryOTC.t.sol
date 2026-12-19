// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {OtcFixture} from "../utils/OtcFixture.sol";
import {OrreryOTC} from "../../src/trading/OrreryOTC.sol";
import {GuardedPause} from "../../src/common/GuardedPause.sol";
import {IAssetRegistry} from "../../src/interfaces/IAssetRegistry.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";
import {MockFeeOnTransferERC20} from "../mocks/trading/MockERC20.sol";

contract OrreryOTCTest is OtcFixture {
    event OtcDealCreated(
        uint256 indexed dealId,
        address indexed maker,
        address indexed allowedTaker,
        address sellToken,
        uint256 totalSellAmount,
        uint256 minFillAmount,
        address buyToken,
        uint256 totalBuyAmount,
        uint64 expiry,
        uint64 cliffDuration,
        uint64 vestingDuration
    );
    event OtcDealFilled(
        uint256 indexed dealId,
        address indexed taker,
        address indexed referrer,
        uint256 fillSellAmount,
        uint256 buyAmountPaid,
        uint256 protocolFee,
        uint256 remainingSellAmount,
        uint256 vestingId
    );
    event OtcVestingCreated(
        uint256 indexed vestingId,
        uint256 indexed dealId,
        address indexed taker,
        address sellToken,
        uint256 totalAmount,
        uint64 startTime,
        uint64 cliffEnd,
        uint64 endTime
    );
    event OtcVestingClaimed(
        uint256 indexed vestingId, address indexed taker, address sellToken, uint256 amount, uint256 totalClaimed
    );
    event OtcDealCancelled(uint256 indexed dealId, address indexed maker, uint256 refundedSellAmount);

    function setUp() public {
        _setUpOtc();
    }

    function test_defaults() public view {
        assertEq(otc.otcFeeBps(), 25);
        assertEq(otc.MAX_OTC_FEE_BPS(), 50);
        assertEq(otc.pauseGuardian(), guardian);
        assertEq(otc.owner(), owner);
        assertEq(otc.dealCount(), 0);
        assertEq(otc.vestingCount(), 0);
    }

    // ---------------- create ----------------

    function test_createDeal_escrowsAndEmits() public {
        uint64 exp = uint64(block.timestamp + 7 days);
        vm.expectEmit(true, true, true, true, address(otc));
        emit OtcDealCreated(1, maker, address(0), address(sellTok), 100e18, 10e18, address(usdg), 15_000e6, exp, 0, 0);
        uint256 id = _create(100e18, 10e18, 15_000e6, 0, 0, address(0));
        assertEq(id, 1);
        assertEq(sellTok.balanceOf(address(otc)), 100e18);
        OrreryOTC.OtcDeal memory d = otc.getDeal(id);
        assertEq(d.dealId, 1);
        assertEq(d.maker, maker);
        assertEq(d.remainingSellAmount, 100e18);
        assertEq(d.totalBuyAmount, 15_000e6);
        assertEq(otc.dealCount(), 1);
        assertEq(otc.dealIdsOf(maker).length, 1);
    }

    function test_createDeal_validation() public {
        uint64 exp = uint64(block.timestamp + 1 days);
        vm.startPrank(maker);
        vm.expectRevert(OrreryOTC.ZeroAddress.selector);
        otc.createDeal(address(0), address(0), 1, 1, address(usdg), 1, exp, 0, 0);
        vm.expectRevert(OrreryOTC.IdenticalTokens.selector);
        otc.createDeal(address(0), address(usdg), 1, 1, address(usdg), 1, exp, 0, 0);
        vm.expectRevert(OrreryOTC.InvalidAmount.selector);
        otc.createDeal(address(0), address(sellTok), 0, 1, address(usdg), 1, exp, 0, 0);
        vm.expectRevert(OrreryOTC.InvalidAmount.selector);
        otc.createDeal(address(0), address(sellTok), 1, 1, address(usdg), 0, exp, 0, 0);
        vm.expectRevert(OrreryOTC.InvalidMinFill.selector);
        otc.createDeal(address(0), address(sellTok), 10, 0, address(usdg), 1, exp, 0, 0);
        vm.expectRevert(OrreryOTC.InvalidMinFill.selector);
        otc.createDeal(address(0), address(sellTok), 10, 11, address(usdg), 1, exp, 0, 0);
        vm.expectRevert(OrreryOTC.InvalidExpiry.selector);
        otc.createDeal(address(0), address(sellTok), 10, 1, address(usdg), 1, uint64(block.timestamp), 0, 0);
        vm.expectRevert(OrreryOTC.DurationTooLong.selector);
        otc.createDeal(address(0), address(sellTok), 10, 1, address(usdg), 1, exp, 3651 days, 0);
        vm.expectRevert(OrreryOTC.DurationTooLong.selector);
        otc.createDeal(address(0), address(sellTok), 10, 1, address(usdg), 1, exp, 0, 3651 days);
        vm.expectRevert(OrreryOTC.InvalidAllowedTaker.selector);
        otc.createDeal(maker, address(sellTok), 10, 1, address(usdg), 1, exp, 0, 0);
        vm.stopPrank();
    }

    function test_createDeal_hardDenied_allSix() public {
        address[6] memory denied = registry.hardDeniedList();
        uint64 exp = uint64(block.timestamp + 1 days);
        for (uint256 i = 0; i < 6; ++i) {
            vm.startPrank(maker);
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            otc.createDeal(address(0), denied[i], 10, 1, address(usdg), 1, exp, 0, 0);
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            otc.createDeal(address(0), address(sellTok), 10, 1, denied[i], 1, exp, 0, 0);
            vm.stopPrank();
        }
    }

    function test_createDeal_rejectsFeeOnTransfer() public {
        MockFeeOnTransferERC20 fot = new MockFeeOnTransferERC20();
        fot.mint(maker, 1000e18);
        vm.startPrank(maker);
        fot.approve(address(otc), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.FeeOnTransferNotSupported.selector, 100e18, 99e18));
        otc.createDeal(address(0), address(fot), 100e18, 1e18, address(usdg), 1e6, uint64(block.timestamp + 1), 0, 0);
        vm.stopPrank();
    }

    function test_createDeal_pausedByGuardian_butCancelFillClaimStillWork() public {
        uint256 id = _create(100e18, 1e18, 100e6, 0, 30 days, address(0));
        vm.prank(taker);
        uint256 vid = otc.fillDeal(id, 10e18, address(0));

        vm.prank(guardian);
        otc.pauseNewActivity();
        assertTrue(otc.newActivityPaused());

        vm.prank(maker);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        otc.createDeal(address(0), address(sellTok), 10, 1, address(usdg), 1, uint64(block.timestamp + 1), 0, 0);

        // existing deals remain fillable, claims and cancels never paused
        vm.prank(taker2);
        otc.fillDeal(id, 5e18, address(0));
        vm.warp(block.timestamp + 15 days);
        otc.claimVested(vid);
        vm.prank(maker);
        otc.cancelDeal(id);

        vm.prank(guardian);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        otc.unpauseNewActivity();
        vm.prank(owner);
        otc.unpauseNewActivity();
        assertFalse(otc.newActivityPaused());
    }

    function test_pause_onlyGuardianOrOwner() public {
        vm.expectRevert(GuardedPause.NotGuardianOrOwner.selector);
        otc.pauseNewActivity();
        vm.prank(owner);
        otc.pauseNewActivity();
        assertTrue(otc.newActivityPaused());
    }

    // ---------------- fill ----------------

    function test_fill_instant_full() public {
        uint256 id = _create(100e18, 100e18, 15_000e6, 0, 0, address(0));
        uint256 makerBefore = usdg.balanceOf(maker);
        uint256 takerBefore = usdg.balanceOf(taker);
        uint256 fee = 37_500_000; // ceil(15_000e6 * 25 / 10_000), exact
        vm.expectEmit(true, true, true, true, address(otc));
        emit OtcDealFilled(id, taker, address(7), 100e18, 15_000e6, fee, 0, 0);
        vm.prank(taker);
        uint256 vid = otc.fillDeal(id, 100e18, address(7));
        assertEq(vid, 0);
        assertEq(sellTok.balanceOf(taker), 100e18);
        assertEq(usdg.balanceOf(maker) - makerBefore, 15_000e6 - fee);
        assertEq(takerBefore - usdg.balanceOf(taker), 15_000e6);
        assertEq(usdg.balanceOf(address(fbr)), fee);
        assertEq(fbr.revenueBySource(IFeeBurnRouter.FeeSource.OTC), fee);
        assertEq(otc.getDeal(id).remainingSellAmount, 0);
        assertEq(otc.instantFilledOf(id), 100e18);
    }

    function test_fill_partial_ceilRounding() public {
        // 3 sell units for 10 buy units: 1 unit costs ceil(10/3) = 4
        uint256 id = _create(3, 1, 10, 0, 0, address(0));
        (uint256 due, uint256 fee) = otc.quoteFill(id, 1);
        assertEq(due, 4);
        assertEq(fee, 1); // ceil(4 * 25 / 10000)
        vm.prank(taker);
        otc.fillDeal(id, 1, address(0));
        assertEq(usdg.balanceOf(maker), 3);
    }

    function test_fill_minFill_and_dustCompletion() public {
        uint256 id = _create(100e18, 30e18, 100e6, 0, 0, address(0));
        vm.startPrank(taker);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.InvalidFillAmount.selector, 29e18, 100e18, 30e18));
        otc.fillDeal(id, 29e18, address(0));
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.InvalidFillAmount.selector, 0, 100e18, 30e18));
        otc.fillDeal(id, 0, address(0));
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.InvalidFillAmount.selector, 101e18, 100e18, 30e18));
        otc.fillDeal(id, 101e18, address(0));
        otc.fillDeal(id, 80e18, address(0));
        // 20 remaining < minFill: dust completion allowed only for the exact remainder
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.InvalidFillAmount.selector, 10e18, 20e18, 30e18));
        otc.fillDeal(id, 10e18, address(0));
        otc.fillDeal(id, 20e18, address(0));
        vm.stopPrank();
        assertEq(otc.getDeal(id).remainingSellAmount, 0);
        assertEq(sellTok.balanceOf(taker), 100e18);
    }

    function test_fill_privateTaker() public {
        uint256 id = _create(10e18, 1e18, 10e6, 0, 0, taker);
        vm.prank(taker2);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.NotAllowedTaker.selector, id, taker2));
        otc.fillDeal(id, 1e18, address(0));
        vm.prank(taker);
        otc.fillDeal(id, 1e18, address(0));
    }

    function test_fill_expired_cancelled_unknown() public {
        uint256 id = _create(10e18, 1e18, 10e6, 0, 0, address(0));
        vm.warp(block.timestamp + 7 days + 1);
        vm.prank(taker);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.DealExpired.selector, id, uint64(block.timestamp - 1)));
        otc.fillDeal(id, 1e18, address(0));
        vm.prank(maker);
        otc.cancelDeal(id);
        vm.prank(taker);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.DealIsCancelled.selector, id));
        otc.fillDeal(id, 1e18, address(0));
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.DealNotFound.selector, 99));
        otc.fillDeal(99, 1, address(0));
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.DealNotFound.selector, 0));
        otc.getDeal(0);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.DealNotFound.selector, 5));
        otc.quoteFill(5, 1);
    }

    function test_fill_zeroFee() public {
        vm.prank(owner);
        otc.setOtcFeeBps(0);
        uint256 id = _create(10e18, 1e18, 10e6, 0, 0, address(0));
        vm.prank(taker);
        otc.fillDeal(id, 10e18, address(0));
        assertEq(usdg.balanceOf(address(fbr)), 0);
        assertEq(usdg.balanceOf(maker), 10e6);
    }

    function test_setOtcFeeBps() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        otc.setOtcFeeBps(10);
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.FeeTooHigh.selector, 51, 50));
        otc.setOtcFeeBps(51);
        otc.setOtcFeeBps(50);
        vm.stopPrank();
        assertEq(otc.otcFeeBps(), 50);
    }

    // ---------------- vesting ----------------

    function test_vesting_cliffAndLinear() public {
        uint256 id = _create(100e18, 10e18, 1_000e6, 30 days, 60 days, address(0));
        uint64 start = uint64(block.timestamp);
        vm.expectEmit(true, true, true, true, address(otc));
        emit OtcVestingCreated(1, id, taker, address(sellTok), 60e18, start, start + 30 days, start + 90 days);
        vm.prank(taker);
        uint256 vid = otc.fillDeal(id, 60e18, address(0));
        assertEq(vid, 1);
        assertEq(sellTok.balanceOf(taker), 0);
        assertEq(otc.vestingAllocatedOf(id), 60e18);
        assertEq(otc.vestingIdsOf(taker)[0], 1);

        OrreryOTC.OtcVestingPosition memory p = otc.getVesting(vid);
        assertEq(p.totalAmount, 60e18);
        assertEq(p.cliffEnd, start + 30 days);
        assertEq(p.endTime, start + 90 days);

        assertEq(otc.claimable(vid), 0);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.NothingToClaim.selector, vid));
        otc.claimVested(vid);

        vm.warp(start + 30 days); // at cliff end: 0 vested (linear starts here)
        assertEq(otc.claimable(vid), 0);
        vm.warp(start + 60 days); // half of linear
        assertEq(otc.claimable(vid), 30e18);
        vm.expectEmit(true, true, false, true, address(otc));
        emit OtcVestingClaimed(vid, taker, address(sellTok), 30e18, 30e18);
        vm.prank(taker2); // anyone can trigger; tokens go to taker
        otc.claimVested(vid);
        assertEq(sellTok.balanceOf(taker), 30e18);

        vm.warp(start + 365 days);
        assertEq(otc.vestedAmount(vid, uint64(start + 365 days)), 60e18);
        otc.claimVested(vid);
        assertEq(sellTok.balanceOf(taker), 60e18);
        assertEq(otc.claimable(vid), 0);
    }

    function test_vesting_cliffOnly() public {
        uint256 id = _create(10e18, 1e18, 10e6, 10 days, 0, address(0));
        vm.prank(taker);
        uint256 vid = otc.fillDeal(id, 10e18, address(0));
        vm.warp(block.timestamp + 10 days - 1);
        assertEq(otc.claimable(vid), 0);
        vm.warp(block.timestamp + 1);
        assertEq(otc.claimable(vid), 10e18);
    }

    function test_vesting_unknownId() public {
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.VestingNotFound.selector, 1));
        otc.claimVested(1);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.VestingNotFound.selector, 1));
        otc.getVesting(1);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.VestingNotFound.selector, 1));
        otc.claimable(1);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.VestingNotFound.selector, 1));
        otc.vestedAmount(1, 0);
    }

    // ---------------- cancel ----------------

    function test_cancel_refundsRemaining_keepsVesting() public {
        uint256 id = _create(100e18, 10e18, 100e6, 0, 10 days, address(0));
        vm.prank(taker);
        uint256 vid = otc.fillDeal(id, 40e18, address(0));
        uint256 before = sellTok.balanceOf(maker);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.NotMaker.selector, id, taker));
        vm.prank(taker);
        otc.cancelDeal(id);
        vm.expectEmit(true, true, false, true, address(otc));
        emit OtcDealCancelled(id, maker, 60e18);
        vm.prank(maker);
        otc.cancelDeal(id);
        assertEq(sellTok.balanceOf(maker) - before, 60e18);
        OrreryOTC.OtcDeal memory d = otc.getDeal(id);
        assertTrue(d.cancelled);
        assertEq(d.remainingSellAmount, 60e18); // refunded amount stays recorded
        vm.prank(maker);
        vm.expectRevert(abi.encodeWithSelector(OrreryOTC.DealIsCancelled.selector, id));
        otc.cancelDeal(id);
        vm.warp(block.timestamp + 10 days);
        otc.claimVested(vid);
        assertEq(sellTok.balanceOf(taker), 40e18);
        assertEq(sellTok.balanceOf(address(otc)), 0);
    }

    function test_cancel_fullyFilled_refundsZero() public {
        uint256 id = _create(10e18, 10e18, 10e6, 0, 0, address(0));
        vm.prank(taker);
        otc.fillDeal(id, 10e18, address(0));
        vm.prank(maker);
        otc.cancelDeal(id);
        assertTrue(otc.getDeal(id).cancelled);
    }
}
