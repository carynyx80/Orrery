// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title OrreryVesting
/// @notice Immutable per-beneficiary cliff + linear vesting measured strictly with `block.timestamp`.
///         Nothing vests before `start + cliffDuration`; afterwards tokens release linearly over `vestingDuration`.
///         Schedules are written exactly once by the funder via `initialize`, after which the contract has no admin.
///         Deployment flow: deploy vesting -> mint/transfer ORRY to it -> funder calls `initialize(token, schedules)`.
///         Any shortfall between the contract balance and the schedule total is pulled from the funder.
contract OrreryVesting {
    using SafeERC20 for IERC20;

    struct ScheduleInput {
        address beneficiary;
        uint256 totalAmount;
        uint64 start;
        uint64 cliffDuration;
        uint64 vestingDuration;
    }

    struct Schedule {
        uint256 totalAmount;
        uint256 released;
        uint64 start;
        uint64 cliffEnd;
        uint64 end;
    }

    uint64 public constant MAX_DURATION = 10 * 365 days;

    address public funder;
    IERC20 public token;
    bool public initialized;
    uint256 public totalAllocated;
    uint256 public totalReleased;

    mapping(address beneficiary => Schedule) private _schedules;
    address[] private _beneficiaries;

    error NotFunder();
    error AlreadyInitialized();
    error NotInitialized();
    error ZeroAddress();
    error EmptySchedules();
    error InvalidSchedule(uint256 index);
    error DuplicateBeneficiary(address beneficiary);
    error NoSchedule(address beneficiary);
    error NothingToRelease(address beneficiary);

    event VestingInitialized(address indexed token, uint256 totalAllocated, uint256 beneficiaryCount);
    event ScheduleCreated(address indexed beneficiary, uint256 totalAmount, uint64 start, uint64 cliffEnd, uint64 end);
    event Released(address indexed beneficiary, uint256 amount, uint256 totalReleasedToBeneficiary);

    constructor(address funder_) {
        if (funder_ == address(0)) revert ZeroAddress();
        funder = funder_;
    }

    /// @notice One-time: binds the vesting token and writes all schedules. Clears the funder role permanently.
    function initialize(IERC20 token_, ScheduleInput[] calldata schedules) external {
        if (msg.sender != funder) revert NotFunder();
        if (initialized) revert AlreadyInitialized();
        if (address(token_) == address(0)) revert ZeroAddress();
        uint256 len = schedules.length;
        if (len == 0) revert EmptySchedules();

        initialized = true;
        token = token_;
        funder = address(0);

        uint256 total;
        for (uint256 i = 0; i < len; ++i) {
            ScheduleInput calldata s = schedules[i];
            if (
                s.beneficiary == address(0) || s.totalAmount == 0 || s.start == 0 || s.cliffDuration > MAX_DURATION
                    || s.vestingDuration > MAX_DURATION
            ) revert InvalidSchedule(i);
            if (_schedules[s.beneficiary].totalAmount != 0) revert DuplicateBeneficiary(s.beneficiary);
            uint64 cliffEnd = s.start + s.cliffDuration;
            uint64 end = cliffEnd + s.vestingDuration;
            _schedules[s.beneficiary] =
                Schedule({totalAmount: s.totalAmount, released: 0, start: s.start, cliffEnd: cliffEnd, end: end});
            _beneficiaries.push(s.beneficiary);
            total += s.totalAmount;
            emit ScheduleCreated(s.beneficiary, s.totalAmount, s.start, cliffEnd, end);
        }
        totalAllocated = total;

        uint256 balance = token_.balanceOf(address(this));
        if (balance < total) token_.safeTransferFrom(msg.sender, address(this), total - balance);
        emit VestingInitialized(address(token_), total, len);
    }

    /// @notice Releases the vested-but-unreleased amount to `beneficiary`. Callable by anyone.
    function release(address beneficiary) external returns (uint256 amount) {
        if (!initialized) revert NotInitialized();
        Schedule storage s = _schedules[beneficiary];
        if (s.totalAmount == 0) revert NoSchedule(beneficiary);
        amount = _vested(s, block.timestamp) - s.released;
        if (amount == 0) revert NothingToRelease(beneficiary);
        s.released += amount;
        totalReleased += amount;
        token.safeTransfer(beneficiary, amount);
        emit Released(beneficiary, amount, s.released);
    }

    /// @notice Cumulative vested amount (released + releasable) of `beneficiary` at `timestamp`.
    function vestedAmount(address beneficiary, uint64 timestamp) external view returns (uint256) {
        return _vested(_schedules[beneficiary], timestamp);
    }

    function releasable(address beneficiary) external view returns (uint256) {
        Schedule storage s = _schedules[beneficiary];
        return _vested(s, block.timestamp) - s.released;
    }

    function getSchedule(address beneficiary) external view returns (Schedule memory) {
        return _schedules[beneficiary];
    }

    function beneficiaries() external view returns (address[] memory) {
        return _beneficiaries;
    }

    function _vested(Schedule storage s, uint256 timestamp) internal view returns (uint256) {
        if (s.totalAmount == 0 || timestamp < s.cliffEnd) return 0;
        if (timestamp >= s.end) return s.totalAmount;
        return Math.mulDiv(s.totalAmount, timestamp - s.cliffEnd, s.end - s.cliffEnd);
    }
}
