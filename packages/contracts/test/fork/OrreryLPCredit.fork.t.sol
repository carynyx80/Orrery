// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";

import {OrreryLPCredit} from "../../src/core/OrreryLPCredit.sol";
import {IPositionManagerMinimal} from "../../src/interfaces/uniswap/IPositionManagerMinimal.sol";
import {IAllowanceTransferMinimal} from "../../src/interfaces/uniswap/IAllowanceTransferMinimal.sol";
import {LpMockERC20} from "../mocks/lp/LpMockERC20.sol";
import {LpMockRegistry} from "../mocks/lp/LpMockRegistry.sol";
import {LpMockOracle} from "../mocks/lp/LpMockOracle.sol";
import {LpMockVault} from "../mocks/lp/LpMockVault.sol";
import {LpForkSwapper} from "../mocks/lp/LpForkSwapper.sol";

/// @notice Robinhood Chain 4663 fork test against the LIVE Uniswap v4 PoolManager / PositionManager / Permit2.
///         A fresh pool of two test tokens is initialized at the oracle price, a real LP NFT is minted on the live
///         PositionManager, locked in OrreryLPCredit, real swap fees are generated and claimed, and the position is
///         partially liquidated through real DECREASE_LIQUIDITY/TAKE_PAIR calls.
///         Run with: FORK_TESTS=1 forge test --match-path test/fork/OrreryLPCredit.fork.t.sol
contract OrreryLPCreditForkTest is Test {
    IPoolManager internal constant POOL_MANAGER = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManagerMinimal internal constant POSM =
        IPositionManagerMinimal(0x58daec3116aae6D93017bAAea7749052E8a04fA7);
    IAllowanceTransferMinimal internal constant PERMIT2 =
        IAllowanceTransferMinimal(0x000000000022D473030F116dDEE9F6B43aC78BA3);

    bool internal forkEnabled;

    address internal alice = makeAddr("alice");
    address internal trader = makeAddr("trader");
    address internal liquidator = makeAddr("liquidator");

    LpMockERC20 internal usdg;
    LpMockERC20 internal vol;
    LpMockRegistry internal registry;
    LpMockOracle internal oracle;
    LpMockVault internal vault;
    OrreryLPCredit internal lp;
    LpForkSwapper internal swapper;
    PoolKey internal key;
    int24 internal tickLower;
    int24 internal tickUpper;

    function setUp() public {
        forkEnabled = keccak256(bytes(vm.envOr("FORK_TESTS", string("")))) == keccak256("1");
        if (!forkEnabled) return;
        vm.createSelectFork(vm.envOr("RBH_MAINNET_RPC_URL", string("https://rpc.mainnet.chain.robinhood.com")));
        assertEq(block.chainid, 4663);
        assertGt(address(POSM).code.length, 0);

        usdg = new LpMockERC20("Test USDG", "tUSDG", 6);
        vol = new LpMockERC20("Test Volatile", "tVOL", 18);
        registry = new LpMockRegistry();
        registry.setAsset(address(usdg), true, 6);
        registry.setAsset(address(vol), true, 18);
        oracle = new LpMockOracle();
        oracle.setPrice(address(usdg), 1e18);
        oracle.setPrice(address(vol), 2000e18);
        vault = new LpMockVault(address(usdg));
        usdg.mint(address(vault), 10_000_000e6);
        lp = new OrreryLPCredit(address(this), address(this), POSM, vault, registry, oracle);
        vault.setBorrower(address(lp));
        swapper = new LpForkSwapper(POOL_MANAGER);

        (address c0, address c1) =
            address(usdg) < address(vol) ? (address(usdg), address(vol)) : (address(vol), address(usdg));
        key = PoolKey(Currency.wrap(c0), Currency.wrap(c1), 3000, 60, IHooks(address(0)));
        lp.allowPool(key);

        uint160 sqrtP = lp.oracleSqrtPriceX96(oracle.liqPrice(c0), _dec(c0), oracle.liqPrice(c1), _dec(c1));
        POOL_MANAGER.initialize(key, sqrtP);
        int24 center = TickMath.getTickAtSqrtPrice(sqrtP) / 60 * 60;
        tickLower = center - 6000;
        tickUpper = center + 6000;

        for (uint256 i; i < 3; ++i) {
            address who = i == 0 ? alice : (i == 1 ? trader : liquidator);
            usdg.mint(who, 10_000_000e6);
            vol.mint(who, 10_000e18);
        }
        vm.startPrank(alice);
        usdg.approve(address(PERMIT2), type(uint256).max);
        vol.approve(address(PERMIT2), type(uint256).max);
        PERMIT2.approve(address(usdg), address(POSM), type(uint160).max, type(uint48).max);
        PERMIT2.approve(address(vol), address(POSM), type(uint160).max, type(uint48).max);
        usdg.approve(address(vault), type(uint256).max);
        vm.stopPrank();
        vm.startPrank(trader);
        usdg.approve(address(swapper), type(uint256).max);
        vol.approve(address(swapper), type(uint256).max);
        vm.stopPrank();
        vm.prank(liquidator);
        usdg.approve(address(vault), type(uint256).max);
    }

    function _dec(address t) internal view returns (uint8) {
        return t == address(usdg) ? 6 : 18;
    }

    function _mintPosition(uint256 liquidity) internal returns (uint256 tokenId, uint256 spent0, uint256 spent1) {
        LpMockERC20 t0 = LpMockERC20(Currency.unwrap(key.currency0));
        LpMockERC20 t1 = LpMockERC20(Currency.unwrap(key.currency1));
        uint256 b0 = t0.balanceOf(alice);
        uint256 b1 = t1.balanceOf(alice);
        tokenId = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] =
            abi.encode(key, tickLower, tickUpper, liquidity, type(uint128).max, type(uint128).max, alice, bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1);
        vm.prank(alice);
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp + 60);
        spent0 = b0 - t0.balanceOf(alice);
        spent1 = b1 - t1.balanceOf(alice);
    }

    function _usdgIsToken0() internal view returns (bool) {
        return Currency.unwrap(key.currency0) == address(usdg);
    }

    function test_fork_lockClaimFeesLiquidateUnlock() public {
        if (!forkEnabled) {
            vm.skip(true);
            return;
        }
        uint256 tokenId = _phaseMintAndLock();
        _phaseClaimFees(tokenId);
        uint128 remaining = _phaseLiquidate(tokenId);

        // Repay the rest and unlock: the NFT (with remaining liquidity) returns to alice.
        vm.prank(alice);
        lp.repayAndUnlockLP(tokenId, type(uint256).max);
        assertEq(IERC721(address(POSM)).ownerOf(tokenId), alice);
        assertEq(POSM.getPositionLiquidity(tokenId), remaining);
        assertEq(lp.debtOf(tokenId), 0);
    }

    /// Mint a real v4 LP NFT on the live PositionManager, check valuation vs deposited amounts, lock and borrow.
    function _phaseMintAndLock() internal returns (uint256 tokenId) {
        uint256 spent0;
        uint256 spent1;
        (tokenId, spent0, spent1) = _mintPosition(1e15);
        assertEq(IERC721(address(POSM)).ownerOf(tokenId), alice);
        assertEq(POSM.getPositionLiquidity(tokenId), 1e15);

        // Pool initialized at the oracle price: mint rounds up, valuation rounds down.
        (uint256 value, uint256 a0, uint256 a1,) = lp.positionValuation(tokenId, true);
        assertApproxEqAbs(a0, spent0, 1);
        assertApproxEqAbs(a1, spent1, 1);
        assertGt(value, 0);

        uint256 borrow = value * 5500 / 10_000 / 1e12; // 55% of value, USDG at $1
        vm.startPrank(alice);
        IERC721(address(POSM)).approve(address(lp), tokenId);
        lp.lockLPAndBorrow(tokenId, borrow, alice);
        vm.stopPrank();
        assertEq(IERC721(address(POSM)).ownerOf(tokenId), address(lp));
        assertEq(lp.debtOf(tokenId), borrow);
    }

    /// Generate real swap fees on the live PoolManager and claim them while the NFT stays locked.
    function _phaseClaimFees(uint256 tokenId) internal {
        _roundTrip(50_000e6);
        assertGe(lp.healthFactorWad(tokenId), 1.05e18);
        address feeTo = makeAddr("feeTo");
        vm.prank(alice);
        (uint256 f0, uint256 f1) = lp.claimLPFees(tokenId, feeTo);
        assertGt(f0, 0);
        assertGt(f1, 0);
        assertEq(LpMockERC20(Currency.unwrap(key.currency0)).balanceOf(feeTo), f0);
        assertEq(LpMockERC20(Currency.unwrap(key.currency1)).balanceOf(feeTo), f1);
        assertEq(POSM.getPositionLiquidity(tokenId), 1e15);
        assertEq(IERC721(address(POSM)).ownerOf(tokenId), address(lp));
    }

    /// Accrue more fees, make the position unhealthy and partially liquidate it through the live PositionManager.
    function _phaseLiquidate(uint256 tokenId) internal returns (uint128 remaining) {
        _roundTrip(20_000e6);
        // 1.4x borrow index: HF = 0.72 / 0.55 / 1.4 ~ 0.935, inside the partial-liquidation band [0.90, 1.00).
        vault.setBorrowIndex(1.4e27);
        uint256 hf = lp.healthFactorWad(tokenId);
        assertLt(hf, 1e18);
        assertGe(hf, 0.9e18);

        uint256 debt = lp.debtOf(tokenId);
        uint256 usdgBefore = usdg.balanceOf(liquidator);
        uint256 volBefore = vol.balanceOf(liquidator);
        vm.prank(liquidator);
        (uint256 repaid, uint256 s0, uint256 s1) = lp.liquidateLP(tokenId, type(uint256).max, 1, 1);
        assertEq(repaid, debt / 2);
        assertApproxEqAbs(lp.debtOf(tokenId), debt - repaid, 1);
        remaining = POSM.getPositionLiquidity(tokenId);
        assertGt(remaining, 0);
        assertLt(remaining, 1e15);
        assertGt(lp.healthFactorWad(tokenId), hf);

        (uint256 sUsdg, uint256 sVol) = _usdgIsToken0() ? (s0, s1) : (s1, s0);
        assertEq(vol.balanceOf(liquidator) - volBefore, sVol);
        assertEq(usdgBefore - usdg.balanceOf(liquidator), repaid - sUsdg);
        // seized value ~ repaid * 1.075 at oracle prices (pool spot ~ oracle price after round trips)
        uint256 seizedUsd = sUsdg * 1e12 + sVol * oracle.liqPrice(address(vol)) / 1e18;
        assertApproxEqRel(seizedUsd, repaid * 1e12 * 10_750 / 10_000, 0.01e18);
        // fees accrued after the claim were credited to the borrower, not seized
        assertGt(lp.claimableFees(alice, address(usdg)) + lp.claimableFees(alice, address(vol)), 0);
    }

    function _roundTrip(uint256 usdgIn) internal {
        bool usdgIs0 = _usdgIsToken0();
        vm.startPrank(trader);
        uint256 volOut = swapper.swapExactIn(key, usdgIs0, usdgIn, trader);
        swapper.swapExactIn(key, !usdgIs0, volOut, trader);
        vm.stopPrank();
    }

    function test_fork_rejectsSpotManipulationInValuation() public {
        if (!forkEnabled) {
            vm.skip(true);
            return;
        }
        (uint256 tokenId,,) = _mintPosition(1e15);
        uint256 vBefore = lp.lpValueUsdWad(tokenId);
        // Push the live pool's spot price far away (flash-loan style); valuation must not move.
        bool usdgIs0 = _usdgIsToken0();
        vm.prank(trader);
        swapper.swapExactIn(key, usdgIs0, 5_000_000e6, trader);
        assertEq(lp.lpValueUsdWad(tokenId), vBefore);
    }
}
