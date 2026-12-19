// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {OtcFixture} from "../utils/OtcFixture.sol";
import {OrreryOTC} from "../../src/trading/OrreryOTC.sol";
import {MockERC20} from "../mocks/trading/MockERC20.sol";

contract OtcHandler is Test {
    OrreryOTC public otc;
    MockERC20 public sellTok;
    MockERC20 public usdg;
    address[3] public actors;

    uint256 public ghostInstant;
    uint256 public ghostVested;
    mapping(uint256 => uint256) public ghostInstantOf;
    mapping(uint256 => uint256) public ghostVestingOf;

    constructor(OrreryOTC otc_, MockERC20 sellTok_, MockERC20 usdg_) {
        otc = otc_;
        sellTok = sellTok_;
        usdg = usdg_;
        actors = [makeAddr("a0"), makeAddr("a1"), makeAddr("a2")];
        for (uint256 i = 0; i < 3; ++i) {
            sellTok.mint(actors[i], 1e32);
            usdg.mint(actors[i], 1e32);
            vm.startPrank(actors[i]);
            sellTok.approve(address(otc), type(uint256).max);
            usdg.approve(address(otc), type(uint256).max);
            vm.stopPrank();
        }
    }

    function create(uint256 actorSeed, uint256 sellAmt, uint256 minFill, uint256 buyAmt, uint256 cliff, uint256 vest)
        external
    {
        sellAmt = bound(sellAmt, 1, 1e27);
        minFill = bound(minFill, 1, sellAmt);
        buyAmt = bound(buyAmt, 1, 1e27);
        cliff = bound(cliff, 0, 30 days);
        vest = bound(vest, 0, 60 days);
        if (vest % 2 == 0) (cliff, vest) = (0, 0);
        vm.prank(actors[actorSeed % 3]);
        otc.createDeal(
            address(0),
            address(sellTok),
            sellAmt,
            minFill,
            address(usdg),
            buyAmt,
            uint64(block.timestamp + 30 days),
            // forge-lint: disable-next-line(unsafe-typecast)
            uint64(cliff), // bounded to 30 days above
            // forge-lint: disable-next-line(unsafe-typecast)
            uint64(vest) // bounded to 60 days above
        );
    }

    function fill(uint256 actorSeed, uint256 dealSeed, uint256 amountSeed) external {
        uint256 n = otc.dealCount();
        if (n == 0) return;
        uint256 id = bound(dealSeed, 1, n);
        OrreryOTC.OtcDeal memory d = otc.getDeal(id);
        if (d.cancelled || d.remainingSellAmount == 0 || block.timestamp > d.expiry) return;
        uint256 amt = amountSeed % 3 == 0 ? d.remainingSellAmount : bound(amountSeed, 1, d.remainingSellAmount);
        if (amt < d.minFillAmount && amt != d.remainingSellAmount) amt = d.remainingSellAmount;
        vm.prank(actors[actorSeed % 3]);
        uint256 vid = otc.fillDeal(id, amt, address(0));
        if (vid == 0) {
            ghostInstant += amt;
            ghostInstantOf[id] += amt;
        } else {
            ghostVested += amt;
            ghostVestingOf[id] += amt;
        }
    }

    function cancel(uint256 dealSeed) external {
        uint256 n = otc.dealCount();
        if (n == 0) return;
        uint256 id = bound(dealSeed, 1, n);
        OrreryOTC.OtcDeal memory d = otc.getDeal(id);
        if (d.cancelled) return;
        vm.prank(d.maker);
        otc.cancelDeal(id);
    }

    function claim(uint256 vestSeed) external {
        uint256 n = otc.vestingCount();
        if (n == 0) return;
        uint256 id = bound(vestSeed, 1, n);
        if (otc.claimable(id) == 0) return;
        otc.claimVested(id);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 10 days));
    }
}

contract OrreryOTCInvariantTest is OtcFixture {
    OtcHandler handler;

    function setUp() public {
        _setUpOtc();
        handler = new OtcHandler(otc, sellTok, usdg);
        targetContract(address(handler));
    }

    /// @notice remainingSellAmount + sum(instantFills) + sum(vestingTotals) == totalSellAmount for every deal.
    function invariant_dealConservation() public view {
        uint256 n = otc.dealCount();
        for (uint256 id = 1; id <= n; ++id) {
            OrreryOTC.OtcDeal memory d = otc.getDeal(id);
            assertEq(d.remainingSellAmount + otc.instantFilledOf(id) + otc.vestingAllocatedOf(id), d.totalSellAmount);
            assertEq(otc.instantFilledOf(id), handler.ghostInstantOf(id));
            assertEq(otc.vestingAllocatedOf(id), handler.ghostVestingOf(id));
        }
    }

    /// @notice Escrow solvency: the desk holds exactly the open remainders plus unclaimed vesting.
    function invariant_escrowSolvency() public view {
        uint256 owed;
        uint256 n = otc.dealCount();
        for (uint256 id = 1; id <= n; ++id) {
            OrreryOTC.OtcDeal memory d = otc.getDeal(id);
            if (!d.cancelled) owed += d.remainingSellAmount;
        }
        uint256 v = otc.vestingCount();
        for (uint256 id = 1; id <= v; ++id) {
            OrreryOTC.OtcVestingPosition memory p = otc.getVesting(id);
            assertLe(p.claimedAmount, p.totalAmount);
            owed += p.totalAmount - p.claimedAmount;
        }
        assertEq(sellTok.balanceOf(address(otc)), owed);
        assertEq(usdg.balanceOf(address(otc)), 0);
    }
}
