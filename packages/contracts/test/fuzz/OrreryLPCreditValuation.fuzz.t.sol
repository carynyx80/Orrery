// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {OrreryLPCredit} from "../../src/core/OrreryLPCredit.sol";
import {IPositionManagerMinimal} from "../../src/interfaces/uniswap/IPositionManagerMinimal.sol";
import {LpMockERC20} from "../mocks/lp/LpMockERC20.sol";
import {LpMockRegistry} from "../mocks/lp/LpMockRegistry.sol";
import {LpMockOracle} from "../mocks/lp/LpMockOracle.sol";
import {LpMockVault} from "../mocks/lp/LpMockVault.sol";
import {LpMockPositionManager} from "../mocks/lp/LpMockPositionManager.sol";
import {LpReferenceMath} from "../mocks/lp/LpReferenceMath.sol";

contract OrreryLPCreditValuationFuzzTest is Test {
    LpMockRegistry internal registry;
    LpMockOracle internal oracle;
    LpMockPositionManager internal posm;
    OrreryLPCredit internal lp;
    LpMockERC20 internal usdg;

    function setUp() public {
        usdg = new LpMockERC20("Global Dollar", "USDG", 6);
        registry = new LpMockRegistry();
        oracle = new LpMockOracle();
        posm = new LpMockPositionManager();
        LpMockVault vault = new LpMockVault(address(usdg));
        lp = new OrreryLPCredit(
            address(this), address(this), IPositionManagerMinimal(address(posm)), vault, registry, oracle
        );
    }

    /// Oracle-derived sqrtPriceX96 matches an independent sqrt(num)/sqrt(den) computation.
    function testFuzz_oracleSqrtPrice_matchesReference(uint256 p0, uint256 p1, uint8 d0, uint8 d1) public view {
        p0 = bound(p0, 1e10, 1e26);
        p1 = bound(p1, 1e10, 1e26);
        d0 = uint8(bound(d0, 6, 18));
        d1 = uint8(bound(d1, 6, 18));
        uint160 sp = lp.oracleSqrtPriceX96(p0, d0, p1, d1);
        uint256 ref = LpReferenceMath.sqrtPriceX96(p0, d0, p1, d1);
        if (ref <= TickMath.MIN_SQRT_PRICE) {
            assertEq(sp, TickMath.MIN_SQRT_PRICE);
        } else if (ref >= TickMath.MAX_SQRT_PRICE) {
            assertEq(sp, TickMath.MAX_SQRT_PRICE - 1);
        } else {
            assertApproxEqRel(uint256(sp), ref, 1e6); // 1e-12 relative
        }
    }

    struct Case {
        uint256 id;
        PoolKey key;
        uint256 p0;
        uint256 p1;
        uint8 d0;
        uint8 d1;
        int24 tickA;
        int24 tickB;
        uint128 liquidity;
    }

    /// Amounts and USD value at the oracle price match the reference formulas for random ranges/liquidity/prices.
    function testFuzz_valuation_matchesReference(
        uint256 pA,
        uint256 pB,
        uint8 dA,
        uint8 dB,
        int24 tickA,
        int24 tickB,
        uint128 liquidity,
        uint256 spotSeed
    ) public {
        Case memory c;
        c.tickA = int24(bound(tickA, TickMath.MIN_TICK, TickMath.MAX_TICK - 1));
        c.tickB = int24(bound(tickB, int256(c.tickA) + 1, TickMath.MAX_TICK));
        c.liquidity = uint128(bound(liquidity, 1, 1e24));
        _position(c, bound(pA, 1e12, 1e24), uint8(bound(dA, 6, 18)), bound(pB, 1e12, 1e24), uint8(bound(dB, 6, 18)));
        uint256 v = _checkAmounts(c);
        _checkOracleValueIsMinimumOverSpot(c, v, spotSeed);
    }

    function _checkAmounts(Case memory c) internal view returns (uint256 v) {
        uint256 a0;
        uint256 a1;
        uint160 sp;
        (v, a0, a1, sp) = lp.positionValuation(c.id, true);
        (uint256 r0, uint256 r1) = LpReferenceMath.amounts(
            sp, TickMath.getSqrtPriceAtTick(c.tickA), TickMath.getSqrtPriceAtTick(c.tickB), c.liquidity
        );
        assertApproxEqAbs(a0, r0, 1);
        assertApproxEqAbs(a1, r1, 1);
        assertEq(v, Math.mulDiv(a0, c.p0, 10 ** c.d0) + Math.mulDiv(a1, c.p1, 10 ** c.d1));
        // the sqrt price itself is checked against the reference
        uint256 ref = LpReferenceMath.sqrtPriceX96(c.p0, c.d0, c.p1, c.d1);
        if (ref > TickMath.MIN_SQRT_PRICE && ref < TickMath.MAX_SQRT_PRICE) assertApproxEqRel(uint256(sp), ref, 1e6);
    }

    /// Conservativeness property: the oracle valuation is the minimum, over every possible pool spot price, of the
    /// oracle-priced holdings the position would pay out (LP value at true prices is minimized when the pool trades
    /// at the true price). So no spot manipulation can make the position worth less than it is valued at, and the
    /// valuation itself never reads spot. Tolerance: one raw unit of rounding per side.
    function _checkOracleValueIsMinimumOverSpot(Case memory c, uint256 v, uint256 spotSeed) internal {
        uint160 spot = uint160(bound(spotSeed, TickMath.MIN_SQRT_PRICE, TickMath.MAX_SQRT_PRICE - 1));
        posm.setSpotSqrtPrice(c.key, spot);
        (uint256 s0, uint256 s1) = posm.amountsAtSpot(c.id, c.liquidity);
        uint256 spotValue = Math.mulDiv(s0, c.p0, 10 ** c.d0) + Math.mulDiv(s1, c.p1, 10 ** c.d1);
        uint256 tol =
            Math.mulDiv(1, c.p0, 10 ** c.d0, Math.Rounding.Ceil) + Math.mulDiv(1, c.p1, 10 ** c.d1, Math.Rounding.Ceil);
        assertGe(spotValue + tol + v / 1e10, v);
    }

    /// @dev Deploys two tokens priced (pA, dA) / (pB, dB), mints the position and records currency0/currency1 data.
    function _position(Case memory c, uint256 pA, uint8 dA, uint256 pB, uint8 dB) internal {
        LpMockERC20 ta = new LpMockERC20("A", "A", dA);
        LpMockERC20 tb = new LpMockERC20("B", "B", dB);
        registry.setAsset(address(ta), true, dA);
        registry.setAsset(address(tb), true, dB);
        oracle.setPrice(address(ta), pA);
        oracle.setPrice(address(tb), pB);
        if (address(ta) < address(tb)) {
            c.key = PoolKey(Currency.wrap(address(ta)), Currency.wrap(address(tb)), 3000, 1, IHooks(address(0)));
            c.p0 = pA;
            c.d0 = dA;
            c.p1 = pB;
            c.d1 = dB;
        } else {
            c.key = PoolKey(Currency.wrap(address(tb)), Currency.wrap(address(ta)), 3000, 1, IHooks(address(0)));
            c.p0 = pB;
            c.d0 = dB;
            c.p1 = pA;
            c.d1 = dA;
        }
        c.id = posm.mint(address(this), c.key, c.tickA, c.tickB, c.liquidity);
    }
}
