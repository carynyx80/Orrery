// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Implemented by OrreryVault, OrreryCredit, OrreryLPCredit, OrreryOTC.
///         pauseNewActivity is callable by the pause guardian OR the owner (timelock); unpause only by owner.
interface IPauseable {
    event PauseGuardianSet(address indexed guardian);
    event NewActivityPaused(address indexed by);
    event NewActivityUnpaused(address indexed by);

    function pauseNewActivity() external;
    function unpauseNewActivity() external;
    function newActivityPaused() external view returns (bool);
}
