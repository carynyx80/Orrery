// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IOrrerySwapRouter {
    /// @notice One hop of a Uniswap v4 route. `v4Path` arguments are `abi.encode(Hop[])`.
    ///         An empty path means a direct single-hop pool tokenIn/tokenOut using the default pool key
    ///         registered by governance for that pair.
    struct Hop {
        address intermediateCurrency; // currency received after this hop (last hop == tokenOut)
        uint24 fee;
        int24 tickSpacing;
        address hooks;
        bytes hookData;
    }

    event OrrerySwap(
        address indexed trader,
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        uint256 feeAmount,
        address referrer
    );

    /// @notice Pulls `amountIn` of `tokenIn` from msg.sender (ERC20 approve to this router), swaps through Uniswap v4,
    ///         deducts the protocol fee on output, sends the rest to `recipient`.
    function swapExactInput(
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 minAmountOut,
        address recipient,
        uint256 deadline,
        address referrer,
        bytes calldata v4Path
    ) external returns (uint256 amountOut);
}
