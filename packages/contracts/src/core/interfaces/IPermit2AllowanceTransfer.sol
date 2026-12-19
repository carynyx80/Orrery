// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Minimal subset of Uniswap Permit2's IAllowanceTransfer
///         (Permit2 on chain 4663: 0x000000000022D473030F116dDEE9F6B43aC78BA3). Struct layouts match Permit2 exactly.
interface IPermit2AllowanceTransfer {
    struct PermitDetails {
        address token;
        uint160 amount;
        uint48 expiration;
        uint48 nonce;
    }

    struct PermitSingle {
        PermitDetails details;
        address spender;
        uint256 sigDeadline;
    }

    function permit(address owner, PermitSingle memory permitSingle, bytes calldata signature) external;

    function transferFrom(address from, address to, uint160 amount, address token) external;

    function allowance(address user, address token, address spender)
        external
        view
        returns (uint160 amount, uint48 expiration, uint48 nonce);
}
