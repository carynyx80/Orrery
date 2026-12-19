// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Subset of Uniswap Permit2 `IAllowanceTransfer` (0x000000000022D473030F116dDEE9F6B43aC78BA3 on 4663).
///         The v4 PositionManager settles ERC-20 payments by pulling through Permit2 allowances.
interface IAllowanceTransferMinimal {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
    function allowance(address user, address token, address spender)
        external
        view
        returns (uint160 amount, uint48 expiration, uint48 nonce);
}
