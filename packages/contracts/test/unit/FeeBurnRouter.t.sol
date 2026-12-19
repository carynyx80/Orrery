// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {FeeBurnFixture} from "../utils/FeeBurnFixture.sol";
import {FeeBurnRouter} from "../../src/token/FeeBurnRouter.sol";
import {V4SwapExecutor} from "../../src/trading/V4SwapExecutor.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";
import {IOrreryPriceOracle} from "../../src/interfaces/IOrreryPriceOracle.sol";
import {IOrryPriceReference} from "../../src/interfaces/IOrryPriceReference.sol";
import {IOrrerySwapRouter} from "../../src/interfaces/IOrrerySwapRouter.sol";

contract FeeBurnRouterTest is FeeBurnFixture {
    bytes32 internal constant BATCH_REF = keccak256("hl-builder-fee-batch-1");

    event ProtocolFeeReceived(
        address indexed token, uint256 amount, IFeeBurnRouter.FeeSource indexed source, uint256 timestamp
    );
    event ExternalRevenueDeposited(
        address indexed depositor, uint256 usdgAmount, bytes32 indexed hlBatchRef, uint256 timestamp
    );
    event BuybackAndBurnExecuted(
        address indexed caller,
        uint256 usdgSpent,
        uint256 orryBurned,
        uint256 bountyUsdg,
        uint256 cumulativeOrryBurned,
        uint256 timestamp
    );

    function setUp() public {
        _setUpFeeBurn();
    }

    // ---------------- constructor / config ----------------

    function test_defaults() public view {
        assertEq(fbr.usdg(), address(usdg));
        assertEq(fbr.usdgUnit(), 1e6);
        assertEq(fbr.orry(), address(orry));
        assertEq(fbr.minBurnThresholdUsdg(), 250e6);
        assertEq(fbr.minBurnCooldown(), 3600);
        assertEq(fbr.maxBurnPerCallUsdg(), 25_000e6);
        assertEq(fbr.callerBountyBps(), 50);
        assertEq(fbr.maxBurnSlippageBps(), 200);
        assertEq(fbr.maxConversionSlippageBps(), 300);
        assertTrue(fbr.burnEnabled());
        (PoolKey memory key, bool exists) = fbr.burnPoolKey();
        assertTrue(exists);
        assertEq(key.fee, 3000);
    }

    function test_constructor_zeroAddress() public {
        vm.expectRevert(FeeBurnRouter.ZeroAddress.selector);
        new FeeBurnRouter(manager, address(0), address(0), IOrreryPriceOracle(address(0)), owner);
    }

    function test_setOrryToken_oneTime() public {
        FeeBurnRouter f = new FeeBurnRouter(manager, address(usdg), address(0), IOrreryPriceOracle(address(0)), owner);
        vm.startPrank(owner);
        vm.expectRevert(FeeBurnRouter.OrryNotSet.selector);
        f.enableBurn(3000, 60, address(0));
        vm.expectRevert(FeeBurnRouter.ZeroAddress.selector);
        f.setOrryToken(address(usdg));
        f.setOrryToken(address(orry));
        vm.expectRevert(FeeBurnRouter.OrryAlreadySet.selector);
        f.setOrryToken(address(weth));
        vm.stopPrank();
        assertEq(f.orry(), address(orry));
    }

    function test_onlyOwner_guards() public {
        bytes memory err = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this));
        vm.expectRevert(err);
        fbr.setFeeSource(address(1), true);
        vm.expectRevert(err);
        fbr.enableBurn(3000, 60, address(0));
        vm.expectRevert(err);
        fbr.disableBurn();
        vm.expectRevert(err);
        fbr.setBurnParameters(250e6, 3600, 25_000e6, 50, 200);
        vm.expectRevert(err);
        fbr.setOrryPriceReference(IOrryPriceReference(address(0)));
        vm.expectRevert(err);
        fbr.setPriceOracle(IOrreryPriceOracle(address(1)));
        vm.expectRevert(err);
        fbr.setMaxConversionSlippageBps(100);
        vm.expectRevert(err);
        fbr.setConversionPool(address(weth), 3000, 60, address(0));
        vm.expectRevert(err);
        fbr.setConversionCap(address(weth), 1);
    }

    function test_setFeeSource_zero() public {
        vm.prank(owner);
        vm.expectRevert(FeeBurnRouter.ZeroAddress.selector);
        fbr.setFeeSource(address(0), true);
    }

    function test_setPriceOracle_zero() public {
        vm.prank(owner);
        vm.expectRevert(FeeBurnRouter.ZeroAddress.selector);
        fbr.setPriceOracle(IOrreryPriceOracle(address(0)));
    }

    // ---------------- intake ----------------

    function test_notify_requiresAuthorizedSource() public {
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.UnauthorizedFeeSource.selector, address(this)));
        fbr.notifyProtocolFee(address(usdg), 1, IFeeBurnRouter.FeeSource.SWAP);
    }

    function test_notify_zeroAmount() public {
        vm.prank(source);
        vm.expectRevert(FeeBurnRouter.ZeroAmount.selector);
        fbr.notifyProtocolFee(address(usdg), 0, IFeeBurnRouter.FeeSource.SWAP);
    }

    function test_notify_withoutTransfer_reverts() public {
        vm.prank(source);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.FeeNotReceived.selector, address(usdg), 5, 0));
        fbr.notifyProtocolFee(address(usdg), 5, IFeeBurnRouter.FeeSource.SWAP);
    }

    function test_notify_cannotClaimMoreThanSent() public {
        _pushFee(address(usdg), 100e6, IFeeBurnRouter.FeeSource.CREDIT);
        vm.prank(source);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.FeeNotReceived.selector, address(usdg), 1, 0));
        fbr.notifyProtocolFee(address(usdg), 1, IFeeBurnRouter.FeeSource.CREDIT);
        // partial over-claim
        usdg.mint(source, 10);
        vm.startPrank(source);
        assertTrue(usdg.transfer(address(fbr), 10));
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.FeeNotReceived.selector, address(usdg), 11, 10));
        fbr.notifyProtocolFee(address(usdg), 11, IFeeBurnRouter.FeeSource.CREDIT);
        vm.stopPrank();
    }

    function test_notify_accounting_and_event() public {
        usdg.mint(source, 7e6);
        vm.startPrank(source);
        assertTrue(usdg.transfer(address(fbr), 7e6));
        vm.expectEmit(true, true, false, true, address(fbr));
        emit ProtocolFeeReceived(address(usdg), 7e6, IFeeBurnRouter.FeeSource.FIXED_CREDIT, block.timestamp);
        fbr.notifyProtocolFee(address(usdg), 7e6, IFeeBurnRouter.FeeSource.FIXED_CREDIT);
        vm.stopPrank();
        assertEq(fbr.revenueBySource(IFeeBurnRouter.FeeSource.FIXED_CREDIT), 7e6);
        assertEq(fbr.revenueBySourceToken(IFeeBurnRouter.FeeSource.FIXED_CREDIT, address(usdg)), 7e6);
        assertEq(fbr.pendingUsdgForBurn(), 7e6);

        _pushFee(address(weth), 1e18, IFeeBurnRouter.FeeSource.OTC);
        assertEq(fbr.revenueBySource(IFeeBurnRouter.FeeSource.OTC), 0);
        assertEq(fbr.revenueBySourceToken(IFeeBurnRouter.FeeSource.OTC, address(weth)), 1e18);
        assertEq(fbr.accountedBalance(address(weth)), 1e18);
    }

    function test_depositExternalRevenue() public {
        usdg.mint(keeper, 500e6);
        vm.startPrank(keeper);
        usdg.approve(address(fbr), 500e6);
        vm.expectEmit(true, true, false, true, address(fbr));
        emit ExternalRevenueDeposited(keeper, 500e6, BATCH_REF, block.timestamp);
        fbr.depositExternalRevenue(500e6, BATCH_REF);
        vm.expectRevert(FeeBurnRouter.ZeroAmount.selector);
        fbr.depositExternalRevenue(0, bytes32(0));
        vm.stopPrank();
        assertEq(fbr.revenueBySource(IFeeBurnRouter.FeeSource.PERPS_BUILDER), 500e6);
        assertEq(fbr.cumulativeExternalRevenueUsdg(), 500e6);
        assertEq(fbr.pendingUsdgForBurn(), 500e6);
    }

    function test_syncUnaccounted() public {
        vm.expectRevert(FeeBurnRouter.ZeroAmount.selector);
        fbr.syncUnaccounted(address(usdg));
        usdg.mint(address(fbr), 42e6);
        assertEq(fbr.syncUnaccounted(address(usdg)), 42e6);
        assertEq(fbr.pendingUsdgForBurn(), 42e6);
    }

    // ---------------- buyback & burn ----------------

    function test_buyback_happyPath() public {
        _pushFee(address(usdg), 1_000e6, IFeeBurnRouter.FeeSource.SWAP);
        uint256 supplyBefore = orry.totalSupply();
        vm.prank(keeper);
        uint256 burned = fbr.executeBuybackAndBurn(1);
        uint256 bounty = 1_000e6 * 50 / 10_000;
        assertEq(usdg.balanceOf(keeper), bounty);
        assertEq(orry.totalSupply(), supplyBefore - burned);
        // ~ (1000 - 5) USDG * 100 ORRY, less 0.3% LP fee and ~1% price impact on a 100k USDG pool
        assertApproxEqRel(burned, 995e18 * 100, 0.02e18);
        assertEq(fbr.cumulativeUsdgBurned(), 1_000e6 - bounty);
        assertEq(fbr.cumulativeOrryBurned(), burned);
        assertEq(fbr.cumulativeBountiesPaidUsdg(), bounty);
        assertEq(fbr.lastBurnTimestamp(), block.timestamp);
        assertEq(fbr.pendingUsdgForBurn(), 0);
        assertEq(orry.balanceOf(address(fbr)), 0);
        assertEq(usdg.balanceOf(address(fbr)), 0);
    }

    function test_buyback_emitsEvent() public {
        _pushFee(address(usdg), 1_000e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.expectEmit(true, false, false, false, address(fbr));
        emit BuybackAndBurnExecuted(keeper, 995e6, 0, 5e6, 0, block.timestamp);
        vm.prank(keeper);
        fbr.executeBuybackAndBurn(1);
    }

    function test_buyback_disabled() public {
        vm.prank(owner);
        fbr.disableBurn();
        vm.expectRevert(FeeBurnRouter.BurnDisabled.selector);
        fbr.executeBuybackAndBurn(1);
    }

    function test_buyback_belowThreshold() public {
        _pushFee(address(usdg), 249e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.BelowBurnThreshold.selector, 249e6, 250e6));
        fbr.executeBuybackAndBurn(1);
    }

    function test_buyback_cooldown() public {
        _pushFee(address(usdg), 600e6, IFeeBurnRouter.FeeSource.SWAP);
        fbr.executeBuybackAndBurn(1);
        _pushFee(address(usdg), 600e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.BurnCooldownActive.selector, block.timestamp + 3600));
        fbr.executeBuybackAndBurn(1);
        vm.warp(block.timestamp + 3600);
        fbr.executeBuybackAndBurn(1);
    }

    function test_buyback_capsAtMaxBurnPerCall() public {
        _pushFee(address(usdg), 30_000e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.prank(keeper);
        fbr.executeBuybackAndBurn(1);
        assertEq(fbr.pendingUsdgForBurn(), 5_000e6);
        assertEq(usdg.balanceOf(keeper), 25_000e6 * 50 / 10_000);
        (uint256 toProcess, uint256 bounty) = fbr.previewBounty();
        assertEq(toProcess, 5_000e6);
        assertEq(bounty, 25e6);
    }

    /// Without a price reference the buyback could be sandwiched (caller passes minOrryOut = 1), so a missing
    /// reference disables burns and blocks re-enabling them.
    function test_buyback_noReference_disablesAndBlocksBurn() public {
        vm.startPrank(owner);
        fbr.setOrryPriceReference(IOrryPriceReference(address(0)));
        assertFalse(fbr.burnEnabled());
        vm.expectRevert(FeeBurnRouter.PriceReferenceRequired.selector);
        fbr.enableBurn(3000, 60, address(0));
        vm.stopPrank();
        _pushFee(address(usdg), 1_000e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.expectRevert(FeeBurnRouter.BurnDisabled.selector);
        fbr.executeBuybackAndBurn(type(uint256).max);
        vm.expectRevert(FeeBurnRouter.PriceReferenceRequired.selector);
        fbr.requiredOrryOut(1_000e6, 1);
    }

    function test_buyback_callerMinOut_enforced() public {
        _pushFee(address(usdg), 1_000e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.expectPartialRevert(FeeBurnRouter.InsufficientOrryOut.selector);
        fbr.executeBuybackAndBurn(100_000e18);
    }

    function test_buyback_reference_fairPrice_passes_withZeroMinOut() public {
        priceRef.set(100e18);
        vm.prank(owner);
        fbr.setOrryPriceReference(priceRef);
        _pushFee(address(usdg), 1_000e6, IFeeBurnRouter.FeeSource.SWAP);
        uint256 required = fbr.requiredOrryOut(995e6, 0);
        assertEq(required, 995e18 * 100 * 9_800 / 10_000);
        uint256 burned = fbr.executeBuybackAndBurn(0);
        assertGe(burned, required);
    }

    function test_buyback_reference_detectsManipulatedPool() public {
        // reference says 110 ORRY / USDG but the pool only gives ~99.7 => more than 2% worse => revert
        priceRef.set(110e18);
        vm.prank(owner);
        fbr.setOrryPriceReference(priceRef);
        _pushFee(address(usdg), 1_000e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.expectPartialRevert(FeeBurnRouter.InsufficientOrryOut.selector);
        fbr.executeBuybackAndBurn(0);
    }

    function test_buyback_reference_zero_reverts() public {
        priceRef.set(0);
        _pushFee(address(usdg), 1_000e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.expectRevert(FeeBurnRouter.InvalidReferencePrice.selector);
        fbr.executeBuybackAndBurn(1);
    }

    function test_buyback_reference_callerMinHigherWins() public {
        priceRef.set(100e18);
        vm.prank(owner);
        fbr.setOrryPriceReference(priceRef);
        assertEq(fbr.requiredOrryOut(1e6, 1_000e18), 1_000e18);
        assertEq(fbr.requiredOrryOut(1e6, 1), 98e18);
    }

    function test_buyback_bountyZero() public {
        vm.prank(owner);
        fbr.setBurnParameters(250e6, 3600, 25_000e6, 0, 200);
        _pushFee(address(usdg), 1_000e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.prank(keeper);
        fbr.executeBuybackAndBurn(1);
        assertEq(usdg.balanceOf(keeper), 0);
        assertEq(fbr.cumulativeUsdgBurned(), 1_000e6);
    }

    function test_burnAccruedOrry() public {
        vm.expectRevert(FeeBurnRouter.ZeroAmount.selector);
        fbr.burnAccruedOrry();
        assertTrue(orry.transfer(source, 1_000e18));
        vm.startPrank(source);
        assertTrue(orry.transfer(address(fbr), 1_000e18));
        fbr.notifyProtocolFee(address(orry), 1_000e18, IFeeBurnRouter.FeeSource.OTC);
        vm.stopPrank();
        uint256 supply = orry.totalSupply();
        assertEq(fbr.burnAccruedOrry(), 1_000e18);
        assertEq(orry.totalSupply(), supply - 1_000e18);
        assertEq(fbr.cumulativeOrryBurned(), 1_000e18);
    }

    function test_burnAccruedOrry_orryNotSet() public {
        FeeBurnRouter f = new FeeBurnRouter(manager, address(usdg), address(0), IOrreryPriceOracle(address(0)), owner);
        vm.expectRevert(FeeBurnRouter.OrryNotSet.selector);
        f.burnAccruedOrry();
    }

    // ---------------- parameter bounds ----------------

    function test_setBurnParameters_bounds() public {
        vm.startPrank(owner);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(49e6, 3600, 25_000e6, 50, 200);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(5_001e6, 3600, 25_000e6, 50, 200);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(250e6, 299, 25_000e6, 50, 200);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(250e6, 86_401, 25_000e6, 50, 200);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(250e6, 3600, 99e6, 50, 200);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(250e6, 3600, 1_000_001e6, 50, 200);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(5_000e6, 3600, 4_999e6, 50, 200);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(250e6, 3600, 25_000e6, 101, 200);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(250e6, 3600, 25_000e6, 50, 9);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setBurnParameters(250e6, 3600, 25_000e6, 50, 1_001);
        fbr.setBurnParameters(50e6, 300, 100e6, 100, 10);
        fbr.setBurnParameters(5_000e6, 86_400, 1_000_000e6, 0, 1_000);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setMaxConversionSlippageBps(9);
        vm.expectRevert(FeeBurnRouter.ParameterOutOfBounds.selector);
        fbr.setMaxConversionSlippageBps(1_001);
        fbr.setMaxConversionSlippageBps(50);
        vm.stopPrank();
        assertEq(fbr.minBurnThresholdUsdg(), 5_000e6);
        assertEq(fbr.maxConversionSlippageBps(), 50);
    }

    // ---------------- conversion ----------------

    function test_convert_defaultPool_oracleGuarded() public {
        vm.prank(owner);
        fbr.setConversionPool(address(weth), 3000, 60, address(0));
        _pushFee(address(weth), 1e18, IFeeBurnRouter.FeeSource.OTC);
        vm.prank(keeper);
        uint256 out = fbr.convertFeeTokenToUsdg(address(weth), 0, "");
        assertApproxEqRel(out, 1994e6, 0.005e18);
        assertEq(fbr.accountedBalance(address(weth)), 0);
        assertEq(fbr.pendingUsdgForBurn(), out);
        assertEq(fbr.cumulativeUsdgFromConversions(), out);
        assertEq(fbr.cumulativeConvertedIn(address(weth)), 1e18);
    }

    function test_convert_explicitPath() public {
        _pushFee(address(weth), 1e18, IFeeBurnRouter.FeeSource.SWAP);
        IOrrerySwapRouter.Hop[] memory hops = new IOrrerySwapRouter.Hop[](1);
        hops[0] = IOrrerySwapRouter.Hop(address(usdg), 3000, 60, address(0), "");
        uint256 out = fbr.convertFeeTokenToUsdg(address(weth), 1_900e6, abi.encode(hops));
        assertGt(out, 1_900e6);
    }

    function test_convert_oracleGuard_reverts_whenPoolBelowOracle() public {
        oracle.setPrice(address(weth), 2_200e18); // pool pays ~1994 < 2200 * 97%
        vm.prank(owner);
        fbr.setConversionPool(address(weth), 3000, 60, address(0));
        _pushFee(address(weth), 1e18, IFeeBurnRouter.FeeSource.OTC);
        vm.expectPartialRevert(FeeBurnRouter.InsufficientUsdgOut.selector);
        fbr.convertFeeTokenToUsdg(address(weth), 0, "");
    }

    function test_convert_callerMinOut_enforced() public {
        vm.prank(owner);
        fbr.setConversionPool(address(weth), 3000, 60, address(0));
        _pushFee(address(weth), 1e18, IFeeBurnRouter.FeeSource.OTC);
        vm.expectPartialRevert(FeeBurnRouter.InsufficientUsdgOut.selector);
        fbr.convertFeeTokenToUsdg(address(weth), 2_100e6, "");
    }

    function test_convert_staleOrPaused_reverts() public {
        vm.prank(owner);
        fbr.setConversionPool(address(weth), 3000, 60, address(0));
        _pushFee(address(weth), 1e18, IFeeBurnRouter.FeeSource.OTC);
        oracle.setFlags(address(weth), true, false);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.OraclePriceUnavailable.selector, address(weth)));
        fbr.convertFeeTokenToUsdg(address(weth), 0, "");
        oracle.setFlags(address(weth), false, true);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.OraclePriceUnavailable.selector, address(weth)));
        fbr.convertFeeTokenToUsdg(address(weth), 0, "");
        oracle.setFlags(address(weth), false, false);
        oracle.setFlags(address(usdg), true, false);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.OraclePriceUnavailable.selector, address(usdg)));
        fbr.convertFeeTokenToUsdg(address(weth), 0, "");
    }

    function test_convert_guards() public {
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.UnconvertibleToken.selector, address(usdg)));
        fbr.convertFeeTokenToUsdg(address(usdg), 0, "");
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.UnconvertibleToken.selector, address(orry)));
        fbr.convertFeeTokenToUsdg(address(orry), 0, "");
        vm.expectRevert(FeeBurnRouter.ZeroAmount.selector);
        fbr.convertFeeTokenToUsdg(address(weth), 0, "");
        _pushFee(address(weth), 1e18, IFeeBurnRouter.FeeSource.OTC);
        vm.expectRevert(abi.encodeWithSelector(V4SwapExecutor.DefaultPoolNotSet.selector, address(weth), address(usdg)));
        fbr.convertFeeTokenToUsdg(address(weth), 0, "");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.UnconvertibleToken.selector, address(usdg)));
        fbr.setConversionPool(address(usdg), 3000, 60, address(0));
    }

    function test_convert_oracleNotSet() public {
        FeeBurnRouter f =
            new FeeBurnRouter(manager, address(usdg), address(orry), IOrreryPriceOracle(address(0)), owner);
        vm.expectRevert(FeeBurnRouter.OracleNotSet.selector);
        f.convertFeeTokenToUsdg(address(weth), 0, "");
    }

    function test_convert_cap() public {
        vm.startPrank(owner);
        fbr.setConversionPool(address(weth), 3000, 60, address(0));
        fbr.setConversionCap(address(weth), 0.25e18);
        vm.stopPrank();
        _pushFee(address(weth), 1e18, IFeeBurnRouter.FeeSource.OTC);
        fbr.convertFeeTokenToUsdg(address(weth), 0, "");
        assertEq(fbr.accountedBalance(address(weth)), 0.75e18);
    }

    function test_convert_thenBuyback_endToEnd() public {
        vm.prank(owner);
        fbr.setConversionPool(address(weth), 3000, 60, address(0));
        _pushFee(address(weth), 0.2e18, IFeeBurnRouter.FeeSource.OTC);
        fbr.convertFeeTokenToUsdg(address(weth), 0, "");
        uint256 pending = fbr.pendingUsdgForBurn();
        assertGt(pending, 250e6);
        uint256 supply = orry.totalSupply();
        uint256 burned = fbr.executeBuybackAndBurn(1);
        assertEq(orry.totalSupply(), supply - burned);
    }
}
