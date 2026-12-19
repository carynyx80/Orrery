// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {Actions} from "v4-periphery/libraries/Actions.sol";
import {V4Harness} from "../utils/V4Harness.sol";
import {MockERC20} from "../mocks/trading/MockERC20.sol";
import {MockRegistry} from "../mocks/trading/MockRegistry.sol";
import {OrrerySwapRouter} from "../../src/trading/OrrerySwapRouter.sol";
import {OrreryOTC} from "../../src/trading/OrreryOTC.sol";
import {FeeBurnRouter} from "../../src/token/FeeBurnRouter.sol";
import {OrreryToken} from "../../src/token/OrreryToken.sol";
import {OrreryLpLocker} from "../../src/token/OrreryLpLocker.sol";
import {IOrrerySwapRouter} from "../../src/interfaces/IOrrerySwapRouter.sol";
import {IAssetRegistry} from "../../src/interfaces/IAssetRegistry.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";
import {IOrreryPriceOracle} from "../../src/interfaces/IOrreryPriceOracle.sol";
import {IPositionManagerMinimal} from "../../src/interfaces/IPositionManagerMinimal.sol";

interface IStateViewMin {
    function getSlot0(PoolId poolId)
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);
    function getLiquidity(PoolId poolId) external view returns (uint128 liquidity);
}

interface IPermit2Min {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

interface IUniversalRouterMin {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

/// @notice Robinhood Chain 4663 fork suite. Run with: FORK_TESTS=1 forge test --match-path test/fork/*
contract TradingForkTest is V4Harness {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;

    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant CBBTC = 0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4;
    address constant POSITION_MANAGER = 0x58daec3116aae6D93017bAAea7749052E8a04fA7;
    address constant STATE_VIEW = 0xF3334192D15450CdD385c8B70e03f9A6bD9E673b;
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address constant UR_MODIFIED = 0x8876789976dEcBfCbBbe364623C63652db8C0904;
    address constant UR_OFFICIAL = 0x204FAca1764B154221e35c0d20aBb3c525710498;

    bool forkEnabled;
    MockRegistry registry;
    FeeBurnRouter fbr;
    OrrerySwapRouter router;
    address owner = makeAddr("timelock");
    address trader = makeAddr("trader");

    modifier forkOnly() {
        if (!forkEnabled) {
            vm.skip(true);
            return;
        }
        _;
    }

    function setUp() public {
        forkEnabled = keccak256(bytes(vm.envOr("FORK_TESTS", string("0")))) == keccak256("1");
        if (!forkEnabled) return;
        vm.createSelectFork(vm.envOr("RBH_MAINNET_RPC_URL", string("https://rpc.mainnet.chain.robinhood.com")));
        assertEq(block.chainid, 4663);
        _setUpPoolManager(); // live PoolManager; asserts codehash == fixture
        registry = new MockRegistry();
        fbr = new FeeBurnRouter(manager, USDG, address(0), IOrreryPriceOracle(address(0)), owner);
        router = new OrrerySwapRouter(manager, registry, fbr, owner);
        vm.prank(owner);
        fbr.setFeeSource(address(router), true);
    }

    function _hop(address out, uint24 fee, int24 ts, address hooks)
        internal
        pure
        returns (IOrrerySwapRouter.Hop memory)
    {
        return IOrrerySwapRouter.Hop(out, fee, ts, hooks, "");
    }

    function _path1(address out, uint24 fee, int24 ts) internal pure returns (bytes memory) {
        IOrrerySwapRouter.Hop[] memory h = new IOrrerySwapRouter.Hop[](1);
        h[0] = _hop(out, fee, ts, address(0));
        return abi.encode(h);
    }

    // ------------------------------------------------------------------ live pools (V3)

    function test_fork_V3_discoverLivePoolKeys() public forkOnly {
        uint24[8] memory fees = [uint24(100), 200, 500, 1500, 3000, 10000, 400, 300];
        int24[8] memory spacings = [int24(1), 4, 10, 15, 60, 200, 8, 6];
        address[2] memory others = [WETH, CBBTC];
        for (uint256 o = 0; o < 2; ++o) {
            for (uint256 i = 0; i < fees.length; ++i) {
                PoolKey memory key = _key(USDG, others[o], fees[i], spacings[i]);
                (uint160 sqrtP, int24 tick,, uint24 lpFee) = IStateViewMin(STATE_VIEW).getSlot0(key.toId());
                if (sqrtP == 0) continue;
                uint128 liq = IStateViewMin(STATE_VIEW).getLiquidity(key.toId());
                console2.log(o == 0 ? "USDG/WETH hooks=0" : "USDG/cbBTC hooks=0");
                console2.log("  fee / tickSpacing / lpFee:", fees[i], uint256(int256(spacings[i])), lpFee);
                console2.log("  tick:", int256(tick));
                console2.log("  in-range liquidity:", liq);
                console2.logBytes32(PoolId.unwrap(key.toId()));
            }
        }
        // Keys verified via PoolManager Initialize logs + StateView (see report): must be initialised with liquidity.
        assertGt(IStateViewMin(STATE_VIEW).getLiquidity(_key(USDG, WETH, 200, 4).toId()), 0);
        assertGt(IStateViewMin(STATE_VIEW).getLiquidity(_key(USDG, WETH, 3000, 60).toId()), 0);
        assertGt(IStateViewMin(STATE_VIEW).getLiquidity(_key(USDG, CBBTC, 1500, 15).toId()), 0);
    }

    function _fundUsdg(address to, uint256 amount) internal {
        deal(USDG, to, amount);
        assertEq(IERC20(USDG).balanceOf(to), amount, "deal USDG failed");
    }

    function test_fork_routerSwap_livePools_exactFee() public forkOnly {
        _fundUsdg(trader, 1_000e6);
        vm.startPrank(trader);
        IERC20(USDG).approve(address(router), type(uint256).max);
        uint256 outWeth =
            router.swapExactInput(USDG, 500e6, WETH, 1, trader, block.timestamp, address(0), _path1(WETH, 200, 4));
        vm.stopPrank();
        uint256 feeWeth = IERC20(WETH).balanceOf(address(fbr));
        assertEq(feeWeth, Math.mulDiv(outWeth + feeWeth, 10, 10_000, Math.Rounding.Ceil), "exact 0.10% fee");
        assertEq(fbr.accountedBalance(WETH), feeWeth);
        console2.log("500 USDG -> WETH (200/4 pool), net out:", outWeth, "fee:", feeWeth);

        // default pool + live cbBTC pool
        vm.prank(owner);
        router.setDefaultPool(USDG, CBBTC, 1500, 15, address(0));
        vm.prank(trader);
        uint256 outBtc = router.swapExactInput(USDG, 400e6, CBBTC, 1, trader, block.timestamp, address(0), "");
        uint256 feeBtc = IERC20(CBBTC).balanceOf(address(fbr));
        assertEq(feeBtc, Math.mulDiv(outBtc + feeBtc, 10, 10_000, Math.Rounding.Ceil));
        console2.log("400 USDG -> cbBTC (1500/15 pool), net out:", outBtc, "fee:", feeBtc);

        // multi-hop WETH -> USDG -> cbBTC
        IOrrerySwapRouter.Hop[] memory hops = new IOrrerySwapRouter.Hop[](2);
        hops[0] = _hop(USDG, 200, 4, address(0));
        hops[1] = _hop(CBBTC, 1500, 15, address(0));
        vm.startPrank(trader);
        IERC20(WETH).approve(address(router), type(uint256).max);
        uint256 outHop =
            router.swapExactInput(WETH, outWeth, CBBTC, 1, trader, block.timestamp, address(0), abi.encode(hops));
        vm.stopPrank();
        assertGt(outHop, 0);
        console2.log("multi-hop WETH -> USDG -> cbBTC out:", outHop);
    }

    function test_fork_hardDenied_router_and_otc() public forkOnly {
        OrreryOTC otc = new OrreryOTC(registry, fbr, owner, owner);
        address[6] memory denied = registry.hardDeniedList();
        for (uint256 i = 0; i < 6; ++i) {
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            router.swapExactInput(denied[i], 1, USDG, 0, trader, block.timestamp, address(0), "");
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            router.swapExactInput(USDG, 1, denied[i], 0, trader, block.timestamp, address(0), "");
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            otc.createDeal(address(0), denied[i], 1, 1, USDG, 1, uint64(block.timestamp + 1), 0, 0);
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, denied[i]));
            otc.createDeal(address(0), USDG, 1, 1, denied[i], 1, uint64(block.timestamp + 1), 0, 0);
        }
    }

    // ------------------------------------------------------------------ fresh pool on live PoolManager

    function test_fork_buybackAndBurn_freshOrryPool() public forkOnly {
        MockERC20 usdgMock = new MockERC20("Test USDG", "tUSDG", 6);
        address[] memory r = new address[](1);
        r[0] = address(this);
        uint256[] memory a = new uint256[](1);
        a[0] = 100_000_000e18;
        OrreryToken orry = new OrreryToken(r, a);
        usdgMock.mint(address(this), 1e18);
        _createPool(address(usdgMock), address(orry), 3000, 60, 100e18, 1e6, 1e18);

        FeeBurnRouter f =
            new FeeBurnRouter(manager, address(usdgMock), address(orry), IOrreryPriceOracle(address(0)), owner);
        address src = makeAddr("src");
        vm.startPrank(owner);
        f.setFeeSource(src, true);
        f.enableBurn(3000, 60, address(0));
        vm.stopPrank();
        usdgMock.mint(src, 2_000e6);
        vm.startPrank(src);
        assertTrue(usdgMock.transfer(address(f), 2_000e6));
        f.notifyProtocolFee(address(usdgMock), 2_000e6, IFeeBurnRouter.FeeSource.SWAP);
        vm.stopPrank();

        uint256 supply = orry.totalSupply();
        address keeper = makeAddr("keeper");
        vm.prank(keeper);
        uint256 burned = f.executeBuybackAndBurn(150_000e18);
        assertEq(orry.totalSupply(), supply - burned);
        assertEq(usdgMock.balanceOf(keeper), 10e6);
        console2.log("live PoolManager buyback: ORRY burned:", burned);
    }

    function _mintLivePosition(PoolKey memory key) internal returns (uint256 tokenId) {
        IERC20(Currency.unwrap(key.currency0)).approve(PERMIT2, type(uint256).max);
        IERC20(Currency.unwrap(key.currency1)).approve(PERMIT2, type(uint256).max);
        IPermit2Min(PERMIT2)
            .approve(Currency.unwrap(key.currency0), POSITION_MANAGER, type(uint160).max, type(uint48).max);
        IPermit2Min(PERMIT2)
            .approve(Currency.unwrap(key.currency1), POSITION_MANAGER, type(uint160).max, type(uint48).max);
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 lower = (TickMath.MIN_TICK / 60) * 60;
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 upper = (TickMath.MAX_TICK / 60) * 60;
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key, lower, upper, uint256(1e18), type(uint128).max, type(uint128).max, address(this), bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);
        tokenId = _nextTokenId();
        IPositionManagerMinimal(POSITION_MANAGER).modifyLiquidities(abi.encode(actions, params), block.timestamp);
        assertEq(IPositionManagerMinimal(POSITION_MANAGER).ownerOf(tokenId), address(this));
    }

    function test_fork_lpLocker_livePositionManager_claimFees() public forkOnly {
        MockERC20 t0 = new MockERC20("Test USDG", "tUSDG", 6);
        MockERC20 t1 = new MockERC20("Test ORRY", "tORRY", 18);
        t0.mint(address(this), 1e18);
        t1.mint(address(this), 1e40);
        PoolKey memory key = _key(address(t0), address(t1), 3000, 60);
        (uint256 n, uint256 d) =
            address(t0) < address(t1) ? (uint256(100e18), uint256(1e6)) : (uint256(1e6), uint256(100e18));
        manager.initialize(key, uint160(Math.sqrt(Math.mulDiv(n, 1 << 192, d))));

        IPositionManagerMinimal posm = IPositionManagerMinimal(POSITION_MANAGER);
        uint256 tokenId = _mintLivePosition(key);
        uint128 liqBefore = posm.getPositionLiquidity(tokenId);

        address feeRecipient = makeAddr("lpFeeRecipient");
        OrreryLpLocker locker = new OrreryLpLocker(posm, makeAddr("safe"), feeRecipient, block.timestamp + 365 days);
        posm.safeTransferFrom(address(this), address(locker), tokenId);
        assertTrue(locker.isLocked(tokenId));

        // generate LP fees with a swap through the Orrery router
        vm.prank(owner);
        router.setDefaultPool(address(t0), address(t1), 3000, 60, address(0));
        t0.mint(trader, 10_000e6);
        vm.startPrank(trader);
        t0.approve(address(router), type(uint256).max);
        router.swapExactInput(address(t0), 10_000e6, address(t1), 1, trader, block.timestamp, address(0), "");
        vm.stopPrank();

        vm.prank(feeRecipient);
        (uint256 a0, uint256 a1) = locker.claimLPFees(tokenId);
        uint256 feeT0 = address(t0) < address(t1) ? a0 : a1;
        // 0.3% of 10,000 tUSDG accrues to the sole LP (minus rounding)
        assertApproxEqAbs(feeT0, 30e6, 1);
        assertEq(t0.balanceOf(feeRecipient), feeT0);
        assertEq(posm.getPositionLiquidity(tokenId), liqBefore, "principal untouched");
        assertEq(posm.ownerOf(tokenId), address(locker));
        console2.log("live PositionManager claimLPFees tUSDG:", feeT0);

        uint256 unlockAt = locker.unlockTimestamp();
        address safe = makeAddr("safe");
        vm.prank(safe);
        vm.expectRevert(abi.encodeWithSelector(OrreryLpLocker.StillLocked.selector, unlockAt));
        locker.withdraw(tokenId, address(this));
        vm.warp(unlockAt);
        vm.prank(safe);
        locker.withdraw(tokenId, safe);
        assertEq(posm.ownerOf(tokenId), safe);
    }

    function _nextTokenId() internal view returns (uint256 id) {
        (bool ok, bytes memory ret) = POSITION_MANAGER.staticcall(abi.encodeWithSignature("nextTokenId()"));
        require(ok, "nextTokenId");
        id = abi.decode(ret, (uint256));
    }

    // ------------------------------------------------------------------ V9: UniversalRouter

    struct ExactInSingleV1 {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        bytes hookData;
    }

    struct ExactInSingleV2 {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        uint256 minHopPriceX36;
        bytes hookData;
    }

    function _tryUniversalRouter(address ur, bool v2Struct) internal returns (bool ok, uint256 out) {
        PoolKey memory key = _key(USDG, WETH, 200, 4);
        bool zeroForOne = USDG < WETH;
        bytes memory swapParams = v2Struct
            ? abi.encode(ExactInSingleV2(key, zeroForOne, 100e6, 1, 0, ""))
            : abi.encode(ExactInSingleV1(key, zeroForOne, 100e6, 1, ""));
        bytes memory actions =
            abi.encodePacked(uint8(Actions.SWAP_EXACT_IN_SINGLE), uint8(Actions.SETTLE_ALL), uint8(Actions.TAKE_ALL));
        bytes[] memory params = new bytes[](3);
        params[0] = swapParams;
        params[1] = abi.encode(Currency.wrap(USDG), uint256(100e6));
        params[2] = abi.encode(Currency.wrap(WETH), uint256(1));
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(actions, params);

        address user = makeAddr(string.concat("ur-user-", vm.toString(ur), v2Struct ? "-v2" : "-v1"));
        _fundUsdg(user, 100e6);
        vm.startPrank(user);
        IERC20(USDG).approve(PERMIT2, type(uint256).max);
        IPermit2Min(PERMIT2).approve(USDG, ur, type(uint160).max, type(uint48).max);
        uint256 before = IERC20(WETH).balanceOf(user);
        try IUniversalRouterMin(ur).execute(hex"10", inputs, block.timestamp) {
            ok = true;
            out = IERC20(WETH).balanceOf(user) - before;
        } catch {
            ok = false;
        }
        vm.stopPrank();
    }

    function test_fork_V9_universalRouterV4Swap() public forkOnly {
        (bool okOffV1, uint256 outOffV1) = _tryUniversalRouter(UR_OFFICIAL, false);
        (bool okOffV2, uint256 outOffV2) = _tryUniversalRouter(UR_OFFICIAL, true);
        (bool okModV1, uint256 outModV1) = _tryUniversalRouter(UR_MODIFIED, false);
        (bool okModV2, uint256 outModV2) = _tryUniversalRouter(UR_MODIFIED, true);
        console2.log("UR 2.1.2 official 0x204F..0498, v1 ExactInputSingle struct ok/out:", okOffV1, outOffV1);
        console2.log("UR 2.1.2 official 0x204F..0498, minHopPriceX36 struct ok/out:", okOffV2, outOffV2);
        console2.log("UR modified 0x8876..0904, v1 ExactInputSingle struct ok/out:", okModV1, outModV1);
        console2.log("UR modified 0x8876..0904, minHopPriceX36 struct ok/out:", okModV2, outModV2);
        assertTrue(okOffV1 || okOffV2 || okModV1 || okModV2, "no UniversalRouter executed a v4 swap");
    }
}
