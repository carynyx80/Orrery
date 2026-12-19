// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";

/// @notice Independent reference math for LP valuation tests. Deliberately does not reuse OrreryLPCredit internals
///         or v4 SqrtPriceMath: the sqrt price is computed as sqrt(num)/sqrt(den) with adaptive scaling and the
///         amounts with the textbook concentrated-liquidity formulas.
library LpReferenceMath {
    uint256 internal constant Q96 = 1 << 96;

    /// @return sqrt(p0 * 10^d1 / (p1 * 10^d0)) * 2^96
    function sqrtPriceX96(uint256 p0, uint8 d0, uint256 p1, uint8 d1) internal pure returns (uint256) {
        uint256 num = p0 * 10 ** d1;
        uint256 den = p1 * 10 ** d0;
        uint256 m = num > den ? num : den;
        uint256 s = 254 - Math.log2(m);
        if (s % 2 == 1) s -= 1;
        uint256 rn = Math.sqrt(num << s);
        uint256 rd = Math.sqrt(den << s);
        return FullMath.mulDiv(rn, Q96, rd);
    }

    /// @return a0 amount of token0, a1 amount of token1 held by `liquidity` in [sa, sb] at sqrt price `sp`.
    function amounts(uint256 sp, uint256 sa, uint256 sb, uint256 liquidity)
        internal
        pure
        returns (uint256 a0, uint256 a1)
    {
        if (sp <= sa) {
            a0 = FullMath.mulDiv(FullMath.mulDiv(liquidity, Q96, sa), sb - sa, sb);
        } else if (sp < sb) {
            a0 = FullMath.mulDiv(FullMath.mulDiv(liquidity, Q96, sp), sb - sp, sb);
            a1 = FullMath.mulDiv(liquidity, sp - sa, Q96);
        } else {
            a1 = FullMath.mulDiv(liquidity, sb - sa, Q96);
        }
    }
}
