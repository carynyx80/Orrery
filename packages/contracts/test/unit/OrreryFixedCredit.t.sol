// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {OrreryFixedCredit} from "../../src/core/OrreryFixedCredit.sol";
import {GuardedPause} from "../../src/common/GuardedPause.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";
import {LpMockERC20} from "../mocks/lp/LpMockERC20.sol";
import {LpMockRegistry} from "../mocks/lp/LpMockRegistry.sol";
import {LpMockFeeBurnRouter} from "../mocks/lp/LpMockFeeBurnRouter.sol";
import {LpMockFreezableERC20, LpMockFeeOnTransferERC20} from "../mocks/lp/LpMockSpecialERC20.sol";

contract OrreryFixedCreditTest is Test {
    address internal gov = makeAddr("gov");
    address internal guardian = makeAddr("guardian");
    address internal lender = makeAddr("lender");
    address internal borrower = makeAddr("borrower");
    address internal stranger = makeAddr("stranger");

    LpMockFreezableERC20 internal usdg;
    LpMockERC20 internal weth;
    LpMockRegistry internal registry;
    LpMockFeeBurnRouter internal router;
    OrreryFixedCredit internal fc;

    event FixedLoanRepaid(
        uint256 indexed loanId,
        address indexed payer,
        address indexed borrower,
        uint256 principalUsdg,
        uint256 interestUsdg,
        uint256 lenderInterestUsdg,
        uint256 protocolFeeUsdg
    );

    function setUp() public {
        usdg = new LpMockFreezableERC20("Global Dollar", "USDG", 6);
        weth = new LpMockERC20("WETH", "WETH", 18);
        registry = new LpMockRegistry();
        registry.setAsset(address(usdg), true, 6);
        registry.setAsset(address(weth), true, 18);
        router = new LpMockFeeBurnRouter();
        fc = new OrreryFixedCredit(gov, guardian, IERC20(address(usdg)), registry, router);

        usdg.mint(lender, 1_000_000e6);
        usdg.mint(borrower, 1_000_000e6);
        weth.mint(borrower, 1000e18);
        vm.prank(lender);
        usdg.approve(address(fc), type(uint256).max);
        vm.startPrank(borrower);
        usdg.approve(address(fc), type(uint256).max);
        weth.approve(address(fc), type(uint256).max);
        vm.stopPrank();
    }

    function _offer() internal view returns (OrreryFixedCredit.FixedOffer memory) {
        return OrreryFixedCredit.FixedOffer({
            principalUsdg: 10_000e6,
            aprBps: 800,
            durationSeconds: 30 days,
            collateralToken: address(weth),
            collateralAmountRaw: 10e18,
            expiry: uint64(block.timestamp + 7 days)
        });
    }

    function _request() internal view returns (OrreryFixedCredit.FixedRequest memory) {
        return OrreryFixedCredit.FixedRequest({
            principalUsdg: 5_000e6,
            aprBps: 1200,
            durationSeconds: 90 days,
            collateralToken: address(weth),
            collateralAmountRaw: 5e18,
            expiry: uint64(block.timestamp + 3 days)
        });
    }

    // ------------------------------------------------------------------------------------------------------------
    // interest math
    // ------------------------------------------------------------------------------------------------------------

    function test_interestFor_knownValues() public view {
        // 10,000 USDG at 8% for 30 days = 10000e6 * 800 * 2592000 / (10000 * 31536000) = 65.753424...e6 -> ceil
        assertEq(fc.interestFor(10_000e6, 800, 30 days), 65_753_425);
        // exactly one year at 50% -> half the principal, no rounding
        assertEq(fc.interestFor(1_000e6, 5000, 365 days), 500e6);
        // 1 raw unit always yields >= 1 raw unit interest (ceil)
        assertEq(fc.interestFor(1, 100, 7 days), 1);
        assertEq(fc.protocolFeeFor(65_753_425), 6_575_343);
        assertEq(fc.protocolFeeFor(10), 1);
        assertEq(fc.protocolFeeFor(11), 2);
    }

    // ------------------------------------------------------------------------------------------------------------
    // offers
    // ------------------------------------------------------------------------------------------------------------

    function test_offer_accept_repay() public {
        vm.prank(lender);
        uint256 offerId = fc.createLenderOffer(_offer());
        assertEq(offerId, 1);
        assertEq(usdg.balanceOf(address(fc)), 10_000e6);

        uint256 bBefore = usdg.balanceOf(borrower);
        vm.prank(borrower);
        uint256 loanId = fc.acceptOffer(offerId);
        assertEq(loanId, 1);
        assertEq(usdg.balanceOf(borrower) - bBefore, 10_000e6);
        assertEq(weth.balanceOf(address(fc)), 10e18);

        OrreryFixedCredit.Loan memory l = fc.getLoan(loanId);
        assertEq(l.lender, lender);
        assertEq(l.borrower, borrower);
        assertEq(l.maturity, block.timestamp + 30 days);
        assertEq(l.interestUsdg, 65_753_425);
        assertTrue(l.fromOffer);
        assertEq(l.sourceId, offerId);
        assertEq(uint8(l.status), uint8(OrreryFixedCredit.LoanStatus.Active));
        OrreryFixedCredit.Offer memory o = fc.getOffer(offerId);
        assertEq(uint8(o.status), uint8(OrreryFixedCredit.OrderStatus.Accepted));
        assertEq(o.loanId, loanId);
        assertEq(fc.repaymentAmount(loanId), 10_065_753_425);

        skip(10 days);
        uint256 lBefore = usdg.balanceOf(lender);
        vm.expectEmit(true, true, true, true);
        emit FixedLoanRepaid(loanId, borrower, borrower, 10_000e6, 65_753_425, 59_178_082, 6_575_343);
        vm.prank(borrower);
        fc.repayFixedLoan(loanId);
        assertEq(usdg.balanceOf(lender) - lBefore, 10_000e6 + 59_178_082);
        assertEq(usdg.balanceOf(address(router)), 6_575_343);
        assertEq(router.revenueBySource(IFeeBurnRouter.FeeSource.FIXED_CREDIT), 6_575_343);
        assertEq(weth.balanceOf(borrower), 1000e18);
        assertEq(usdg.balanceOf(address(fc)), 0);
        assertEq(uint8(fc.getLoan(loanId).status), uint8(OrreryFixedCredit.LoanStatus.Repaid));

        vm.prank(borrower);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.LoanNotActive.selector, loanId));
        fc.repayFixedLoan(loanId);

        (uint256[] memory offers,, uint256[] memory loansL) = fc.idsOf(lender);
        assertEq(offers.length, 1);
        assertEq(loansL.length, 1);
        (,, uint256[] memory loansB) = fc.idsOf(borrower);
        assertEq(loansB[0], loanId);
        assertEq(fc.offerCount(), 1);
        assertEq(fc.loanCount(), 1);
    }

    function test_offer_validation() public {
        OrreryFixedCredit.FixedOffer memory o = _offer();
        vm.startPrank(lender);
        o.aprBps = 99;
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.InvalidApr.selector, uint16(99)));
        fc.createLenderOffer(o);
        o.aprBps = 5001;
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.InvalidApr.selector, uint16(5001)));
        fc.createLenderOffer(o);
        o.aprBps = 100;
        o.durationSeconds = 7 days - 1;
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.InvalidDuration.selector, uint32(7 days - 1)));
        fc.createLenderOffer(o);
        o.durationSeconds = 365 days + 1;
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.InvalidDuration.selector, uint32(365 days + 1)));
        fc.createLenderOffer(o);
        o.durationSeconds = 365 days;
        o.expiry = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.InvalidExpiry.selector, uint64(block.timestamp)));
        fc.createLenderOffer(o);
        o.expiry = uint64(block.timestamp + 1);
        o.principalUsdg = 0;
        vm.expectRevert(OrreryFixedCredit.ZeroAmount.selector);
        fc.createLenderOffer(o);
        o.principalUsdg = 1;
        o.collateralAmountRaw = 0;
        vm.expectRevert(OrreryFixedCredit.ZeroAmount.selector);
        fc.createLenderOffer(o);
        o.collateralAmountRaw = 1;
        // hard-denied, disabled, unknown, USDG itself
        address denied = 0xd3FCec4E6C6bF5D7369A912Dd52AB810F9b266d1;
        o.collateralToken = denied;
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.IneligibleCollateral.selector, denied));
        fc.createLenderOffer(o);
        o.collateralToken = address(usdg);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.IneligibleCollateral.selector, address(usdg)));
        fc.createLenderOffer(o);
        o.collateralToken = address(0xBEEF);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.IneligibleCollateral.selector, address(0xBEEF)));
        fc.createLenderOffer(o);
        vm.stopPrank();
        registry.setAsset(address(weth), false, 18);
        o.collateralToken = address(weth);
        vm.prank(lender);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.IneligibleCollateral.selector, address(weth)));
        fc.createLenderOffer(o);
    }

    function test_acceptOffer_reverts() public {
        vm.prank(lender);
        uint256 id = fc.createLenderOffer(_offer());
        vm.prank(lender);
        vm.expectRevert(OrreryFixedCredit.SelfMatch.selector);
        fc.acceptOffer(id);
        vm.expectRevert(OrreryFixedCredit.OrderNotOpen.selector);
        fc.acceptOffer(99);
        // collateral disabled after offer creation
        registry.setAsset(address(weth), false, 18);
        vm.prank(borrower);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.IneligibleCollateral.selector, address(weth)));
        fc.acceptOffer(id);
        registry.setAsset(address(weth), true, 18);
        // expired
        skip(7 days + 1);
        vm.prank(borrower);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.OrderExpired.selector, _offer().expiry - 7 days - 1));
        fc.acceptOffer(id);
        // expired offers can still be cancelled
        vm.prank(stranger);
        vm.expectRevert(OrreryFixedCredit.NotMaker.selector);
        fc.cancelLenderOffer(id);
        uint256 before = usdg.balanceOf(lender);
        vm.prank(lender);
        fc.cancelLenderOffer(id);
        assertEq(usdg.balanceOf(lender) - before, 10_000e6);
        vm.prank(lender);
        vm.expectRevert(OrreryFixedCredit.OrderNotOpen.selector);
        fc.cancelLenderOffer(id);
        vm.prank(borrower);
        vm.expectRevert(OrreryFixedCredit.OrderNotOpen.selector);
        fc.acceptOffer(id);
    }

    // ------------------------------------------------------------------------------------------------------------
    // requests
    // ------------------------------------------------------------------------------------------------------------

    function test_request_accept_default() public {
        vm.prank(borrower);
        uint256 reqId = fc.createBorrowerRequest(_request());
        assertEq(weth.balanceOf(address(fc)), 5e18);
        OrreryFixedCredit.Request memory r = fc.getRequest(reqId);
        assertEq(r.borrower, borrower);
        assertEq(fc.requestCount(), 1);

        vm.prank(borrower);
        vm.expectRevert(OrreryFixedCredit.SelfMatch.selector);
        fc.acceptRequest(reqId);

        uint256 bBefore = usdg.balanceOf(borrower);
        vm.prank(lender);
        uint256 loanId = fc.acceptRequest(reqId);
        assertEq(usdg.balanceOf(borrower) - bBefore, 5_000e6);
        OrreryFixedCredit.Loan memory l = fc.getLoan(loanId);
        assertFalse(l.fromOffer);
        assertEq(l.lender, lender);
        assertEq(l.interestUsdg, fc.interestFor(5_000e6, 1200, 90 days));

        // default claim strictly after maturity + 24h, lender only
        vm.warp(l.maturity + 24 hours);
        vm.prank(lender);
        vm.expectRevert(
            abi.encodeWithSelector(OrreryFixedCredit.GracePeriodNotOver.selector, uint256(l.maturity) + 24 hours)
        );
        fc.claimDefaultCollateral(loanId);
        skip(1);
        vm.prank(stranger);
        vm.expectRevert(OrreryFixedCredit.NotLender.selector);
        fc.claimDefaultCollateral(loanId);
        vm.prank(lender);
        fc.claimDefaultCollateral(loanId);
        assertEq(weth.balanceOf(lender), 5e18);
        assertEq(uint8(fc.getLoan(loanId).status), uint8(OrreryFixedCredit.LoanStatus.Defaulted));
        vm.prank(borrower);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.LoanNotActive.selector, loanId));
        fc.repayFixedLoan(loanId);
    }

    function test_lateRepayBeforeClaim_and_thirdPartyRepay() public {
        vm.prank(borrower);
        uint256 reqId = fc.createBorrowerRequest(_request());
        vm.prank(lender);
        uint256 loanId = fc.acceptRequest(reqId);
        skip(200 days); // past maturity + grace, lender has not claimed
        usdg.mint(stranger, 10_000e6);
        vm.startPrank(stranger);
        usdg.approve(address(fc), type(uint256).max);
        fc.repayFixedLoan(loanId);
        vm.stopPrank();
        assertEq(weth.balanceOf(borrower), 1000e18); // collateral back to borrower, not payer
        vm.prank(lender);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.LoanNotActive.selector, loanId));
        fc.claimDefaultCollateral(loanId);
    }

    function test_cancelRequest() public {
        vm.prank(borrower);
        uint256 reqId = fc.createBorrowerRequest(_request());
        vm.prank(lender);
        vm.expectRevert(OrreryFixedCredit.NotMaker.selector);
        fc.cancelBorrowerRequest(reqId);
        vm.prank(borrower);
        fc.cancelBorrowerRequest(reqId);
        assertEq(weth.balanceOf(borrower), 1000e18);
        vm.prank(lender);
        vm.expectRevert(OrreryFixedCredit.OrderNotOpen.selector);
        fc.acceptRequest(reqId);
        skip(4 days);
        vm.prank(borrower);
        uint256 r2 = fc.createBorrowerRequest(_request());
        skip(3 days + 1);
        vm.prank(lender);
        vm.expectPartialRevert(OrreryFixedCredit.OrderExpired.selector);
        fc.acceptRequest(r2);
    }

    // ------------------------------------------------------------------------------------------------------------
    // pause & robustness
    // ------------------------------------------------------------------------------------------------------------

    function test_pause_blocksOnlyNewActivity() public {
        vm.prank(lender);
        uint256 offerId = fc.createLenderOffer(_offer());
        vm.prank(borrower);
        uint256 reqId = fc.createBorrowerRequest(_request());
        vm.prank(lender);
        uint256 loanId = fc.acceptRequest(reqId);
        vm.prank(lender);
        uint256 offer2 = fc.createLenderOffer(_offer());

        vm.prank(stranger);
        vm.expectRevert(GuardedPause.NotGuardianOrOwner.selector);
        fc.pauseNewActivity();
        vm.prank(guardian);
        fc.pauseNewActivity();

        vm.startPrank(lender);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        fc.createLenderOffer(_offer());
        vm.stopPrank();
        vm.startPrank(borrower);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        fc.createBorrowerRequest(_request());
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        fc.acceptOffer(offerId);
        vm.stopPrank();

        // never paused: repay, cancel, default claim
        vm.prank(borrower);
        fc.repayFixedLoan(loanId);
        vm.prank(lender);
        fc.cancelLenderOffer(offer2);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        vm.prank(guardian);
        fc.unpauseNewActivity();
        vm.prank(gov);
        fc.unpauseNewActivity();
        vm.prank(borrower);
        fc.acceptOffer(offerId);
    }

    function test_frozenLender_paymentCreditedNotBlocking() public {
        vm.prank(lender);
        uint256 offerId = fc.createLenderOffer(_offer());
        vm.prank(borrower);
        uint256 loanId = fc.acceptOffer(offerId);
        usdg.setFrozen(lender, true);
        vm.prank(borrower);
        fc.repayFixedLoan(loanId);
        uint256 owed = 10_000e6 + 59_178_082;
        assertEq(fc.creditedUsdg(lender), owed);
        assertEq(weth.balanceOf(borrower), 1000e18);
        usdg.setFrozen(lender, false);
        address to = makeAddr("lenderCold");
        vm.prank(lender);
        assertEq(fc.withdrawCredited(to), owed);
        assertEq(usdg.balanceOf(to), owed);
        vm.prank(lender);
        vm.expectRevert(OrreryFixedCredit.ZeroAmount.selector);
        fc.withdrawCredited(to);
        vm.prank(lender);
        vm.expectRevert(OrreryFixedCredit.ZeroAddress.selector);
        fc.withdrawCredited(address(0));
    }

    function test_feeOnTransferCollateralRejected() public {
        LpMockFeeOnTransferERC20 fot = new LpMockFeeOnTransferERC20();
        registry.setAsset(address(fot), true, 18);
        fot.mint(borrower, 100e18);
        OrreryFixedCredit.FixedRequest memory r = _request();
        r.collateralToken = address(fot);
        vm.startPrank(borrower);
        fot.approve(address(fc), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(OrreryFixedCredit.TransferAmountMismatch.selector, 5e18, 5e18 - 5e16));
        fc.createBorrowerRequest(r);
        vm.stopPrank();
    }

    function test_constructor_zeroAddress() public {
        vm.expectRevert(OrreryFixedCredit.ZeroAddress.selector);
        new OrreryFixedCredit(gov, guardian, IERC20(address(0)), registry, router);
    }
}
