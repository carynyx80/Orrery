// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @notice Test-only exact-input swapper against the live Uniswap v4 PoolManager (used by fork tests to generate
///         real LP fees). Caller approves this contract for the input token.
contract LpForkSwapper is IUnlockCallback {
    using SafeERC20 for IERC20;
    using BalanceDeltaLibrary for BalanceDelta;

    IPoolManager public immutable poolManager;

    error OnlyPoolManager();

    constructor(IPoolManager pm) {
        poolManager = pm;
    }

    function swapExactIn(PoolKey calldata key, bool zeroForOne, uint256 amountIn, address recipient)
        external
        returns (uint256 amountOut)
    {
        address tokenIn = Currency.unwrap(zeroForOne ? key.currency0 : key.currency1);
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        bytes memory ret = poolManager.unlock(abi.encode(key, zeroForOne, amountIn, recipient));
        uint256 used;
        (used, amountOut) = abi.decode(ret, (uint256, uint256));
        if (used < amountIn) IERC20(tokenIn).safeTransfer(msg.sender, amountIn - used);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        (PoolKey memory key, bool zeroForOne, uint256 amountIn, address recipient) =
            abi.decode(data, (PoolKey, bool, uint256, address));
        BalanceDelta delta = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -SafeCast.toInt256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        (Currency cIn, Currency cOut) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        int128 dIn = zeroForOne ? delta.amount0() : delta.amount1();
        int128 dOut = zeroForOne ? delta.amount1() : delta.amount0();
        uint256 used = SafeCast.toUint256(-int256(dIn));
        uint256 out = SafeCast.toUint256(int256(dOut));

        poolManager.sync(cIn);
        IERC20(Currency.unwrap(cIn)).safeTransfer(address(poolManager), used);
        poolManager.settle();
        poolManager.take(cOut, recipient, out);
        return abi.encode(used, out);
    }
}
