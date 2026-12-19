// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IOrreryVault {
    function asset() external view returns (address);
    function accrueInterest() external;
    /// @return RAY-scaled cumulative borrow index (starts at 1e27). Call accrueInterest() first for an exact value.
    function borrowIndex() external view returns (uint256);
    /// @return borrow index including interest accrued up to block.timestamp (view, no state change).
    function currentBorrowIndex() external view returns (uint256);
    function totalBorrows() external view returns (uint256);
    /// @notice Only authorized borrowers (OrreryCredit, OrreryLPCredit). Sends `usdgAmount` USDG to `to`.
    function borrowFor(address to, uint256 usdgAmount) external;
    /// @notice Only authorized borrowers. Pulls `usdgAmount` USDG from `payer` (payer must approve the VAULT). Never paused.
    function repayFrom(address payer, uint256 usdgAmount) external;
    /// @notice Only authorized borrowers. Writes off residual debt against lenders.
    function realizeBadDebt(uint256 usdgAmount) external;
}
