// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {IOrrerySwapRouter} from "../interfaces/IOrrerySwapRouter.sol";

/// @title V4SwapExecutor
/// @notice Shared exact-input swap engine that talks to the Uniswap v4 PoolManager directly through
///         `unlock()` / `unlockCallback()`. ERC20 only: native currency (address(0)) is rejected everywhere.
///         The executing contract must already hold `amountIn` of `tokenIn`; output is taken to the executor.
abstract contract V4SwapExecutor is IUnlockCallback {
    using SafeERC20 for IERC20;
    using BalanceDeltaLibrary for BalanceDelta;

    struct DefaultPool {
        uint24 fee;
        int24 tickSpacing;
        address hooks;
        bool exists;
    }

    struct SwapStep {
        PoolKey key;
        bool zeroForOne;
        bytes hookData;
    }

    error NotPoolManager();
    error NativeCurrencyUnsupported();
    error InvalidPath();
    error IdenticalTokens();
    error DefaultPoolNotSet(address tokenA, address tokenB);
    error IncompleteSwap(uint256 hopIndex, uint256 consumed, uint256 expected);
    error InvalidSwapDelta(uint256 hopIndex);
    error AmountTooLarge();

    event DefaultPoolSet(
        address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks
    );
    event DefaultPoolRemoved(address indexed currency0, address indexed currency1);

    IPoolManager public immutable poolManager;

    mapping(bytes32 pairKey => DefaultPool) internal _defaultPools;

    constructor(IPoolManager poolManager_) {
        poolManager = poolManager_;
    }

    /// @notice Governance-registered default pool for a token pair (order-insensitive).
    function getDefaultPool(address tokenA, address tokenB) public view returns (PoolKey memory key, bool exists) {
        (address c0, address c1) = _sort(tokenA, tokenB);
        DefaultPool memory p = _defaultPools[_pairKey(c0, c1)];
        key = PoolKey({
            currency0: Currency.wrap(c0),
            currency1: Currency.wrap(c1),
            fee: p.fee,
            tickSpacing: p.tickSpacing,
            hooks: IHooks(p.hooks)
        });
        exists = p.exists;
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (address tokenIn, address tokenOut, uint256 amountIn, SwapStep[] memory steps) =
            abi.decode(data, (address, address, uint256, SwapStep[]));

        uint256 amount = amountIn;
        uint256 len = steps.length;
        for (uint256 i = 0; i < len; ++i) {
            if (amount > uint256(int256(type(int128).max))) revert AmountTooLarge();
            SwapStep memory step = steps[i];
            BalanceDelta delta = poolManager.swap(
                step.key,
                SwapParams({
                    zeroForOne: step.zeroForOne,
                    // forge-lint: disable-next-line(unsafe-typecast)
                    amountSpecified: -int256(amount), // amount <= type(int128).max checked above
                    sqrtPriceLimitX96: step.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
                }),
                step.hookData
            );
            int128 inDelta = step.zeroForOne ? delta.amount0() : delta.amount1();
            int128 outDelta = step.zeroForOne ? delta.amount1() : delta.amount0();
            if (inDelta > 0 || outDelta < 0) revert InvalidSwapDelta(i);
            // inDelta is in [-type(int128).max, 0] (an int128 swap delta never equals type(int128).min)
            // forge-lint: disable-next-line(unsafe-typecast)
            uint256 consumed = uint256(uint128(-inDelta));
            if (consumed != amount) revert IncompleteSwap(i, consumed, amount);
            // outDelta >= 0 checked above
            // forge-lint: disable-next-line(unsafe-typecast)
            amount = uint256(uint128(outDelta));
        }

        Currency currencyIn = Currency.wrap(tokenIn);
        poolManager.sync(currencyIn);
        IERC20(tokenIn).safeTransfer(address(poolManager), amountIn);
        poolManager.settle();
        if (amount > 0) poolManager.take(Currency.wrap(tokenOut), address(this), amount);
        return abi.encode(amount);
    }

    /// @dev Executes an exact-input swap of `amountIn` `tokenIn` held by this contract. Returns output held here.
    function _swapExactInput(address tokenIn, uint256 amountIn, address tokenOut, SwapStep[] memory steps)
        internal
        returns (uint256 amountOut)
    {
        bytes memory result = poolManager.unlock(abi.encode(tokenIn, tokenOut, amountIn, steps));
        amountOut = abi.decode(result, (uint256));
    }

    /// @dev Builds the swap steps from an `abi.encode(IOrrerySwapRouter.Hop[])` path; empty path uses the default pool.
    function _buildSteps(address tokenIn, address tokenOut, bytes calldata v4Path)
        internal
        view
        returns (SwapStep[] memory steps, address[] memory touched)
    {
        if (tokenIn == address(0) || tokenOut == address(0)) revert NativeCurrencyUnsupported();
        if (tokenIn == tokenOut) revert IdenticalTokens();
        if (v4Path.length == 0) {
            (PoolKey memory key, bool exists) = getDefaultPool(tokenIn, tokenOut);
            if (!exists) revert DefaultPoolNotSet(tokenIn, tokenOut);
            steps = new SwapStep[](1);
            steps[0] = SwapStep({key: key, zeroForOne: tokenIn < tokenOut, hookData: ""});
            touched = new address[](0);
            return (steps, touched);
        }
        IOrrerySwapRouter.Hop[] memory hops = abi.decode(v4Path, (IOrrerySwapRouter.Hop[]));
        uint256 len = hops.length;
        if (len == 0 || hops[len - 1].intermediateCurrency != tokenOut) revert InvalidPath();
        steps = new SwapStep[](len);
        touched = new address[](len);
        address current = tokenIn;
        for (uint256 i = 0; i < len; ++i) {
            IOrrerySwapRouter.Hop memory hop = hops[i];
            address next = hop.intermediateCurrency;
            if (next == address(0)) revert NativeCurrencyUnsupported();
            if (next == current) revert InvalidPath();
            (address c0, address c1) = _sort(current, next);
            steps[i] = SwapStep({
                key: PoolKey({
                    currency0: Currency.wrap(c0),
                    currency1: Currency.wrap(c1),
                    fee: hop.fee,
                    tickSpacing: hop.tickSpacing,
                    hooks: IHooks(hop.hooks)
                }),
                zeroForOne: current < next,
                hookData: hop.hookData
            });
            touched[i] = next;
            current = next;
        }
    }

    function _setDefaultPool(address tokenA, address tokenB, uint24 fee, int24 tickSpacing, address hooks) internal {
        if (tokenA == address(0) || tokenB == address(0)) revert NativeCurrencyUnsupported();
        if (tokenA == tokenB) revert IdenticalTokens();
        (address c0, address c1) = _sort(tokenA, tokenB);
        _defaultPools[_pairKey(c0, c1)] = DefaultPool({fee: fee, tickSpacing: tickSpacing, hooks: hooks, exists: true});
        emit DefaultPoolSet(c0, c1, fee, tickSpacing, hooks);
    }

    function _removeDefaultPool(address tokenA, address tokenB) internal {
        (address c0, address c1) = _sort(tokenA, tokenB);
        delete _defaultPools[_pairKey(c0, c1)];
        emit DefaultPoolRemoved(c0, c1);
    }

    function _sort(address a, address b) internal pure returns (address, address) {
        return a < b ? (a, b) : (b, a);
    }

    function _pairKey(address c0, address c1) internal pure returns (bytes32) {
        return keccak256(abi.encode(c0, c1));
    }
}
