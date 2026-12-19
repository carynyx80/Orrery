// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IOrrerySwapRouter} from "../../../src/interfaces/IOrrerySwapRouter.sol";

/// @notice Test-only swap router: pulls tokenIn and pays tokenOut from its own balance at a fixed WAD rate.
contract MockSwapRouter is IOrrerySwapRouter {
    using SafeERC20 for IERC20;

    /// @notice amountOut = amountIn * rateWad / 1e18
    uint256 public rateWad;
    address public lastRecipient;
    bytes public lastPath;

    constructor(uint256 rateWad_) {
        rateWad = rateWad_;
    }

    function swapExactInput(
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 minAmountOut,
        address recipient,
        uint256 deadline,
        address referrer,
        bytes calldata v4Path
    ) external returns (uint256 amountOut) {
        require(block.timestamp <= deadline, "MockSwapRouter: expired");
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        amountOut = amountIn * rateWad / 1e18;
        require(amountOut >= minAmountOut, "MockSwapRouter: slippage");
        IERC20(tokenOut).safeTransfer(recipient, amountOut);
        lastRecipient = recipient;
        lastPath = v4Path;
        emit OrrerySwap(msg.sender, tokenIn, tokenOut, amountIn, amountOut, 0, referrer);
    }
}
