// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IOrreryVault} from "../../../src/interfaces/IOrreryVault.sol";

/// @notice Test-only vault: holds USDG liquidity, a RAY borrow index that grows at a fixed per-second rate,
///         and the authorized-borrower borrowFor/repayFrom/realizeBadDebt surface of OrreryVault.
contract LpMockVault is IOrreryVault {
    using SafeERC20 for IERC20;

    uint256 internal constant RAY = 1e27;

    address public immutable asset;
    address public borrower;
    uint256 public borrowIndex = RAY;
    uint256 public totalBorrows;
    uint256 public ratePerSecondRay;
    uint256 public lastAccrual;
    uint256 public badDebt;

    error NotBorrower();

    constructor(address asset_) {
        asset = asset_;
        lastAccrual = block.timestamp;
    }

    function setBorrower(address b) external {
        borrower = b;
    }

    function setRatePerSecondRay(uint256 r) external {
        accrueInterest();
        ratePerSecondRay = r;
    }

    function setBorrowIndex(uint256 idx) external {
        borrowIndex = idx;
        lastAccrual = block.timestamp;
    }

    function currentBorrowIndex() public view returns (uint256) {
        uint256 dt = block.timestamp - lastAccrual;
        if (dt == 0 || ratePerSecondRay == 0) return borrowIndex;
        return borrowIndex + Math.mulDiv(borrowIndex, ratePerSecondRay * dt, RAY, Math.Rounding.Ceil);
    }

    function accrueInterest() public {
        uint256 newIndex = currentBorrowIndex();
        if (totalBorrows > 0 && newIndex != borrowIndex) {
            totalBorrows = Math.mulDiv(totalBorrows, newIndex, borrowIndex, Math.Rounding.Ceil);
        }
        borrowIndex = newIndex;
        lastAccrual = block.timestamp;
    }

    function borrowFor(address to, uint256 usdgAmount) external {
        if (msg.sender != borrower) revert NotBorrower();
        totalBorrows += usdgAmount;
        IERC20(asset).safeTransfer(to, usdgAmount);
    }

    function repayFrom(address payer, uint256 usdgAmount) external {
        if (msg.sender != borrower) revert NotBorrower();
        totalBorrows = usdgAmount > totalBorrows ? 0 : totalBorrows - usdgAmount;
        IERC20(asset).safeTransferFrom(payer, address(this), usdgAmount);
    }

    function realizeBadDebt(uint256 usdgAmount) external {
        if (msg.sender != borrower) revert NotBorrower();
        totalBorrows = usdgAmount > totalBorrows ? 0 : totalBorrows - usdgAmount;
        badDebt += usdgAmount;
    }
}
