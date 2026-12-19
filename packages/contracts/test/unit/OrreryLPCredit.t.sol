// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";

import {OrreryLPCredit} from "../../src/core/OrreryLPCredit.sol";
import {GuardedPause} from "../../src/common/GuardedPause.sol";
import {IPositionManagerMinimal} from "../../src/interfaces/uniswap/IPositionManagerMinimal.sol";
import {LpMockERC20} from "../mocks/lp/LpMockERC20.sol";
import {LpMockRegistry} from "../mocks/lp/LpMockRegistry.sol";
import {LpMockOracle} from "../mocks/lp/LpMockOracle.sol";
import {LpMockVault} from "../mocks/lp/LpMockVault.sol";
import {LpMockPositionManager} from "../mocks/lp/LpMockPositionManager.sol";
import {LpReferenceMath} from "../mocks/lp/LpReferenceMath.sol";

contract OrreryLPCreditTest is Test {
    using PoolIdLibrary for PoolKey;

    address internal gov = makeAddr("gov");
    address internal guardian = makeAddr("guardian");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal liquidator = makeAddr("liquidator");

    LpMockERC20 internal usdg;
    LpMockERC20 internal weth;
    LpMockRegistry internal registry;
    LpMockOracle internal oracle;
    LpMockVault internal vault;
    LpMockPositionManager internal posm;
    OrreryLPCredit internal lp;
    PoolKey internal key;
    uint256 internal tokenId;
    int24 internal tickLower;
    int24 internal tickUpper;

    uint256 internal constant WETH_PRICE = 2000e18;
    uint128 internal constant LIQ = 1e15;

    event LPLocked(address indexed owner, uint256 indexed tokenId, PoolId indexed poolId, uint128 liquidity);
    event BadDebtRealized(address indexed owner, uint256 indexed tokenId, uint256 residualDebtUsdg);

    function setUp() public {
        usdg = new LpMockERC20("Global Dollar", "USDG", 6);
        weth = new LpMockERC20("WETH", "WETH", 18);
        registry = new LpMockRegistry();
        registry.setAsset(address(usdg), true, 6);
        registry.setAsset(address(weth), true, 18);
        oracle = new LpMockOracle();
        oracle.setPrice(address(usdg), 1e18);
        oracle.setPrice(address(weth), WETH_PRICE);
        vault = new LpMockVault(address(usdg));
        usdg.mint(address(vault), 10_000_000e6);
        posm = new LpMockPositionManager();
        lp = new OrreryLPCredit(gov, guardian, IPositionManagerMinimal(address(posm)), vault, registry, oracle);
        vault.setBorrower(address(lp));

        (address c0, address c1) =
            address(usdg) < address(weth) ? (address(usdg), address(weth)) : (address(weth), address(usdg));
        key = PoolKey(Currency.wrap(c0), Currency.wrap(c1), 3000, 60, IHooks(address(0)));
        vm.prank(gov);
        lp.allowPool(key);

        uint160 spot = _oracleSqrt();
        posm.setSpotSqrtPrice(key, spot);
        int24 tick = TickMath.getTickAtSqrtPrice(spot);
        int24 center = tick / 60 * 60;
        tickLower = center - 6000;
        tickUpper = center + 6000;
        tokenId = posm.mint(alice, key, tickLower, tickUpper, LIQ);
        usdg.mint(address(posm), 100_000_000e6);
        weth.mint(address(posm), 100_000e18);

        usdg.mint(alice, 1_000_000e6);
        usdg.mint(bob, 1_000_000e6);
        usdg.mint(liquidator, 1_000_000e6);
        vm.prank(alice);
        usdg.approve(address(vault), type(uint256).max);
        vm.prank(bob);
        usdg.approve(address(vault), type(uint256).max);
        vm.prank(liquidator);
        usdg.approve(address(vault), type(uint256).max);
    }

    // ------------------------------------------------------------------------------------------------------------
    // helpers
    // ------------------------------------------------------------------------------------------------------------

    function _dec(address t) internal view returns (uint8) {
        return t == address(usdg) ? 6 : 18;
    }

    function _oracleSqrt() internal view returns (uint160) {
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        return lp.oracleSqrtPriceX96(oracle.liqPrice(c0), _dec(c0), oracle.liqPrice(c1), _dec(c1));
    }

    function _setWethPrice(uint256 p) internal {
        oracle.setPrice(address(weth), p);
        posm.setSpotSqrtPrice(key, _oracleSqrt());
    }

    function _lock(uint256 borrow) internal {
        vm.startPrank(alice);
        posm.approve(address(lp), tokenId);
        lp.lockLPAndBorrow(tokenId, borrow, alice);
        vm.stopPrank();
    }

    function _maxBorrow() internal view returns (uint256) {
        (uint256 v,,,) = lp.positionValuation(tokenId, false);
        return v * 6000 / 10_000 / 1e12; // USDG at $1, 6 decimals
    }

    // ------------------------------------------------------------------------------------------------------------
    // governance
    // ------------------------------------------------------------------------------------------------------------

    function test_constructor_state() public view {
        assertEq(lp.usdg(), address(usdg));
        assertEq(lp.usdgUnit(), 1e6);
        assertEq(lp.minPartialLiquidationDebt(), 100e6);
        assertEq(lp.lpLtvBps(), 6000);
        assertEq(lp.lpLiqThresholdBps(), 7200);
        assertEq(lp.lpLiqBonusBps(), 750);
        assertEq(lp.owner(), gov);
        assertEq(lp.pauseGuardian(), guardian);
        assertTrue(lp.isPoolAllowed(key.toId()));
    }

    function test_constructor_zeroAddress() public {
        vm.expectRevert(OrreryLPCredit.ZeroAddress.selector);
        new OrreryLPCredit(gov, guardian, IPositionManagerMinimal(address(0)), vault, registry, oracle);
    }

    function test_allowPool_rejectsIneligibleCurrencies() public {
        LpMockERC20 other = new LpMockERC20("X", "X", 18);
        PoolKey memory k =
            PoolKey(Currency.wrap(address(usdg)), Currency.wrap(address(other)), 3000, 60, IHooks(address(0)));
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PoolCurrencyNotEligible.selector, address(other)));
        lp.allowPool(k);

        // native currency
        PoolKey memory kn =
            PoolKey(Currency.wrap(address(0)), Currency.wrap(address(usdg)), 3000, 60, IHooks(address(0)));
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PoolCurrencyNotEligible.selector, address(0)));
        lp.allowPool(kn);

        // hard-denied impostor (fake 18-dec WBTC) even if some registry reported it enabled
        address denied = 0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101;
        PoolKey memory kd = PoolKey(Currency.wrap(denied), Currency.wrap(address(usdg)), 3000, 60, IHooks(address(0)));
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PoolCurrencyNotEligible.selector, denied));
        lp.allowPool(kd);
    }

    function test_allowPool_onlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        lp.allowPool(key);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        lp.disallowPool(key.toId());
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        lp.setLpParams(6000, 7200, 750);
    }

    function test_setLpParams_bounds() public {
        vm.startPrank(gov);
        vm.expectRevert(OrreryLPCredit.InvalidLpParams.selector);
        lp.setLpParams(999, 7200, 750);
        vm.expectRevert(OrreryLPCredit.InvalidLpParams.selector);
        lp.setLpParams(7501, 8500, 750);
        vm.expectRevert(OrreryLPCredit.InvalidLpParams.selector);
        lp.setLpParams(6000, 6499, 750);
        vm.expectRevert(OrreryLPCredit.InvalidLpParams.selector);
        lp.setLpParams(6000, 8501, 750);
        vm.expectRevert(OrreryLPCredit.InvalidLpParams.selector);
        lp.setLpParams(6000, 7200, 99);
        vm.expectRevert(OrreryLPCredit.InvalidLpParams.selector);
        lp.setLpParams(6000, 7200, 1001);
        lp.setLpParams(7500, 8500, 1000);
        vm.stopPrank();
        assertEq(lp.lpLtvBps(), 7500);
        assertEq(lp.lpLiqThresholdBps(), 8500);
        assertEq(lp.lpLiqBonusBps(), 1000);
    }

    // ------------------------------------------------------------------------------------------------------------
    // valuation
    // ------------------------------------------------------------------------------------------------------------

    function test_valuation_matchesIndependentMath() public view {
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        uint256 p0 = oracle.liqPrice(c0);
        uint256 p1 = oracle.liqPrice(c1);
        (uint256 v, uint256 a0, uint256 a1, uint160 sp) = lp.positionValuation(tokenId, true);

        uint256 refSp = LpReferenceMath.sqrtPriceX96(p0, _dec(c0), p1, _dec(c1));
        assertApproxEqRel(uint256(sp), refSp, 1e6); // 1e-12 relative

        uint128 l = posm.getPositionLiquidity(tokenId);
        (uint256 r0, uint256 r1) = LpReferenceMath.amounts(
            refSp, TickMath.getSqrtPriceAtTick(tickLower), TickMath.getSqrtPriceAtTick(tickUpper), l
        );
        assertApproxEqAbs(a0, r0, r0 / 1e9 + 2);
        assertApproxEqAbs(a1, r1, r1 / 1e9 + 2);
        uint256 refV = r0 * p0 / 10 ** _dec(c0) + r1 * p1 / 10 ** _dec(c1);
        assertApproxEqRel(v, refV, 1e9);
        assertEq(lp.lpValueUsdWad(tokenId), v);
        // Mock pool spot == oracle price, so oracle amounts equal what removing all liquidity would pay out.
        (uint256 s0, uint256 s1) = posm.amountsAtSpot(tokenId, l);
        assertEq(a0, s0);
        assertEq(a1, s1);
    }

    function test_valuation_ignoresSpotManipulation() public {
        _lock(1000e6);
        uint256 vBefore = lp.lpValueUsdWad(tokenId);
        uint256 hfBefore = lp.healthFactorWad(tokenId);
        // Pool spot pushed to an extreme (flash-loan style) — valuation is unchanged.
        posm.setSpotSqrtPrice(key, TickMath.MIN_SQRT_PRICE + 1);
        assertEq(lp.lpValueUsdWad(tokenId), vBefore);
        assertEq(lp.healthFactorWad(tokenId), hfBefore);
    }

    // ------------------------------------------------------------------------------------------------------------
    // lock / borrow
    // ------------------------------------------------------------------------------------------------------------

    function test_lockAndBorrow() public {
        uint256 maxB = _maxBorrow();
        vm.startPrank(alice);
        posm.approve(address(lp), tokenId);
        vm.expectEmit(true, true, true, true);
        emit LPLocked(alice, tokenId, key.toId(), LIQ);
        lp.lockLPAndBorrow(tokenId, maxB - 1, bob);
        vm.stopPrank();
        assertEq(posm.ownerOf(tokenId), address(lp));
        assertEq(usdg.balanceOf(bob), 1_000_000e6 + maxB - 1);
        assertEq(lp.debtOf(tokenId), maxB - 1);
        uint256[] memory ids = lp.tokenIdsOf(alice);
        assertEq(ids.length, 1);
        assertEq(ids[0], tokenId);
        OrreryLPCredit.PositionView memory pv = lp.positionOf(tokenId);
        assertEq(pv.owner, alice);
        assertEq(pv.liquidity, LIQ);
        assertEq(PoolId.unwrap(pv.poolId), PoolId.unwrap(key.toId()));
        assertEq(pv.debtUsdg, maxB - 1);
        assertGt(lp.healthFactorWad(tokenId), 1.19e18); // 0.72/0.60
        assertLe(lp.availableToBorrow(tokenId), 1);
    }

    function test_lock_overLtvReverts() public {
        uint256 maxB = _maxBorrow();
        vm.startPrank(alice);
        posm.approve(address(lp), tokenId);
        vm.expectPartialRevert(OrreryLPCredit.InsufficientBorrowPower.selector);
        lp.lockLPAndBorrow(tokenId, maxB + 2, alice);
        vm.stopPrank();
    }

    function test_lock_reverts() public {
        // pool not allowed
        vm.prank(gov);
        lp.disallowPool(key.toId());
        vm.startPrank(alice);
        posm.approve(address(lp), tokenId);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PoolNotAllowed.selector, key.toId()));
        lp.lockLPAndBorrow(tokenId, 0, alice);
        vm.stopPrank();
        vm.prank(gov);
        lp.allowPool(key);

        // subscriber
        posm.setSubscribed(tokenId, true);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PositionHasSubscriber.selector, tokenId));
        lp.lockLPAndBorrow(tokenId, 0, alice);
        posm.setSubscribed(tokenId, false);

        // zero liquidity
        uint256 empty = posm.mint(alice, key, -600, 600, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.ZeroLiquidity.selector, empty));
        lp.lockLPAndBorrow(empty, 0, alice);

        // not the NFT owner
        vm.prank(bob);
        vm.expectRevert();
        lp.lockLPAndBorrow(tokenId, 0, bob);

        // zero recipient
        vm.prank(alice);
        vm.expectRevert(OrreryLPCredit.ZeroAddress.selector);
        lp.lockLPAndBorrow(tokenId, 1e6, address(0));
    }

    function test_lock_alreadyLockedReverts() public {
        _lock(0);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PositionAlreadyLocked.selector, tokenId));
        lp.lockLPAndBorrow(tokenId, 0, bob);
    }

    function test_borrowMore_and_ownerOnly() public {
        _lock(1000e6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.NotPositionOwner.selector, tokenId, bob));
        lp.borrowMore(tokenId, 1e6, bob);
        vm.prank(alice);
        vm.expectRevert(OrreryLPCredit.ZeroAmount.selector);
        lp.borrowMore(tokenId, 0, alice);
        vm.prank(alice);
        lp.borrowMore(tokenId, 500e6, alice);
        assertEq(lp.debtOf(tokenId), 1500e6);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PositionNotLocked.selector, 999));
        lp.borrowMore(999, 1e6, alice);
    }

    function test_borrow_blockedWhenCurrencyDisabledOrOracleStrictFails() public {
        _lock(1000e6);
        registry.setAsset(address(weth), false, 18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PoolCurrencyNotEligible.selector, address(weth)));
        lp.borrowMore(tokenId, 1e6, alice);
        registry.setAsset(address(weth), true, 18);
        oracle.setBorrowReverts(address(weth), true);
        vm.prank(alice);
        vm.expectRevert();
        lp.borrowMore(tokenId, 1e6, alice);
        // liquidation-mode views keep working
        assertGt(lp.healthFactorWad(tokenId), 1e18);
    }

    function test_pause_blocksOnlyNewActivity() public {
        _lock(1000e6);
        vm.prank(guardian);
        lp.pauseNewActivity();
        vm.prank(alice);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        lp.borrowMore(tokenId, 1e6, alice);
        uint256 id2 = posm.mint(alice, key, -600, 600, LIQ);
        vm.startPrank(alice);
        posm.approve(address(lp), id2);
        vm.expectRevert(GuardedPause.NewActivityIsPaused.selector);
        lp.lockLPAndBorrow(id2, 0, alice);
        vm.stopPrank();

        // repay + unlock + fee claim still work while paused
        posm.accrueFees(tokenId, 1, 1);
        vm.prank(alice);
        lp.claimLPFees(tokenId, alice);
        vm.prank(alice);
        lp.repayAndUnlockLP(tokenId, type(uint256).max);
        assertEq(posm.ownerOf(tokenId), alice);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        vm.prank(guardian);
        lp.unpauseNewActivity();
        vm.prank(gov);
        lp.unpauseNewActivity();
        assertFalse(lp.newActivityPaused());
    }

    // ------------------------------------------------------------------------------------------------------------
    // interest, repay, unlock
    // ------------------------------------------------------------------------------------------------------------

    function test_interestAccrual_scaledDebt() public {
        _lock(1000e6);
        vault.setRatePerSecondRay(1e27 / uint256(365 days) / 10); // ~10% simple APR per second
        skip(365 days);
        uint256 d = lp.debtOf(tokenId);
        assertApproxEqRel(d, 1100e6, 1e15);
        uint256 idx = vault.currentBorrowIndex();
        assertEq(d, Math.mulDiv(Math.mulDiv(1000e6, 1e27, 1e27, Math.Rounding.Ceil), idx, 1e27, Math.Rounding.Ceil));
    }

    function test_repayPartial_thenUnlockRequiresZeroDebt() public {
        _lock(1000e6);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.DebtOutstanding.selector, 600e6));
        lp.repayAndUnlockLP(tokenId, 400e6);
        // revert rolled back the repay
        assertEq(lp.debtOf(tokenId), 1000e6);

        // third party repays part
        vm.prank(bob);
        uint256 repaid = lp.repayLP(tokenId, 400e6);
        assertEq(repaid, 400e6);
        assertEq(lp.debtOf(tokenId), 600e6);

        // only owner can unlock
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.NotPositionOwner.selector, tokenId, bob));
        lp.repayAndUnlockLP(tokenId, type(uint256).max);

        uint256 balBefore = usdg.balanceOf(alice);
        vm.prank(alice);
        lp.repayAndUnlockLP(tokenId, type(uint256).max);
        assertEq(balBefore - usdg.balanceOf(alice), 600e6);
        assertEq(posm.ownerOf(tokenId), alice);
        assertEq(lp.tokenIdsOf(alice).length, 0);
        assertEq(lp.totalScaledDebt(), 0);
        assertEq(vault.totalBorrows(), 0);
    }

    function test_repayLP_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PositionNotLocked.selector, tokenId));
        lp.repayLP(tokenId, 1);
        _lock(0);
        vm.expectRevert(OrreryLPCredit.ZeroAmount.selector);
        lp.repayLP(tokenId, 0);
        // no debt -> repays nothing
        assertEq(lp.repayLP(tokenId, 5), 0);
        vm.prank(alice);
        lp.repayAndUnlockLP(tokenId, 0);
        assertEq(posm.ownerOf(tokenId), alice);
    }

    // ------------------------------------------------------------------------------------------------------------
    // fees
    // ------------------------------------------------------------------------------------------------------------

    function test_claimLPFees() public {
        _lock(1000e6);
        posm.accrueFees(tokenId, 123, 456);
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        vm.prank(alice);
        (uint256 f0, uint256 f1) = lp.claimLPFees(tokenId, bob);
        assertEq(f0, 123);
        assertEq(f1, 456);
        assertEq(LpMockERC20(c0).balanceOf(bob) - (c0 == address(usdg) ? 1_000_000e6 : 0), 123);
        assertEq(LpMockERC20(c1).balanceOf(bob) - (c1 == address(usdg) ? 1_000_000e6 : 0), 456);
        assertEq(posm.getPositionLiquidity(tokenId), LIQ);
        assertEq(posm.ownerOf(tokenId), address(lp));

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.NotPositionOwner.selector, tokenId, bob));
        lp.claimLPFees(tokenId, bob);
        vm.prank(alice);
        vm.expectRevert(OrreryLPCredit.ZeroAddress.selector);
        lp.claimLPFees(tokenId, address(0));
    }

    function test_claimLPFees_requiresHf105() public {
        _lock(_maxBorrow());
        // HF = 1.2 at max LTV; push debt up 15% -> HF ~1.043 < 1.05
        vault.setBorrowIndex(1.15e27);
        uint256 hf = lp.healthFactorWad(tokenId);
        assertLt(hf, 1.05e18);
        assertGt(hf, 1e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.HealthFactorTooLow.selector, hf, 1.05e18));
        lp.claimLPFees(tokenId, alice);
        vault.setBorrowIndex(1.1e27);
        assertGe(lp.healthFactorWad(tokenId), 1.05e18);
        vm.prank(alice);
        lp.claimLPFees(tokenId, alice);
    }

    // ------------------------------------------------------------------------------------------------------------
    // liquidation
    // ------------------------------------------------------------------------------------------------------------

    function test_liquidate_healthyReverts() public {
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PositionNotLocked.selector, tokenId));
        lp.liquidateLP(tokenId, 1, 0, 0);
        _lock(0);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PositionHealthy.selector, type(uint256).max));
        lp.liquidateLP(tokenId, 1, 0, 0);
        vm.prank(alice);
        lp.borrowMore(tokenId, 1000e6, alice);
        uint256 hf = lp.healthFactorWad(tokenId);
        vm.expectRevert(abi.encodeWithSelector(OrreryLPCredit.PositionHealthy.selector, hf));
        lp.liquidateLP(tokenId, 1, 0, 0);
    }

    function test_liquidate_partial_closeFactor_and_feesToOwner() public {
        uint256 borrowed = _maxBorrow();
        _lock(borrowed);
        // 1.25x debt growth: HF = 1.2/1.25 = 0.96 -> partial (50%) close
        vault.setBorrowIndex(1.25e27);
        uint256 hf = lp.healthFactorWad(tokenId);
        assertLt(hf, 1e18);
        assertGe(hf, 0.9e18);
        posm.accrueFees(tokenId, 1000, 2000);
        vm.prank(gov);
        lp.pauseNewActivity(); // liquidations are never paused

        uint256 debt = lp.debtOf(tokenId);
        uint256 valueBefore = lp.lpValueUsdWad(tokenId);
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);

        vm.prank(liquidator);
        (uint256 repaid, uint256 a0, uint256 a1) = lp.liquidateLP(tokenId, type(uint256).max, 0, 0);
        assertEq(repaid, debt * 5000 / 10_000);
        assertApproxEqAbs(lp.debtOf(tokenId), debt - repaid, 1);

        // seized value ~= repaid * 1.075 (ceil-rounded liquidity, floor-rounded amounts)
        uint256 seizedUsd = a0 * oracle.liqPrice(c0) / 10 ** _dec(c0) + a1 * oracle.liqPrice(c1) / 10 ** _dec(c1);
        uint256 expected = repaid * 1e12 * 10_750 / 10_000;
        assertApproxEqRel(seizedUsd, expected, 1e12);
        assertGt(seizedUsd + 2e12, expected - expected / 1e9);

        // remaining liquidity stays locked for the borrower
        uint128 remaining = posm.getPositionLiquidity(tokenId);
        assertGt(remaining, 0);
        assertEq(posm.ownerOf(tokenId), address(lp));
        assertApproxEqRel(lp.lpValueUsdWad(tokenId), valueBefore - seizedUsd, 1e12);
        // health improves
        assertGt(lp.healthFactorWad(tokenId), hf);

        // fees credited to owner, not seized
        assertEq(lp.claimableFees(alice, c0), 1000);
        assertEq(lp.claimableFees(alice, c1), 2000);
        vm.prank(alice);
        assertEq(lp.withdrawFees(c0, alice), 1000);
        vm.prank(alice);
        vm.expectRevert(OrreryLPCredit.ZeroAmount.selector);
        lp.withdrawFees(c0, alice);
    }

    function test_liquidate_slippageReverts() public {
        _lock(_maxBorrow());
        vault.setBorrowIndex(1.25e27);
        vm.prank(liquidator);
        vm.expectPartialRevert(OrreryLPCredit.SlippageExceeded.selector);
        lp.liquidateLP(tokenId, type(uint256).max, type(uint128).max, 0);
    }

    function test_liquidate_fullCloseBelow090() public {
        _lock(_maxBorrow());
        vault.setBorrowIndex(1.4e27); // HF ~0.857
        uint256 debt = lp.debtOf(tokenId);
        vm.prank(liquidator);
        (uint256 repaid,,) = lp.liquidateLP(tokenId, type(uint256).max, 0, 0);
        assertEq(repaid, debt);
        assertEq(lp.debtOf(tokenId), 0);
        assertGt(posm.getPositionLiquidity(tokenId), 0);
        vm.prank(alice);
        lp.repayAndUnlockLP(tokenId, 0);
        assertEq(posm.ownerOf(tokenId), alice);
    }

    function test_liquidate_insolvent_realizesBadDebt() public {
        _lock(_maxBorrow());
        _setWethPrice(WETH_PRICE / 20); // crash
        uint256 debt = lp.debtOf(tokenId);
        uint256 value = lp.lpValueUsdWad(tokenId);
        assertLt(value * 10_000 / 10_750, debt * 1e12);

        uint256 maxRepay = value * 10_000 / 10_750 / 1e12;
        vm.prank(liquidator);
        (uint256 repaid,,) = lp.liquidateLP(tokenId, type(uint256).max, 0, 0);
        assertApproxEqAbs(repaid, maxRepay, 1);
        assertEq(posm.getPositionLiquidity(tokenId), 0);
        assertEq(lp.debtOf(tokenId), 0);
        assertEq(vault.badDebt(), debt - repaid);
        assertEq(lp.totalScaledDebt(), 0);
    }

    function test_liquidate_dustDebtFullClose() public {
        // ~$100 position, 50 USDG debt (< 100 USDG dust threshold) -> 100% close allowed even at HF in [0.9, 1)
        uint128 smallLiq = uint128(uint256(LIQ) * 100e18 / lp.lpValueUsdWad(tokenId));
        uint256 id2 = posm.mint(alice, key, tickLower, tickUpper, smallLiq);
        vm.startPrank(alice);
        posm.approve(address(lp), id2);
        lp.lockLPAndBorrow(id2, 50e6, alice);
        vm.stopPrank();
        uint256 hf0 = lp.healthFactorWad(id2);
        vault.setBorrowIndex(Math.mulDiv(1e27, hf0, 0.95e18));
        uint256 hf = lp.healthFactorWad(id2);
        assertLt(hf, 1e18);
        assertGe(hf, 0.9e18);
        uint256 debt = lp.debtOf(id2);
        assertLt(debt, 100e6);
        vm.prank(liquidator);
        (uint256 repaid,,) = lp.liquidateLP(id2, type(uint256).max, 0, 0);
        assertEq(repaid, debt);
        assertEq(lp.debtOf(id2), 0);
    }
}
