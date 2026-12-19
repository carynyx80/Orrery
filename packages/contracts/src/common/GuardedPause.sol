// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IPauseable} from "../interfaces/IPauseable.sol";

/// @notice Shared pause logic: guardian may only pause NEW activity; unpausing requires the owner (24h timelock).
abstract contract GuardedPause is Ownable, IPauseable {
    error NotGuardianOrOwner();
    error NewActivityIsPaused();

    address public pauseGuardian;
    bool public newActivityPaused;

    constructor(address guardian) {
        pauseGuardian = guardian;
        emit PauseGuardianSet(guardian);
    }

    modifier whenNewActivityAllowed() {
        if (newActivityPaused) revert NewActivityIsPaused();
        _;
    }

    function setPauseGuardian(address guardian) external onlyOwner {
        pauseGuardian = guardian;
        emit PauseGuardianSet(guardian);
    }

    function pauseNewActivity() external {
        if (msg.sender != pauseGuardian && msg.sender != owner()) revert NotGuardianOrOwner();
        newActivityPaused = true;
        emit NewActivityPaused(msg.sender);
    }

    function unpauseNewActivity() external onlyOwner {
        newActivityPaused = false;
        emit NewActivityUnpaused(msg.sender);
    }
}
