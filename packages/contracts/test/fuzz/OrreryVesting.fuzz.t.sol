// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {OrreryVesting} from "../../src/token/OrreryVesting.sol";
import {MockERC20} from "../mocks/trading/MockERC20.sol";

contract OrreryVestingFuzzTest is Test {
    function testFuzz_releaseNeverExceedsTotal(uint256 total, uint64 cliff, uint64 duration, uint64[5] memory steps)
        public
    {
        vm.warp(1_800_000_000);
        total = bound(total, 1, 1e30);
        cliff = uint64(bound(cliff, 0, 3650 days));
        duration = uint64(bound(duration, 0, 3650 days));
        address funder = makeAddr("funder");
        address ben = makeAddr("ben");
        MockERC20 token = new MockERC20("Orrery", "ORRY", 18);
        OrreryVesting vest = new OrreryVesting(funder);
        token.mint(address(vest), total);
        OrreryVesting.ScheduleInput[] memory s = new OrreryVesting.ScheduleInput[](1);
        s[0] = OrreryVesting.ScheduleInput(ben, total, uint64(block.timestamp), cliff, duration);
        vm.prank(funder);
        vest.initialize(token, s);

        uint256 last;
        for (uint256 i = 0; i < 5; ++i) {
            vm.warp(block.timestamp + bound(steps[i], 0, 1500 days));
            uint256 v = vest.vestedAmount(ben, uint64(block.timestamp));
            assertGe(v, last);
            assertLe(v, total);
            last = v;
            if (vest.releasable(ben) > 0) vest.release(ben);
            assertEq(token.balanceOf(ben), v);
        }
        vm.warp(1_800_000_000 + uint256(cliff) + duration);
        if (vest.releasable(ben) > 0) vest.release(ben);
        assertEq(token.balanceOf(ben), total);
    }
}
