// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {CoreBase} from "./CoreBase.sol";
import {OrreryVault} from "../../../src/core/OrreryVault.sol";
import {GuardedPause} from "../../../src/common/GuardedPause.sol";
import {IFeeBurnRouter} from "../../../src/interfaces/IFeeBurnRouter.sol";

contract OrreryVaultTest is CoreBase {
    address internal borrowerContract = makeAddr("borrowerContract");

    function setUp() public override {
        super.setUp();
        vm.prank(owner);
        vault.setBorrower(borrowerContract, true);
        usdg.mint(borrowerContract, 10_000_000e6);
        vm.prank(borrowerContract);
        usdg.approve(address(vault), type(uint256).max);
    }

    function _vaultBorrow(uint256 amount) internal {
        vm.prank(borrowerContract);
        vault.borrowFor(borrowerContract, amount);
    }

    function test_metadataAndDefaults() public view {
        assertEq(vault.name(), "Orrery USDG Vault");
        assertEq(vault.symbol(), "orUSDG");
        assertEq(vault.decimals(), 12);
        assertEq(vault.asset(), address(usdg));
        assertEq(vault.borrowIndex(), 1e27);
        assertEq(vault.reserveFactorBps(), 1000);
        assertEq(vault.baseRateRay(), 0.02e27);
        assertEq(vault.kinkUtilizationWad(), 0.8e18);
        assertEq(vault.slope1Ray(), 0.06e27);
        assertEq(vault.slope2Ray(), 0.45e27);
        assertEq(vault.totalAssets(), LENDER_DEPOSIT);
        assertEq(vault.balanceOf(lender), LENDER_DEPOSIT * 1e6);
    }

    function test_constructor_zeroUsdg() public {
        vm.expectRevert();
        new OrreryVault(address(0), address(feeRouter), owner, guardian);
    }

    function test_rateCurve() public {
        assertEq(vault.borrowRateAtUtilization(0), 0.02e27);
        assertEq(vault.borrowRateAtUtilization(0.4e18), 0.05e27);
        assertEq(vault.borrowRateAtUtilization(0.8e18), 0.08e27);
        assertEq(vault.borrowRateAtUtilization(0.9e18), 0.305e27);
        assertEq(vault.borrowRateAtUtilization(1e18), 0.53e27);
        assertEq(vault.borrowRateAtUtilization(2e18), 0.53e27);

        _vaultBorrow(800_000e6);
        assertEq(vault.utilizationWad(), 0.8e18);
        assertEq(vault.borrowRatePerYearRay(), 0.08e27);
        // supply = 8% * 0.8 * 0.9 = 5.76%
        assertEq(vault.supplyRatePerYearRay(), 0.0576e27);
        assertEq(vault.availableLiquidity(), 200_000e6);
    }

    function test_accrueInterest_oneYearAtKink() public {
        _vaultBorrow(800_000e6);
        vm.warp(block.timestamp + 365 days);
        uint256 viewIndex = vault.currentBorrowIndex();
        uint256 viewAssets = vault.totalAssets();
        vault.accrueInterest();

        uint256 perSecond = uint256(0.08e27) / 365 days;
        uint256 factor = perSecond * 365 days;
        uint256 interest = (800_000e6 * factor + 1e27 - 1) / 1e27;
        uint256 fee = (interest * 1000 + 9999) / 10_000;
        assertEq(vault.totalBorrows(), 800_000e6 + interest);
        assertEq(vault.accruedProtocolFeesUsdg(), fee);
        assertEq(vault.borrowIndex(), 1e27 + (1e27 * factor + 1e27 - 1) / 1e27);
        assertEq(vault.borrowIndex(), viewIndex);
        assertEq(vault.totalAssets(), viewAssets);
        assertEq(vault.totalAssets(), LENDER_DEPOSIT + interest - fee);
        assertApproxEqRel(interest, 64_000e6, 1e12);
    }

    function test_accrue_noBorrowsOnlyUpdatesTime() public {
        vm.warp(block.timestamp + 1000);
        vault.accrueInterest();
        assertEq(vault.lastAccrualTime(), block.timestamp);
        assertEq(vault.borrowIndex(), 1e27);
    }

    function test_sweepProtocolFees_pushModel() public {
        _vaultBorrow(500_000e6);
        vm.warp(block.timestamp + 30 days);
        vault.accrueInterest();
        uint256 fees = vault.accruedProtocolFeesUsdg();
        assertGt(fees, 0);
        uint256 assetsBefore = vault.totalAssets();

        vm.expectEmit(true, false, false, true, address(vault));
        emit OrreryVault.ProtocolFeesSwept(address(feeRouter), fees);
        uint256 swept = vault.sweepProtocolFees();
        assertEq(swept, fees);
        assertEq(usdg.balanceOf(address(feeRouter)), fees);
        assertEq(feeRouter.notificationsLength(), 1);
        (address sender, address token, uint256 amount, IFeeBurnRouter.FeeSource src) = feeRouter.notifications(0);
        assertEq(sender, address(vault));
        assertEq(token, address(usdg));
        assertEq(amount, fees);
        assertEq(uint8(src), uint8(IFeeBurnRouter.FeeSource.CREDIT));
        assertEq(vault.accruedProtocolFeesUsdg(), 0);
        assertEq(vault.totalAssets(), assetsBefore);
        assertEq(vault.sweepProtocolFees(), 0);
    }

    function test_sweep_revertsWithoutRouter() public {
        OrreryVault v = new OrreryVault(address(usdg), address(0), owner, guardian);
        vm.expectRevert(OrreryVault.FeeBurnRouterNotSet.selector);
        v.sweepProtocolFees();
    }

    function test_repayFrom_sweepsFees_andRouterFailureNeverBlocksRepay() public {
        _vaultBorrow(500_000e6);
        vm.warp(block.timestamp + 30 days);
        feeRouter.setShouldRevert(true);
        vm.prank(borrowerContract);
        vault.repayFrom(borrowerContract, 100_000e6);
        uint256 fees = vault.accruedProtocolFeesUsdg();
        assertGt(fees, 0, "fees kept when router reverts");
        assertEq(usdg.balanceOf(address(feeRouter)), 0);

        feeRouter.setShouldRevert(false);
        vm.warp(block.timestamp + 1);
        vm.prank(borrowerContract);
        vault.repayFrom(borrowerContract, 1e6);
        assertEq(vault.accruedProtocolFeesUsdg(), 0);
        assertGt(usdg.balanceOf(address(feeRouter)), fees);
    }

    function test_repayFrom_moreThanTotalBorrowsClampsToZero() public {
        _vaultBorrow(1000e6);
        vm.prank(borrowerContract);
        vault.repayFrom(borrowerContract, 2000e6);
        assertEq(vault.totalBorrows(), 0);
    }

    function test_onlyBorrower() public {
        vm.expectRevert(abi.encodeWithSelector(OrreryVault.NotAuthorizedBorrower.selector, alice));
        vm.prank(alice);
        vault.borrowFor(alice, 1);
        vm.expectRevert(abi.encodeWithSelector(OrreryVault.NotAuthorizedBorrower.selector, alice));
        vm.prank(alice);
        vault.repayFrom(alice, 1);
        vm.expectRevert(abi.encodeWithSelector(OrreryVault.NotAuthorizedBorrower.selector, alice));
        vm.prank(alice);
        vault.realizeBadDebt(1);
        vm.expectRevert(OrreryVault.OnlySelf.selector);
        vault.sweepProtocolFeesFromSelf();
    }

    function test_borrowFor_validation() public {
        vm.startPrank(borrowerContract);
        vm.expectRevert(OrreryVault.ZeroAmount.selector);
        vault.borrowFor(alice, 0);
        vm.expectRevert(OrreryVault.ZeroAddress.selector);
        vault.borrowFor(address(0), 1);
        vm.expectRevert(
            abi.encodeWithSelector(OrreryVault.InsufficientLiquidity.selector, LENDER_DEPOSIT + 1, LENDER_DEPOSIT)
        );
        vault.borrowFor(alice, LENDER_DEPOSIT + 1);
        vm.expectRevert(OrreryVault.ZeroAmount.selector);
        vault.repayFrom(alice, 0);
        vm.expectRevert(OrreryVault.ZeroAmount.selector);
        vault.realizeBadDebt(0);
        vm.stopPrank();
    }

    function test_pause_blocksOnlyNewActivity() public {
        _vaultBorrow(100_000e6);
        vm.prank(guardian);
        vault.pauseNewActivity();
        assertTrue(vault.newActivityPaused());
        assertEq(vault.maxDeposit(alice), 0);
        assertEq(vault.maxMint(alice), 0);

        usdg.mint(alice, 1000e6);
        vm.startPrank(alice);
        usdg.approve(address(vault), type(uint256).max);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        vault.deposit(1000e6, alice);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        vault.mint(1e12, alice);
        vm.stopPrank();

        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        _vaultBorrow(1);

        // repay, withdraw, redeem remain available
        vm.prank(borrowerContract);
        vault.repayFrom(borrowerContract, 50_000e6);
        vm.startPrank(lender);
        vault.withdraw(10_000e6, lender, lender);
        vault.redeem(vault.balanceOf(lender) / 10, lender, lender);
        vm.stopPrank();

        // guardian cannot unpause; owner can
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        vm.prank(guardian);
        vault.unpauseNewActivity();
        vm.expectRevert(GuardedPause.NotGuardianOrOwner.selector);
        vm.prank(alice);
        vault.pauseNewActivity();
        vm.prank(owner);
        vault.unpauseNewActivity();
        vm.prank(alice);
        vault.deposit(1000e6, alice);
    }

    function test_withdraw_cappedByAvailableLiquidity() public {
        _vaultBorrow(900_000e6);
        assertEq(vault.maxWithdraw(lender), 100_000e6);
        uint256 maxR = vault.maxRedeem(lender);
        assertEq(vault.previewRedeem(maxR) <= 100_000e6, true);
        vm.prank(lender);
        vm.expectRevert();
        vault.withdraw(100_000e6 + 1, lender, lender);
        vm.prank(lender);
        vault.withdraw(100_000e6, lender, lender);
        assertEq(vault.availableLiquidity(), 0);
        assertGe(vault.totalAssets(), vault.totalBorrows());
    }

    function test_feesCappedByIdleCash_invariantHoldsAtFullUtilization() public {
        _vaultBorrow(LENDER_DEPOSIT);
        assertEq(vault.availableLiquidity(), 0);
        vm.warp(block.timestamp + 365 days);
        vault.accrueInterest();
        assertEq(vault.accruedProtocolFeesUsdg(), 0, "no idle cash to reserve");
        assertGe(vault.totalAssets(), vault.totalBorrows());
        // utilization is 100% => 53% APR, all of it to lenders
        assertApproxEqRel(vault.totalAssets(), LENDER_DEPOSIT * 153 / 100, 1e15);
    }

    function test_realizeBadDebt_hitsLenders() public {
        _vaultBorrow(100_000e6);
        uint256 before = vault.totalAssets();
        vm.expectEmit(true, false, false, true, address(vault));
        emit OrreryVault.BadDebtRealized(borrowerContract, 40_000e6, 60_000e6);
        vm.prank(borrowerContract);
        vault.realizeBadDebt(40_000e6);
        assertEq(vault.totalBorrows(), 60_000e6);
        assertEq(vault.totalAssets(), before - 40_000e6);
        vm.prank(borrowerContract);
        vault.realizeBadDebt(1_000_000e6);
        assertEq(vault.totalBorrows(), 0);
    }

    function test_admin_setters() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(OrreryVault.ReserveFactorTooHigh.selector, uint16(2001)));
        vault.setReserveFactor(2001);
        vault.setReserveFactor(2000);
        assertEq(vault.reserveFactorBps(), 2000);

        vm.expectRevert(OrreryVault.InvalidRateModel.selector);
        vault.setRateModel(0.02e27, 0, 0.06e27, 0.45e27);
        vm.expectRevert(OrreryVault.InvalidRateModel.selector);
        vault.setRateModel(0.02e27, 1e18, 0.06e27, 0.45e27);
        vm.expectRevert(OrreryVault.InvalidRateModel.selector);
        vault.setRateModel(5e27, 0.8e18, 5e27, 1e27);
        vm.expectRevert(OrreryVault.InvalidRateModel.selector);
        vault.setRateModel(11e27, 0.8e18, 0, 0);
        vault.setRateModel(0.01e27, 0.9e18, 0.04e27, 1e27);
        assertEq(vault.kinkUtilizationWad(), 0.9e18);

        vm.expectRevert(OrreryVault.ZeroAddress.selector);
        vault.setFeeBurnRouter(address(0));
        vault.setFeeBurnRouter(alice);
        assertEq(vault.feeBurnRouter(), alice);

        vm.expectRevert(OrreryVault.ZeroAddress.selector);
        vault.setBorrower(address(0), true);
        vault.setBorrower(borrowerContract, false);
        assertFalse(vault.isAuthorizedBorrower(borrowerContract));

        vault.setPauseGuardian(bob);
        assertEq(vault.pauseGuardian(), bob);
        vm.stopPrank();

        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setReserveFactor(1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setRateModel(0.01e27, 0.9e18, 0.04e27, 1e27);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setFeeBurnRouter(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setBorrower(alice, true);
        vm.stopPrank();
    }

    function test_reserveFactorChangeAccruesFirst() public {
        _vaultBorrow(500_000e6);
        vm.warp(block.timestamp + 10 days);
        uint256 expectedIndex = vault.currentBorrowIndex();
        vm.prank(owner);
        vault.setReserveFactor(0);
        assertEq(vault.borrowIndex(), expectedIndex);
        assertEq(vault.lastAccrualTime(), block.timestamp);
    }

    function test_inflationAttackMitigated() public {
        OrreryVault v = new OrreryVault(address(usdg), address(feeRouter), owner, guardian);
        address attacker = makeAddr("attacker");
        usdg.mint(attacker, 1_000_001e6);
        vm.startPrank(attacker);
        usdg.approve(address(v), type(uint256).max);
        v.deposit(1, attacker);
        assertTrue(usdg.transfer(address(v), 1_000_000e6));
        vm.stopPrank();

        usdg.mint(alice, 10_000e6);
        vm.startPrank(alice);
        usdg.approve(address(v), type(uint256).max);
        uint256 shares = v.deposit(10_000e6, alice);
        vm.stopPrank();
        assertGt(shares, 0);
        // victim loses at most a negligible fraction thanks to 1e6 virtual shares
        assertApproxEqRel(v.previewRedeem(shares), 10_000e6, 0.01e18);
    }

    function test_depositWithdrawRoundTripAccruesInterestToLenders() public {
        _vaultBorrow(800_000e6);
        vm.warp(block.timestamp + 180 days);
        uint256 owed = vault.currentTotalBorrows();
        vm.prank(borrowerContract);
        vault.repayFrom(borrowerContract, owed);
        assertEq(vault.totalBorrows(), 0);
        uint256 lenderShares = vault.balanceOf(lender);
        uint256 redeemable = vault.previewRedeem(lenderShares);
        assertGt(redeemable, LENDER_DEPOSIT);
        vm.prank(lender);
        vault.redeem(lenderShares, lender, lender);
        assertEq(usdg.balanceOf(lender), redeemable);
        assertGe(usdg.balanceOf(address(vault)), vault.accruedProtocolFeesUsdg());
    }
}
