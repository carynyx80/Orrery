// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {CoreBase} from "./CoreBase.sol";
import {OrreryCredit} from "../../../src/core/OrreryCredit.sol";
import {OrreryVault} from "../../../src/core/OrreryVault.sol";
import {GuardedPause} from "../../../src/common/GuardedPause.sol";
import {IAssetRegistry} from "../../../src/interfaces/IAssetRegistry.sol";
import {IOrreryPriceOracle} from "../../../src/interfaces/IOrreryPriceOracle.sol";
import {IPermit2AllowanceTransfer} from "../../../src/core/interfaces/IPermit2AllowanceTransfer.sol";
import {MockERC20} from "../../mocks/core/MockERC20.sol";
import {MockSwapRouter} from "../../mocks/core/MockSwapRouter.sol";

contract OrreryCreditTest is CoreBase {
    // ---------------- deposits ----------------

    function test_depositCollateral() public {
        weth.mint(alice, 10e18);
        vm.startPrank(alice);
        weth.approve(address(credit), 10e18);
        vm.expectEmit(true, true, false, true, address(credit));
        emit OrreryCredit.CollateralDeposited(alice, address(weth), 10e18, 10e18);
        credit.depositCollateral(address(weth), 10e18);
        vm.stopPrank();

        assertEq(credit.collateralOf(alice, address(weth)), 10e18);
        assertEq(credit.totalCollateralRaw(address(weth)), 10e18);
        (address[] memory tokens, uint256[] memory amounts) = credit.accountCollateral(alice);
        assertEq(tokens.length, 1);
        assertEq(tokens[0], address(weth));
        assertEq(amounts[0], 10e18);
        assertEq(credit.borrowPowerUsdWad(alice), 15_000e18);
        assertEq(credit.liquidationValueUsdWad(alice), 16_400e18);
        assertEq(credit.healthFactorWad(alice), type(uint256).max);
        assertEq(credit.maxBorrowUsdg(alice), 15_000e6);
    }

    function test_deposit_rejections() public {
        address denied = 0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101;
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied));
        credit.depositCollateral(denied, 1);
        vm.expectRevert(OrreryCredit.ZeroAmount.selector);
        credit.depositCollateral(address(weth), 0);
        MockERC20 rando = new MockERC20("R", "R", 18);
        vm.expectRevert(abi.encodeWithSelector(OrreryCredit.AssetNotEnabled.selector, address(rando)));
        credit.depositCollateral(address(rando), 1);
        vm.stopPrank();

        // supply cap: 25 cbBTC
        cbbtc.mint(alice, 26e8);
        vm.startPrank(alice);
        cbbtc.approve(address(credit), type(uint256).max);
        credit.depositCollateral(address(cbbtc), 25e8);
        vm.expectRevert(abi.encodeWithSelector(OrreryCredit.SupplyCapExceeded.selector, address(cbbtc), 25e8 + 1, 25e8));
        credit.depositCollateral(address(cbbtc), 1);
        vm.stopPrank();
    }

    function test_deposit_tooManyAssets() public {
        for (uint256 i; i < credit.MAX_COLLATERAL_ASSETS() - 3; ++i) {
            MockERC20 t = new MockERC20("T", "T", 18);
            vm.prank(owner);
            registry.setAssetConfig(
                address(t), _cfg(false, 18, 5000, 6000, 500, 1e30, address(wethFeed), address(0), 3600)
            );
            _deposit(alice, t, 1e18);
        }
        _deposit(alice, weth, 1e18);
        _deposit(alice, cbbtc, 1e8);
        _deposit(alice, nvda, 1e18);
        MockERC20 extra = new MockERC20("X", "X", 18);
        vm.prank(owner);
        registry.setAssetConfig(
            address(extra), _cfg(false, 18, 5000, 6000, 500, 1e30, address(wethFeed), address(0), 3600)
        );
        extra.mint(alice, 1e18);
        vm.startPrank(alice);
        extra.approve(address(credit), 1e18);
        vm.expectRevert(OrreryCredit.TooManyCollateralAssets.selector);
        credit.depositCollateral(address(extra), 1e18);
        vm.stopPrank();
    }

    function test_depositWithPermit2() public {
        weth.mint(alice, 5e18);
        vm.prank(alice);
        weth.approve(address(permit2), type(uint256).max);
        IPermit2AllowanceTransfer.PermitSingle memory p = IPermit2AllowanceTransfer.PermitSingle({
            details: IPermit2AllowanceTransfer.PermitDetails({
                token: address(weth), amount: uint160(5e18), expiration: uint48(block.timestamp + 1 hours), nonce: 0
            }),
            spender: address(credit),
            sigDeadline: block.timestamp + 1 hours
        });
        vm.prank(alice);
        credit.depositCollateralWithPermit2(address(weth), 5e18, p, hex"");
        assertEq(credit.collateralOf(alice, address(weth)), 5e18);

        p.spender = bob;
        vm.expectRevert(OrreryCredit.InvalidPermit.selector);
        vm.prank(alice);
        credit.depositCollateralWithPermit2(address(weth), 1, p, hex"");
        p.spender = address(credit);
        vm.expectRevert(OrreryCredit.AmountTooLarge.selector);
        vm.prank(alice);
        credit.depositCollateralWithPermit2(address(weth), uint256(type(uint160).max) + 1, p, hex"");
    }

    // ---------------- withdraw ----------------

    function test_withdraw() public {
        _deposit(alice, weth, 10e18);
        _borrow(alice, 10_000e6);
        vm.startPrank(alice);
        // need 10_000 / 0.75 = 13_333.33 USD => 6.6667 WETH must stay
        vm.expectRevert();
        credit.withdrawCollateral(address(weth), 3.4e18, alice);
        vm.expectEmit(true, true, true, true, address(credit));
        emit OrreryCredit.CollateralWithdrawn(alice, address(weth), bob, 3e18, 7e18);
        credit.withdrawCollateral(address(weth), 3e18, bob);
        vm.expectRevert(abi.encodeWithSelector(OrreryCredit.InsufficientCollateral.selector, address(weth), 8e18, 7e18));
        credit.withdrawCollateral(address(weth), 8e18, alice);
        vm.expectRevert(OrreryCredit.ZeroAmount.selector);
        credit.withdrawCollateral(address(weth), 0, alice);
        vm.expectRevert(OrreryCredit.ZeroAddress.selector);
        credit.withdrawCollateral(address(weth), 1, address(0));
        vm.stopPrank();
        assertEq(weth.balanceOf(bob), 3e18);
    }

    function test_withdrawAllWithoutDebtRemovesToken() public {
        _deposit(alice, weth, 1e18);
        vm.prank(alice);
        credit.withdrawCollateral(address(weth), 1e18, alice);
        assertEq(credit.accountTokensLength(alice), 0);
        assertEq(credit.totalCollateralRaw(address(weth)), 0);
    }

    // ---------------- borrow ----------------

    function test_borrow_upToLtv() public {
        _deposit(alice, weth, 10e18);
        vm.expectEmit(true, true, false, true, address(credit));
        emit OrreryCredit.Borrowed(alice, alice, 15_000e6, 15_000e6 * 1e27 / 1e27, 15_000e6, 1e27);
        _borrow(alice, 15_000e6);
        assertEq(usdg.balanceOf(alice), 15_000e6);
        assertEq(credit.debtOf(alice), 15_000e6);
        assertEq(vault.totalBorrows(), 15_000e6);
        assertEq(credit.totalDebtUsdWad(alice), 15_000e18);
        assertEq(credit.maxBorrowUsdg(alice), 0);
        assertEq(credit.healthFactorWad(alice), uint256(16_400e18) * 1e18 / 15_000e18);
    }

    function test_borrow_revertsAboveLtv() public {
        _deposit(alice, weth, 10e18);
        vm.expectRevert(
            abi.encodeWithSelector(OrreryCredit.InsufficientBorrowPower.selector, 15_000e18, 15_000e18 + 1e12)
        );
        _borrow(alice, 15_000e6 + 1);
    }

    function test_borrow_validation() public {
        vm.startPrank(alice);
        vm.expectRevert(OrreryCredit.ZeroAmount.selector);
        credit.borrow(0, alice);
        vm.expectRevert(OrreryCredit.ZeroAddress.selector);
        credit.borrow(1, address(0));
        vm.expectRevert(abi.encodeWithSelector(OrreryCredit.InsufficientBorrowPower.selector, 0, 1e12));
        credit.borrow(1, alice);
        vm.stopPrank();
    }

    function test_borrow_revertsIfResultingHealthFactorBelowOne() public {
        IAssetRegistry.AssetConfig memory c = registry.getAssetConfig(address(cbbtc));
        c.maxDeviationBps = 1000;
        vm.prank(owner);
        registry.setAssetConfig(address(cbbtc), c);
        btcFeed.setAnswer(45_000e8); // within 10% breaker; liquidation price = 45_000
        _deposit(alice, cbbtc, 1e8);
        assertEq(credit.borrowPowerUsdWad(alice), 37_500e18);
        assertEq(credit.liquidationValueUsdWad(alice), 36_900e18);
        assertEq(credit.maxBorrowUsdg(alice), 36_900e6);
        vm.expectRevert(
            abi.encodeWithSelector(OrreryCredit.HealthFactorTooLow.selector, uint256(36_900e18) * 1e18 / 37_000e18)
        );
        _borrow(alice, 37_000e6);
        _borrow(alice, 36_900e6);
        assertGe(credit.healthFactorWad(alice), 1e18);
    }

    function test_borrow_revertsWhenStalePrimary() public {
        _deposit(alice, weth, 10e18);
        vm.warp(block.timestamp + 3601);
        vm.expectRevert(abi.encodeWithSelector(OrreryCredit.InsufficientBorrowPower.selector, 0, 1000e18));
        _borrow(alice, 1000e6);
    }

    function test_borrow_paused() public {
        _deposit(alice, weth, 10e18);
        vm.prank(guardian);
        credit.pauseNewActivity();
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        _borrow(alice, 1);
        vm.startPrank(alice);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        credit.depositAndBorrow(address(weth), 1, 1, alice);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        credit.borrowAndSwap(1, address(weth), 0, "");
        vm.stopPrank();
        // deposits (top-ups) and withdrawals remain available
        _deposit(alice, weth, 1e18);
        vm.prank(alice);
        credit.withdrawCollateral(address(weth), 1e18, alice);
    }

    function test_borrow_vaultPausedAlsoBlocks() public {
        _deposit(alice, weth, 10e18);
        vm.prank(guardian);
        vault.pauseNewActivity();
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        _borrow(alice, 1e6);
    }

    function test_depositAndBorrow() public {
        weth.mint(alice, 2e18);
        vm.startPrank(alice);
        weth.approve(address(credit), 2e18);
        credit.depositAndBorrow(address(weth), 2e18, 2000e6, bob);
        vm.stopPrank();
        assertEq(usdg.balanceOf(bob), 2000e6);
        assertEq(credit.debtOf(alice), 2000e6);
    }

    function test_borrowAndSwap() public {
        MockSwapRouter router = new MockSwapRouter(5e26); // 1000 USDG -> 0.5 WETH
        weth.mint(address(router), 100e18);
        vm.expectRevert(OrreryCredit.SwapRouterNotSet.selector);
        vm.prank(alice);
        credit.borrowAndSwap(1000e6, address(weth), 0, "");

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vm.prank(alice);
        credit.setSwapRouter(address(router));
        vm.prank(owner);
        credit.setSwapRouter(address(router));

        _deposit(alice, weth, 10e18);
        vm.prank(alice);
        uint256 out = credit.borrowAndSwap(1000e6, address(weth), 0.5e18, hex"beef");
        assertEq(out, 0.5e18);
        assertEq(weth.balanceOf(alice), 0.5e18);
        assertEq(router.lastRecipient(), alice);
        assertEq(router.lastPath(), hex"beef");
        assertEq(credit.debtOf(alice), 1000e6);
        assertEq(usdg.balanceOf(address(credit)), 0);
        assertEq(usdg.allowance(address(credit), address(router)), 0);

        address denied = 0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e;
        vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied));
        vm.prank(alice);
        credit.borrowAndSwap(1000e6, denied, 0, "");
    }

    // ---------------- repay ----------------

    function test_repay_thirdPartyPartialAndFull() public {
        _deposit(alice, weth, 10e18);
        _borrow(alice, 10_000e6);
        vm.warp(block.timestamp + 30 days);
        _refreshFeeds();
        uint256 debt = credit.debtOf(alice);
        assertGt(debt, 10_000e6);

        _fundAndApproveVault(bob, 20_000e6);
        vm.prank(bob);
        uint256 repaid = credit.repay(alice, 4000e6);
        assertEq(repaid, 4000e6);
        assertApproxEqAbs(credit.debtOf(alice), debt - 4000e6, 1);

        vm.prank(bob);
        repaid = credit.repay(alice, type(uint256).max);
        assertApproxEqAbs(repaid, debt - 4000e6, 1);
        assertEq(credit.debtOf(alice), 0);
        assertEq(credit.scaledDebtOf(alice), 0);
        assertEq(credit.totalScaledDebt(), 0);

        vm.expectRevert(OrreryCredit.NoDebt.selector);
        vm.prank(bob);
        credit.repay(alice, 1);
        vm.expectRevert(OrreryCredit.ZeroAmount.selector);
        vm.prank(bob);
        credit.repay(alice, 0);
    }

    function test_repay_worksWhilePaused() public {
        _deposit(alice, weth, 10e18);
        _borrow(alice, 1000e6);
        vm.startPrank(guardian);
        credit.pauseNewActivity();
        vault.pauseNewActivity();
        vm.stopPrank();
        _fundAndApproveVault(alice, 1000e6);
        vm.prank(alice);
        credit.repay(alice, type(uint256).max);
        assertEq(credit.debtOf(alice), 0);
    }

    // ---------------- stock-token rules ----------------

    function test_stock_oraclePausedRules() public {
        _deposit(alice, weth, 10e18);
        _deposit(alice, nvda, 100e18);
        // mirrors the contract: price (multiplier-adjusted) first, then value, then LTV
        // forge-lint: disable-next-line(divide-before-multiply)
        uint256 nvdaPower = (100e18 * (100e18 * NVDA_MULT / 1e18) / 1e18) * 6500 / 10_000;
        assertEq(credit.borrowPowerUsdWad(alice), 15_000e18 + nvdaPower);
        _borrow(alice, 15_000e6);

        nvda.setOraclePaused(true);
        // NVDA no longer contributes borrow power => no further borrowing against it
        assertEq(credit.borrowPowerUsdWad(alice), 15_000e18);
        vm.expectRevert(
            abi.encodeWithSelector(OrreryCredit.InsufficientBorrowPower.selector, 15_000e18, 15_000e18 + 1e12)
        );
        _borrow(alice, 1);
        // withdrawals of the paused stock token are blocked
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.IssuerOraclePaused.selector, address(nvda)));
        vm.prank(alice);
        credit.withdrawCollateral(address(nvda), 1e18, alice);
        // top-ups and repayments still work
        _deposit(alice, nvda, 1e18);
        _fundAndApproveVault(alice, 0);
        vm.prank(alice);
        credit.repay(alice, 5000e6);
        assertEq(credit.collateralOf(alice, address(nvda)), 101e18);

        nvda.setOraclePaused(false);
        vm.prank(alice);
        credit.withdrawCollateral(address(nvda), 1e18, alice);
    }

    function test_stock_multiplierChangesValueNotRawBalance() public {
        _deposit(alice, nvda, 100e18);
        uint256 before = credit.borrowPowerUsdWad(alice);
        nvda.setUiMultiplier(2e18);
        assertEq(credit.collateralOf(alice, address(nvda)), 100e18);
        assertEq(credit.borrowPowerUsdWad(alice), 100e18 * 200e18 / 1e18 * 6500 / 10_000);
        assertGt(credit.borrowPowerUsdWad(alice), before);
    }

    // ---------------- liquidation ----------------

    function _setupLiquidatable(uint256 newWethPrice) internal {
        _deposit(alice, weth, 10e18);
        _borrow(alice, 15_000e6);
        // casting to 'int256' is safe because test prices are small constants
        // forge-lint: disable-next-line(unsafe-typecast)
        wethFeed.setAnswer(int256(newWethPrice) * 1e8);
        _fundAndApproveVault(liquidator, 100_000e6);
    }

    function test_liquidate_healthyReverts() public {
        _deposit(alice, weth, 10e18);
        _borrow(alice, 15_000e6);
        _fundAndApproveVault(liquidator, 100_000e6);
        uint256 hf = credit.healthFactorWad(alice);
        vm.expectRevert(abi.encodeWithSelector(OrreryCredit.PositionHealthy.selector, hf));
        vm.prank(liquidator);
        credit.liquidate(alice, address(weth), 1000e6, 0);

        vm.expectRevert(OrreryCredit.NoDebt.selector);
        vm.prank(liquidator);
        credit.liquidate(bob, address(weth), 1000e6, 0);
        vm.expectRevert(OrreryCredit.ZeroAmount.selector);
        vm.prank(liquidator);
        credit.liquidate(alice, address(weth), 0, 0);
    }

    function test_liquidate_partialCloseFactor50() public {
        _setupLiquidatable(1800); // HF = 14_760 / 15_000 = 0.984
        uint256 hf = credit.healthFactorWad(alice);
        assertLt(hf, 1e18);
        assertGe(hf, 0.9e18);

        vm.expectEmit(true, true, true, true, address(credit));
        emit OrreryCredit.Liquidated(liquidator, alice, address(weth), 7500e6, 4.375e18, hf, 5000);
        vm.prank(liquidator);
        (uint256 repaid, uint256 seized) = credit.liquidate(alice, address(weth), 10_000e6, 0);
        assertEq(repaid, 7500e6);
        assertEq(seized, 4.375e18); // 7500 * 1.05 / 1800
        assertEq(weth.balanceOf(liquidator), 4.375e18);
        assertEq(credit.collateralOf(alice, address(weth)), 5.625e18);
        assertEq(credit.debtOf(alice), 7500e6);
        assertEq(usdg.balanceOf(liquidator), 100_000e6 - 7500e6);
        assertGt(credit.healthFactorWad(alice), hf);
    }

    function test_liquidate_fullCloseWhenDeeplyUnhealthy() public {
        _setupLiquidatable(1600); // HF = 13_120 / 15_000 = 0.8747
        vm.prank(liquidator);
        (uint256 repaid, uint256 seized) = credit.liquidate(alice, address(weth), type(uint256).max, 0);
        assertEq(repaid, 15_000e6);
        assertEq(seized, 9.84375e18);
        assertEq(credit.debtOf(alice), 0);
        assertEq(credit.collateralOf(alice, address(weth)), 0.15625e18);
    }

    function test_liquidate_dustDebtFullClose() public {
        _deposit(alice, weth, 0.05e18);
        _borrow(alice, 75e6);
        wethFeed.setAnswer(1800e8);
        _fundAndApproveVault(liquidator, 1000e6);
        vm.prank(liquidator);
        (uint256 repaid,) = credit.liquidate(alice, address(weth), type(uint256).max, 0);
        assertEq(repaid, 75e6);
        assertEq(credit.debtOf(alice), 0);
    }

    function test_liquidate_minCollateralOut() public {
        _setupLiquidatable(1800);
        vm.expectRevert(abi.encodeWithSelector(OrreryCredit.SlippageExceeded.selector, 4.375e18, 5e18));
        vm.prank(liquidator);
        credit.liquidate(alice, address(weth), 10_000e6, 5e18);
    }

    function test_liquidate_noCollateralInToken() public {
        _setupLiquidatable(1800);
        vm.expectRevert(abi.encodeWithSelector(OrreryCredit.NoCollateral.selector, address(cbbtc)));
        vm.prank(liquidator);
        credit.liquidate(alice, address(cbbtc), 1000e6, 0);
    }

    function test_liquidate_badDebtRealized() public {
        _setupLiquidatable(1000); // collateral worth 10_000 vs 15_000 debt
        uint256 assetsBefore = vault.totalAssets();
        vm.prank(liquidator);
        (uint256 repaid, uint256 seized) = credit.liquidate(alice, address(weth), type(uint256).max, 0);
        assertEq(seized, 10e18);
        assertEq(repaid, uint256(10_000e18) * 10_000 / (10_500 * 1e12)); // 9523.809523
        assertEq(credit.debtOf(alice), 0);
        assertEq(credit.scaledDebtOf(alice), 0);
        assertEq(credit.accountTokensLength(alice), 0);
        assertEq(vault.totalBorrows(), 0);
        assertEq(vault.totalAssets(), assetsBefore - (15_000e6 - repaid));
    }

    function test_liquidate_staleSecondaryDoesNotBlock_stalePrimaryBlocksBorrow() public {
        _deposit(alice, cbbtc, 1e8);
        _borrow(alice, 37_500e6);
        // secondary BTC/USD stalls, primary drops
        btcFeed.setUpdatedAt(block.timestamp - 90_000);
        cbbtcFeed.setAnswer(44_000e8); // liq value 36_080 < 37_500
        _fundAndApproveVault(liquidator, 100_000e6);
        vm.prank(liquidator);
        (uint256 repaid,) = credit.liquidate(alice, address(cbbtc), 1000e6, 0);
        assertEq(repaid, 1000e6);

        // stale primary blocks new borrows
        vm.warp(block.timestamp + 86_401);
        _deposit(alice, cbbtc, 1e8);
        vm.expectRevert();
        _borrow(alice, 1e6);
    }

    function test_realizeBadDebt_standalone() public {
        _deposit(alice, weth, 1e18);
        vm.expectRevert(OrreryCredit.CollateralRemaining.selector);
        credit.realizeBadDebt(alice);
        vm.expectRevert(OrreryCredit.NoDebt.selector);
        credit.realizeBadDebt(bob);
    }

    function test_computeSeize_capsAtBalance() public view {
        (uint256 repay, uint256 seized) = credit.computeSeize(1000e6, 2000e18, 18, 500, 1e18);
        assertEq(seized, 0.525e18);
        assertEq(repay, 1000e6);
        (repay, seized) = credit.computeSeize(10_000e6, 2000e18, 18, 500, 1e18);
        assertEq(seized, 1e18);
        assertEq(repay, uint256(2000e18) * 10_000 / (10_500 * 1e12));
        (repay, seized) = credit.computeSeize(1, 2000e18, 18, 500, 1e18);
        assertEq(seized, 525_000_000);
        (repay, seized) = credit.computeSeize(1000e6, 0, 18, 500, 1e18);
        assertEq(seized, 0);
    }

    function test_interestAccruesOnDebt() public {
        _deposit(alice, weth, 100e18);
        _borrow(alice, 100_000e6);
        vm.warp(block.timestamp + 365 days);
        uint256 debt = credit.debtOf(alice);
        // utilization 10% => 2% + 6% * 0.125 = 2.75% APR
        assertApproxEqRel(debt, 102_750e6, 1e14);
        assertGe(debt, vault.currentTotalBorrows() - 1);
        assertApproxEqAbs(credit.totalDebtUsdg(), debt, 1);
    }

    function test_constructor_zeroAddress() public {
        vm.expectRevert(OrreryCredit.ZeroAddress.selector);
        new OrreryCredit(address(0), address(oracle), address(vault), address(permit2), owner, guardian);
        vm.expectRevert(OrreryCredit.ZeroAddress.selector);
        vm.prank(owner);
        credit.setSwapRouter(address(0));
    }

    function test_unauthorizedCreditCannotBorrowFromVault() public {
        OrreryCredit rogue =
            new OrreryCredit(address(registry), address(oracle), address(vault), address(permit2), owner, guardian);
        weth.mint(alice, 1e18);
        vm.startPrank(alice);
        weth.approve(address(rogue), 1e18);
        rogue.depositCollateral(address(weth), 1e18);
        vm.expectRevert(abi.encodeWithSelector(OrreryVault.NotAuthorizedBorrower.selector, address(rogue)));
        rogue.borrow(100e6, alice);
        vm.stopPrank();
    }
}
