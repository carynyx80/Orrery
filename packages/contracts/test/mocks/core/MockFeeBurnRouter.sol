// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IFeeBurnRouter} from "../../../src/interfaces/IFeeBurnRouter.sol";

/// @notice Test-only FeeBurnRouter: records push-model notifications and checks the balance delta.
contract MockFeeBurnRouter is IFeeBurnRouter {
    struct Notification {
        address sender;
        address token;
        uint256 amount;
        FeeSource source;
    }

    Notification[] public notifications;
    mapping(address token => uint256) public accounted;
    mapping(address token => uint256) public totalNotified;
    bool public shouldRevert;

    function setShouldRevert(bool r) external {
        shouldRevert = r;
    }

    function notifyProtocolFee(address token, uint256 amount, FeeSource source) external {
        require(!shouldRevert, "MockFeeBurnRouter: revert");
        uint256 bal = IERC20(token).balanceOf(address(this));
        require(bal >= accounted[token] + amount, "MockFeeBurnRouter: not received");
        accounted[token] += amount;
        totalNotified[token] += amount;
        notifications.push(Notification(msg.sender, token, amount, source));
        emit ProtocolFeeReceived(token, amount, source, block.timestamp);
    }

    function depositExternalRevenue(uint256, bytes32) external pure {
        revert("MockFeeBurnRouter: unsupported");
    }

    function notificationsLength() external view returns (uint256) {
        return notifications.length;
    }
}
