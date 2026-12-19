// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IOrrerySwapRouter} from "../interfaces/IOrrerySwapRouter.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {IFeeBurnRouter} from "../interfaces/IFeeBurnRouter.sol";
import {V4SwapExecutor} from "./V4SwapExecutor.sol";

/// @title OrrerySwapRouter
/// @notice Exact-input single- and multi-hop swaps routed directly through the Robinhood Chain Uniswap v4
///         PoolManager. Open access (no routing key). A transparent protocol fee is deducted from the output
///         token and pushed to the FeeBurnRouter (source SWAP). Hard-denied tokens are rejected on every leg.
///         ERC20 only; native ETH must be wrapped to WETH by the caller. Fee-on-transfer tokens are not supported
///         (PoolManager settlement requires the exact owed amount to arrive).
contract OrrerySwapRouter is IOrrerySwapRouter, V4SwapExecutor, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant BPS = 10_000;
    uint16 public constant MAX_SWAP_FEE_BPS = 30;
    uint16 public constant DEFAULT_SWAP_FEE_BPS = 10;

    IAssetRegistry public immutable registry;
    IFeeBurnRouter public immutable feeBurnRouter;

    uint16 public swapFeeBps;

    error DeadlineExpired(uint256 deadline, uint256 timestamp);
    error ZeroAmount();
    error ZeroAddress();
    error InsufficientOutput(uint256 amountOut, uint256 minAmountOut);
    error FeeTooHigh(uint256 feeBps, uint256 maxFeeBps);

    event SwapFeeBpsUpdated(uint16 previousFeeBps, uint16 newFeeBps);

    constructor(IPoolManager poolManager_, IAssetRegistry registry_, IFeeBurnRouter feeBurnRouter_, address owner_)
        V4SwapExecutor(poolManager_)
        Ownable(owner_)
    {
        if (
            address(poolManager_) == address(0) || address(registry_) == address(0)
                || address(feeBurnRouter_) == address(0)
        ) revert ZeroAddress();
        registry = registry_;
        feeBurnRouter = feeBurnRouter_;
        swapFeeBps = DEFAULT_SWAP_FEE_BPS;
        emit SwapFeeBpsUpdated(0, DEFAULT_SWAP_FEE_BPS);
    }

    // ------------------------------------------------------------------
    // Governance
    // ------------------------------------------------------------------

    function setSwapFeeBps(uint16 newFeeBps) external onlyOwner {
        if (newFeeBps > MAX_SWAP_FEE_BPS) revert FeeTooHigh(newFeeBps, MAX_SWAP_FEE_BPS);
        emit SwapFeeBpsUpdated(swapFeeBps, newFeeBps);
        swapFeeBps = newFeeBps;
    }

    /// @notice Registers the pool used when `v4Path` is empty for the (tokenA, tokenB) pair.
    function setDefaultPool(address tokenA, address tokenB, uint24 fee, int24 tickSpacing, address hooks)
        external
        onlyOwner
    {
        _revertIfDenied(tokenA);
        _revertIfDenied(tokenB);
        _setDefaultPool(tokenA, tokenB, fee, tickSpacing, hooks);
    }

    function removeDefaultPool(address tokenA, address tokenB) external onlyOwner {
        _removeDefaultPool(tokenA, tokenB);
    }

    // ------------------------------------------------------------------
    // Swaps
    // ------------------------------------------------------------------

    /// @inheritdoc IOrrerySwapRouter
    function swapExactInput(
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 minAmountOut,
        address recipient,
        uint256 deadline,
        address referrer,
        bytes calldata v4Path
    ) external nonReentrant returns (uint256 amountOut) {
        if (block.timestamp > deadline) revert DeadlineExpired(deadline, block.timestamp);
        if (amountIn == 0) revert ZeroAmount();
        if (recipient == address(0)) revert ZeroAddress();
        SwapStep[] memory steps = _prepareRoute(tokenIn, tokenOut, v4Path);
        uint256 received = _pullExact(tokenIn, amountIn);
        uint256 feeAmount;
        (amountOut, feeAmount) = _swapAndChargeFee(tokenIn, received, tokenOut, steps);
        if (amountOut < minAmountOut) revert InsufficientOutput(amountOut, minAmountOut);
        IERC20(tokenOut).safeTransfer(recipient, amountOut);
        emit OrrerySwap(msg.sender, tokenIn, tokenOut, received, amountOut, feeAmount, referrer);
    }

    /// @notice Fee that would be charged on a gross output amount at the current `swapFeeBps`.
    function quoteFee(uint256 grossAmountOut) external view returns (uint256) {
        return Math.mulDiv(grossAmountOut, swapFeeBps, BPS, Math.Rounding.Ceil);
    }

    function _prepareRoute(address tokenIn, address tokenOut, bytes calldata v4Path)
        internal
        view
        returns (SwapStep[] memory steps)
    {
        _revertIfDenied(tokenIn);
        _revertIfDenied(tokenOut);
        address[] memory touched;
        (steps, touched) = _buildSteps(tokenIn, tokenOut, v4Path);
        for (uint256 i = 0; i < touched.length; ++i) {
            _revertIfDenied(touched[i]);
        }
    }

    function _pullExact(address token, uint256 amount) internal returns (uint256 received) {
        uint256 balanceBefore = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        received = IERC20(token).balanceOf(address(this)) - balanceBefore;
        if (received == 0) revert ZeroAmount();
    }

    function _swapAndChargeFee(address tokenIn, uint256 amountIn, address tokenOut, SwapStep[] memory steps)
        internal
        returns (uint256 amountOut, uint256 feeAmount)
    {
        uint256 grossOut = _swapExactInput(tokenIn, amountIn, tokenOut, steps);
        feeAmount = Math.mulDiv(grossOut, swapFeeBps, BPS, Math.Rounding.Ceil);
        amountOut = grossOut - feeAmount;
        if (feeAmount > 0) {
            IERC20(tokenOut).safeTransfer(address(feeBurnRouter), feeAmount);
            feeBurnRouter.notifyProtocolFee(tokenOut, feeAmount, IFeeBurnRouter.FeeSource.SWAP);
        }
    }

    function _revertIfDenied(address token) internal view {
        if (registry.isHardDenied(token)) revert IAssetRegistry.TokenHardDenied(token);
    }
}
