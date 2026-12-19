// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {OrreryFixedCredit} from "../../src/core/OrreryFixedCredit.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";
import {LpMockERC20} from "../mocks/lp/LpMockERC20.sol";
import {LpMockRegistry} from "../mocks/lp/LpMockRegistry.sol";
import {LpMockFeeBurnRouter} from "../mocks/lp/LpMockFeeBurnRouter.sol";

contract OrreryFixedCreditInterestFuzzTest is Test {
    LpMockERC20 internal usdg;
    LpMockERC20 internal coll;
    LpMockRegistry internal registry;
    LpMockFeeBurnRouter internal router;
    OrreryFixedCredit internal fc;
    address internal lender = makeAddr("lender");
    address internal borrower = makeAddr("borrower");

    function setUp() public {
        usdg = new LpMockERC20("Global Dollar", "USDG", 6);
        coll = new LpMockERC20("Collateral", "COLL", 18);
        registry = new LpMockRegistry();
        registry.setAsset(address(coll), true, 18);
        router = new LpMockFeeBurnRouter();
        fc = new OrreryFixedCredit(address(this), address(this), IERC20(address(usdg)), registry, router);
    }

    /// Independent ceil computation with plain integer arithmetic (no mulDiv), valid for the bounded domain.
    function _refInterest(uint256 principal, uint256 apr, uint256 duration) internal pure returns (uint256) {
        uint256 num = principal * apr * duration;
        uint256 den = 10_000 * 365 days;
        return num == 0 ? 0 : (num - 1) / den + 1;
    }

    function testFuzz_interest_matchesReference(uint256 principal, uint16 apr, uint32 duration) public view {
        principal = bound(principal, 1, 1e30); // up to 1e24 USDG
        apr = uint16(bound(apr, 100, 5000));
        duration = uint32(bound(duration, 7 days, 365 days));
        uint256 i = fc.interestFor(principal, apr, duration);
        assertEq(i, _refInterest(principal, apr, duration));
        // ceil: never below exact, never more than 1 raw unit above
        assertGe(i * 10_000 * 365 days, principal * apr * duration);
        assertLt((i - 1) * 10_000 * 365 days, principal * apr * duration);
        // protocol fee is ceil(10%) and the split is exact
        uint256 fee = fc.protocolFeeFor(i);
        assertEq(fee, (i * 1000 + 9999) / 10_000);
        assertLe(fee, i);
        assertGe(fee * 10, i);
    }

    function testFuzz_interest_monotonic(uint256 principal, uint16 apr, uint32 d1, uint32 d2) public view {
        principal = bound(principal, 1, 1e30);
        apr = uint16(bound(apr, 100, 5000));
        d1 = uint32(bound(d1, 7 days, 365 days));
        d2 = uint32(bound(d2, d1, 365 days));
        assertLe(fc.interestFor(principal, apr, d1), fc.interestFor(principal, apr, d2));
        if (apr < 5000) assertLe(fc.interestFor(principal, apr, d1), fc.interestFor(principal, apr + 1, d1));
    }

    /// End-to-end: balances conserve exactly across offer -> accept -> repay for random terms.
    function testFuzz_lifecycle_conservation(uint256 principal, uint16 apr, uint32 duration, uint256 elapsed) public {
        principal = bound(principal, 1, 1e18);
        apr = uint16(bound(apr, 100, 5000));
        duration = uint32(bound(duration, 7 days, 365 days));
        elapsed = bound(elapsed, 0, 400 days);
        uint256 interest = fc.interestFor(principal, apr, duration);
        uint256 fee = fc.protocolFeeFor(interest);

        usdg.mint(lender, principal);
        usdg.mint(borrower, interest);
        coll.mint(borrower, 1e18);
        vm.prank(lender);
        usdg.approve(address(fc), type(uint256).max);
        vm.startPrank(borrower);
        usdg.approve(address(fc), type(uint256).max);
        coll.approve(address(fc), type(uint256).max);
        vm.stopPrank();

        vm.prank(lender);
        uint256 offerId = fc.createLenderOffer(
            OrreryFixedCredit.FixedOffer(principal, apr, duration, address(coll), 1e18, uint64(block.timestamp + 1))
        );
        vm.prank(borrower);
        uint256 loanId = fc.acceptOffer(offerId);
        skip(elapsed);
        vm.prank(borrower);
        fc.repayFixedLoan(loanId);

        assertEq(usdg.balanceOf(lender), principal + interest - fee);
        assertEq(usdg.balanceOf(address(router)), fee);
        assertEq(router.revenueBySource(IFeeBurnRouter.FeeSource.FIXED_CREDIT), fee);
        assertEq(usdg.balanceOf(borrower), 0);
        assertEq(usdg.balanceOf(address(fc)), 0);
        assertEq(coll.balanceOf(borrower), 1e18);
    }
}
