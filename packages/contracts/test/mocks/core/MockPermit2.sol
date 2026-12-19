// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPermit2AllowanceTransfer} from "../../../src/core/interfaces/IPermit2AllowanceTransfer.sol";

/// @notice Test-only Permit2 stand-in: `permit` grants the allowance without signature checks
///         (real signature verification is exercised in the fork tests against live Permit2).
contract MockPermit2 is IPermit2AllowanceTransfer {
    struct Allowance {
        uint160 amount;
        uint48 expiration;
        uint48 nonce;
    }

    mapping(address user => mapping(address token => mapping(address spender => Allowance))) internal _allowances;

    function permit(address owner, PermitSingle memory permitSingle, bytes calldata) external {
        Allowance storage a = _allowances[owner][permitSingle.details.token][permitSingle.spender];
        require(permitSingle.details.nonce == a.nonce, "MockPermit2: nonce");
        require(block.timestamp <= permitSingle.sigDeadline, "MockPermit2: deadline");
        a.amount = permitSingle.details.amount;
        a.expiration = permitSingle.details.expiration;
        a.nonce++;
    }

    function transferFrom(address from, address to, uint160 amount, address token) external {
        Allowance storage a = _allowances[from][token][msg.sender];
        require(block.timestamp <= a.expiration, "MockPermit2: expired");
        require(a.amount >= amount, "MockPermit2: allowance");
        if (a.amount != type(uint160).max) a.amount -= amount;
        require(IERC20(token).transferFrom(from, to, amount), "MockPermit2: transfer");
    }

    function allowance(address user, address token, address spender) external view returns (uint160, uint48, uint48) {
        Allowance memory a = _allowances[user][token][spender];
        return (a.amount, a.expiration, a.nonce);
    }
}
