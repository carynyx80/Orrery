// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {V4Harness} from "../utils/V4Harness.sol";
import {MockERC20, MockFeeOnTransferERC20} from "../mocks/trading/MockERC20.sol";
import {MockRegistry} from "../mocks/trading/MockRegistry.sol";
import {OrrerySwapRouter} from "../../src/trading/OrrerySwapRouter.sol";
import {V4SwapExecutor} from "../../src/trading/V4SwapExecutor.sol";
import {FeeBurnRouter} from "../../src/token/FeeBurnRouter.sol";
import {IOrrerySwapRouter} from "../../src/interfaces/IOrrerySwapRouter.sol";
import {IAssetRegistry} from "../../src/interfaces/IAssetRegistry.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";
import {IOrreryPriceOracle} from "../../src/interfaces/IOrreryPriceOracle.sol";

contract OrrerySwapRouterTest is V4Harness {
    MockERC20 usdg;
    MockERC20 tokA;
    MockERC20 tokB;
    MockERC20 tokC;
    MockRegistry registry;
    FeeBurnRouter feeRouter;
    OrrerySwapRouter router;

    address owner = makeAddr("owner");
    address trader = makeAddr("trader");
    address recipient = makeAddr("recipient");
    address referrer = makeAddr("referrer");

    event OrrerySwap(
        address indexed trader,
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        uint256 feeAmount,
        address referrer
    );

    function setUp() public {
        _setUpPoolManager();
        usdg = new MockERC20("Global Dollar", "USDG", 6);
        tokA = new MockERC20("Token A", "TKA", 18);
        tokB = new MockERC20("Token B", "TKB", 18);
        tokC = new MockERC20("Token C", "TKC", 8);
        registry = new MockRegistry();
        feeRouter = new FeeBurnRouter(manager, address(usdg), address(0), IOrreryPriceOracle(address(0)), owner);
        router = new OrrerySwapRouter(manager, registry, feeRouter, owner);
        vm.prank(owner);
        feeRouter.setFeeSource(address(router), true);

        tokA.mint(address(this), 1e30);
        tokB.mint(address(this), 1e30);
        tokC.mint(address(this), 1e30);
        usdg.mint(address(this), 1e30);
        // A/B 1:1, B/C: 1 B (1e18 raw) = 0.5 C (0.5e8 raw), A/USDG: 1 A = 2 USDG
        _createPool(address(tokA), address(tokB), 3000, 60, 1, 1, 1e24);
        _createPool(address(tokB), address(tokC), 500, 10, 5e7, 1e18, 1e20);
        _createPool(address(tokA), address(usdg), 3000, 60, 2e6, 1e18, 1e22);

        tokA.mint(trader, 1e24);
        vm.prank(trader);
        tokA.approve(address(router), type(uint256).max);
    }

    function _hops1(address out, uint24 fee, int24 ts) internal pure returns (bytes memory) {
        IOrrerySwapRouter.Hop[] memory hops = new IOrrerySwapRouter.Hop[](1);
        hops[0] = IOrrerySwapRouter.Hop(out, fee, ts, address(0), "");
        return abi.encode(hops);
    }

    function test_constructor_defaults() public view {
        assertEq(router.swapFeeBps(), 10);
        assertEq(router.MAX_SWAP_FEE_BPS(), 30);
        assertEq(address(router.poolManager()), POOL_MANAGER_ADDR);
        assertEq(address(router.registry()), address(registry));
        assertEq(address(router.feeBurnRouter()), address(feeRouter));
        assertEq(router.owner(), owner);
    }

    function test_constructor_zeroAddress() public {
        vm.expectRevert(OrrerySwapRouter.ZeroAddress.selector);
        new OrrerySwapRouter(manager, IAssetRegistry(address(0)), feeRouter, owner);
    }

    function test_singleHop_explicitPath_feeToFeeBurnRouter() public {
        uint256 amountIn = 1_000e18;
        vm.prank(trader);
        uint256 out = router.swapExactInput(
            address(tokA),
            amountIn,
            address(tokB),
            0,
            recipient,
            block.timestamp,
            referrer,
            _hops1(address(tokB), 3000, 60)
        );
        uint256 fee = tokB.balanceOf(address(feeRouter));
        assertEq(tokB.balanceOf(recipient), out);
        // gross = out + fee; fee = ceil(gross * 10 / 10000)
        uint256 gross = out + fee;
        assertEq(fee, (gross * 10 + 9_999) / 10_000);
        assertApproxEqRel(gross, amountIn * 997 / 1000, 0.002e18);
        assertEq(feeRouter.accountedBalance(address(tokB)), fee);
        assertEq(feeRouter.revenueBySourceToken(IFeeBurnRouter.FeeSource.SWAP, address(tokB)), fee);
        assertEq(tokA.balanceOf(address(router)), 0);
        assertEq(tokB.balanceOf(address(router)), 0);
    }

    function test_emitsOrrerySwap() public {
        vm.expectEmit(true, true, true, false, address(router));
        emit OrrerySwap(trader, address(tokA), address(tokB), 1e18, 0, 0, referrer);
        vm.prank(trader);
        router.swapExactInput(
            address(tokA), 1e18, address(tokB), 0, recipient, block.timestamp, referrer, _hops1(address(tokB), 3000, 60)
        );
    }

    function test_defaultPool_emptyPath() public {
        vm.prank(owner);
        router.setDefaultPool(address(tokB), address(tokA), 3000, 60, address(0));
        (PoolKey memory key, bool exists) = router.getDefaultPool(address(tokA), address(tokB));
        assertTrue(exists);
        assertEq(key.fee, 3000);
        vm.prank(trader);
        uint256 out = router.swapExactInput(
            address(tokA), 5e18, address(tokB), 4.9e18, recipient, block.timestamp, address(0), ""
        );
        assertGt(out, 4.9e18);
    }

    function test_defaultPool_notSet_reverts() public {
        vm.prank(trader);
        vm.expectRevert(abi.encodeWithSelector(V4SwapExecutor.DefaultPoolNotSet.selector, address(tokA), address(tokB)));
        router.swapExactInput(address(tokA), 5e18, address(tokB), 0, recipient, block.timestamp, address(0), "");
    }

    function test_removeDefaultPool() public {
        vm.startPrank(owner);
        router.setDefaultPool(address(tokA), address(tokB), 3000, 60, address(0));
        router.removeDefaultPool(address(tokA), address(tokB));
        vm.stopPrank();
        (, bool exists) = router.getDefaultPool(address(tokA), address(tokB));
        assertFalse(exists);
    }

    function test_multiHop_AtoBtoC() public {
        IOrrerySwapRouter.Hop[] memory hops = new IOrrerySwapRouter.Hop[](2);
        hops[0] = IOrrerySwapRouter.Hop(address(tokB), 3000, 60, address(0), "");
        hops[1] = IOrrerySwapRouter.Hop(address(tokC), 500, 10, address(0), "");
        vm.prank(trader);
        uint256 out = router.swapExactInput(
            address(tokA), 10e18, address(tokC), 1, recipient, block.timestamp, address(0), abi.encode(hops)
        );
        // ~10 A -> ~10 B -> ~5 C (8 decimals)
        assertApproxEqRel(out, 5e8, 0.01e18);
        assertEq(tokC.balanceOf(recipient), out);
        assertGt(tokC.balanceOf(address(feeRouter)), 0);
        assertEq(tokB.balanceOf(address(router)), 0);
    }

    function test_reverse_direction_oneForZero() public {
        tokB.mint(trader, 100e18);
        vm.startPrank(trader);
        tokB.approve(address(router), type(uint256).max);
        uint256 out = router.swapExactInput(
            address(tokB),
            100e18,
            address(tokA),
            0,
            recipient,
            block.timestamp,
            address(0),
            _hops1(address(tokA), 3000, 60)
        );
        vm.stopPrank();
        assertApproxEqRel(out, 99.6e18, 0.002e18);
    }

    function test_minAmountOut_enforced() public {
        vm.prank(trader);
        vm.expectRevert();
        router.swapExactInput(
            address(tokA),
            1e18,
            address(tokB),
            1e18,
            recipient,
            block.timestamp,
            address(0),
            _hops1(address(tokB), 3000, 60)
        );
    }

    function test_deadline_enforced() public {
        vm.warp(1000);
        vm.prank(trader);
        vm.expectRevert(abi.encodeWithSelector(OrrerySwapRouter.DeadlineExpired.selector, 999, 1000));
        router.swapExactInput(
            address(tokA), 1e18, address(tokB), 0, recipient, 999, address(0), _hops1(address(tokB), 3000, 60)
        );
    }

    function test_zeroAmount_zeroRecipient_identical_native() public {
        bytes memory p = _hops1(address(tokB), 3000, 60);
        vm.startPrank(trader);
        vm.expectRevert(OrrerySwapRouter.ZeroAmount.selector);
        router.swapExactInput(address(tokA), 0, address(tokB), 0, recipient, block.timestamp, address(0), p);
        vm.expectRevert(OrrerySwapRouter.ZeroAddress.selector);
        router.swapExactInput(address(tokA), 1, address(tokB), 0, address(0), block.timestamp, address(0), p);
        vm.expectRevert(V4SwapExecutor.IdenticalTokens.selector);
        router.swapExactInput(address(tokA), 1, address(tokA), 0, recipient, block.timestamp, address(0), p);
        vm.expectRevert(V4SwapExecutor.NativeCurrencyUnsupported.selector);
        router.swapExactInput(
            address(tokA), 1, address(0), 0, recipient, block.timestamp, address(0), _hops1(address(0), 3000, 60)
        );
        vm.stopPrank();
    }

    function test_invalidPath_lastHopMismatch() public {
        vm.prank(trader);
        vm.expectRevert(V4SwapExecutor.InvalidPath.selector);
        router.swapExactInput(
            address(tokA),
            1e18,
            address(tokC),
            0,
            recipient,
            block.timestamp,
            address(0),
            _hops1(address(tokB), 3000, 60)
        );
    }

    function test_invalidPath_emptyHopArray() public {
        IOrrerySwapRouter.Hop[] memory hops = new IOrrerySwapRouter.Hop[](0);
        vm.prank(trader);
        vm.expectRevert(V4SwapExecutor.InvalidPath.selector);
        router.swapExactInput(
            address(tokA), 1e18, address(tokB), 0, recipient, block.timestamp, address(0), abi.encode(hops)
        );
    }

    function test_hardDenied_allSixRejected_inOutAndHop() public {
        address[6] memory denied = registry.hardDeniedList();
        for (uint256 i = 0; i < 6; ++i) {
            vm.startPrank(trader);
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            router.swapExactInput(denied[i], 1e18, address(tokB), 0, recipient, block.timestamp, address(0), "");
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            router.swapExactInput(address(tokA), 1e18, denied[i], 0, recipient, block.timestamp, address(0), "");
            IOrrerySwapRouter.Hop[] memory hops = new IOrrerySwapRouter.Hop[](2);
            hops[0] = IOrrerySwapRouter.Hop(denied[i], 3000, 60, address(0), "");
            hops[1] = IOrrerySwapRouter.Hop(address(tokB), 3000, 60, address(0), "");
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            router.swapExactInput(
                address(tokA), 1e18, address(tokB), 0, recipient, block.timestamp, address(0), abi.encode(hops)
            );
            vm.stopPrank();
            vm.prank(owner);
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            router.setDefaultPool(denied[i], address(tokA), 3000, 60, address(0));
        }
    }

    function test_setSwapFeeBps_boundsAndOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        router.setSwapFeeBps(5);
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(OrrerySwapRouter.FeeTooHigh.selector, 31, 30));
        router.setSwapFeeBps(31);
        router.setSwapFeeBps(30);
        assertEq(router.swapFeeBps(), 30);
        router.setSwapFeeBps(0);
        vm.stopPrank();
        vm.prank(trader);
        router.swapExactInput(
            address(tokA),
            1e18,
            address(tokB),
            0,
            recipient,
            block.timestamp,
            address(0),
            _hops1(address(tokB), 3000, 60)
        );
        assertEq(tokB.balanceOf(address(feeRouter)), 0);
    }

    function test_quoteFee() public view {
        assertEq(router.quoteFee(10_000), 10);
        assertEq(router.quoteFee(10_001), 11);
        assertEq(router.quoteFee(0), 0);
    }

    function test_unauthorizedRouter_cannotNotify() public {
        vm.prank(owner);
        feeRouter.setFeeSource(address(router), false);
        vm.prank(trader);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.UnauthorizedFeeSource.selector, address(router)));
        router.swapExactInput(
            address(tokA),
            1e18,
            address(tokB),
            0,
            recipient,
            block.timestamp,
            address(0),
            _hops1(address(tokB), 3000, 60)
        );
    }

    function test_unlockCallback_onlyPoolManager() public {
        vm.expectRevert(V4SwapExecutor.NotPoolManager.selector);
        router.unlockCallback("");
    }

    function test_uninitializedPool_reverts() public {
        vm.prank(trader);
        vm.expectRevert();
        router.swapExactInput(
            address(tokA), 1e18, address(tokB), 0, recipient, block.timestamp, address(0), _hops1(address(tokB), 100, 1)
        );
    }

    function test_incompleteSwap_reverts_whenLiquidityExhausted() public {
        MockERC20 d = new MockERC20("D", "D", 18);
        MockERC20 e = new MockERC20("E", "E", 18);
        d.mint(address(this), 1e30);
        e.mint(address(this), 1e30);
        PoolKey memory key = _key(address(d), address(e), 3000, 60);
        manager.initialize(key, uint160(1 << 96));
        d.approve(address(liquidityHelper), type(uint256).max);
        e.approve(address(liquidityHelper), type(uint256).max);
        liquidityHelper.modifyLiquidity(key, -600, 600, 1e20);

        d.mint(trader, 1e27);
        vm.startPrank(trader);
        d.approve(address(router), type(uint256).max);
        vm.expectPartialRevert(V4SwapExecutor.IncompleteSwap.selector);
        router.swapExactInput(
            address(d), 1e27, address(e), 0, recipient, block.timestamp, address(0), _hops1(address(e), 3000, 60)
        );
        vm.stopPrank();
    }

    function test_feeOnTransferToken_unsupportedBySettlement() public {
        MockFeeOnTransferERC20 fot = new MockFeeOnTransferERC20();
        PoolKey memory key = _key(address(fot), address(tokB), 3000, 60);
        manager.initialize(key, uint160(1 << 96));
        fot.mint(address(this), 1e24);
        fot.approve(address(liquidityHelper), type(uint256).max);
        tokB.approve(address(liquidityHelper), type(uint256).max);
        // PoolManager receives 1% less than owed -> CurrencyNotSettled
        vm.expectRevert();
        liquidityHelper.modifyLiquidity(key, -600, 600, 1e18);
    }
}
