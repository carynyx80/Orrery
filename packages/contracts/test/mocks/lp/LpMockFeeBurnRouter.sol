// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IFeeBurnRouter} from "../../../src/interfaces/IFeeBurnRouter.sol";

/// @notice Test-only push-model fee sink: verifies the notified amount was transferred in beforehand.
contract LpMockFeeBurnRouter is IFeeBurnRouter {
    mapping(address => uint256) public accounted;
    mapping(FeeSource => uint256) public revenueBySource;
    uint256 public notifications;

    error FeeNotReceived();
    error NotSupportedInMock();

    function notifyProtocolFee(address token, uint256 amount, FeeSource source) external {
        if (IERC20(token).balanceOf(address(this)) < accounted[token] + amount) revert FeeNotReceived();
        accounted[token] += amount;
        revenueBySource[source] += amount;
        notifications++;
        emit ProtocolFeeReceived(token, amount, source, block.timestamp);
    }

    function depositExternalRevenue(uint256, bytes32) external pure {
        revert NotSupportedInMock();
    }
}
