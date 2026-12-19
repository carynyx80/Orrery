// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

/// @title OwnerTimelock
/// @notice 24h OpenZeppelin TimelockController that owns every Orrery core contract (spec §7.4).
///         The 3-of-5 Safe multisig is the sole proposer, executor and canceller. There is no admin
///         (`admin = address(0)`), so roles can only change through the timelock itself.
/// @dev The 24h floor is enforced twice: the constructor rejects a shorter delay, and `getMinDelay()` never returns
///      less than `MIN_DELAY` even if a (timelocked) `updateDelay` call tried to lower it.
contract OwnerTimelock is TimelockController {
    uint256 public constant MIN_DELAY = 86_400;

    error DelayBelowMinimum(uint256 minDelay);
    error ZeroSafeMultisig();

    constructor(uint256 minDelay, address safeMultisig)
        TimelockController(minDelay, _single(safeMultisig), _single(safeMultisig), address(0))
    {
        if (minDelay < MIN_DELAY) revert DelayBelowMinimum(minDelay);
    }

    /// @inheritdoc TimelockController
    function getMinDelay() public view override returns (uint256) {
        uint256 d = super.getMinDelay();
        return d < MIN_DELAY ? MIN_DELAY : d;
    }

    function _single(address safeMultisig) private pure returns (address[] memory arr) {
        if (safeMultisig == address(0)) revert ZeroSafeMultisig();
        arr = new address[](1);
        arr[0] = safeMultisig;
    }
}
