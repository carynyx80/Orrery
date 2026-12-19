// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {CoreBase} from "../../unit/core/CoreBase.sol";

contract OrreryVaultFuzzTest is CoreBase {
    address internal borrowerContract = makeAddr("borrowerContract");

    function setUp() public override {
        super.setUp();
        vm.prank(owner);
        vault.setBorrower(borrowerContract, true);
        usdg.mint(borrowerContract, 100_000_000e6);
        vm.prank(borrowerContract);
        usdg.approve(address(vault), type(uint256).max);
    }

    /// @notice Borrow index, total borrows and total assets never decrease as time passes.
    function testFuzz_interestMonotonic(uint256 borrowAmt, uint32[4] memory dts, uint16 rf) public {
        borrowAmt = bound(borrowAmt, 1, LENDER_DEPOSIT);
        rf = uint16(bound(rf, 0, 2000));
        vm.prank(owner);
        vault.setReserveFactor(rf);
        vm.prank(borrowerContract);
        vault.borrowFor(borrowerContract, borrowAmt);

        uint256 lastIdx = vault.borrowIndex();
        uint256 lastTb = vault.totalBorrows();
        uint256 lastAssets = vault.totalAssets();
        for (uint256 i; i < dts.length; ++i) {
            vm.warp(block.timestamp + bound(dts[i], 0, 3 * 365 days));
            uint256 viewIdx = vault.currentBorrowIndex();
            vault.accrueInterest();
            assertEq(vault.borrowIndex(), viewIdx);
            assertGe(vault.borrowIndex(), lastIdx);
            assertGe(vault.totalBorrows(), lastTb);
            assertGe(vault.totalAssets(), lastAssets);
            assertGe(vault.totalAssets(), vault.totalBorrows());
            assertLe(vault.accruedProtocolFeesUsdg(), usdg.balanceOf(address(vault)));
            lastIdx = vault.borrowIndex();
            lastTb = vault.totalBorrows();
            lastAssets = vault.totalAssets();
        }
    }

    /// @notice Compounding across more accruals never yields less index growth than a single accrual (ceil rounding).
    function testFuzz_splitAccrualNotCheaper(uint256 borrowAmt, uint32 dt) public {
        borrowAmt = bound(borrowAmt, 1e6, LENDER_DEPOSIT / 2);
        dt = uint32(bound(dt, 2, 365 days));
        vm.prank(borrowerContract);
        vault.borrowFor(borrowerContract, borrowAmt);
        uint256 snap = vm.snapshotState();
        vm.warp(block.timestamp + dt);
        vault.accrueInterest();
        uint256 single = vault.borrowIndex();
        vm.revertToState(snap);
        vm.warp(block.timestamp + dt / 2);
        vault.accrueInterest();
        vm.warp(block.timestamp + (dt - dt / 2));
        vault.accrueInterest();
        assertGe(vault.borrowIndex(), single);
    }

    function _seedState(uint256 borrowAmt, uint32 dt) internal {
        borrowAmt = bound(borrowAmt, 0, LENDER_DEPOSIT);
        if (borrowAmt > 0) {
            vm.prank(borrowerContract);
            vault.borrowFor(borrowerContract, borrowAmt);
        }
        vm.warp(block.timestamp + bound(dt, 0, 2 * 365 days));
    }

    /// @notice Depositing then immediately redeeming never returns more than deposited.
    function testFuzz_depositRedeemNoProfit(uint256 assets, uint256 borrowAmt, uint32 dt) public {
        _seedState(borrowAmt, dt);
        assets = bound(assets, 1, 1e15);
        usdg.mint(alice, assets);
        vm.startPrank(alice);
        usdg.approve(address(vault), assets);
        uint256 shares = vault.deposit(assets, alice);
        assertEq(shares, vault.balanceOf(alice));
        uint256 maxR = vault.maxRedeem(alice);
        uint256 out = vault.redeem(maxR < shares ? maxR : shares, alice, alice);
        vm.stopPrank();
        assertLe(out, assets);
    }

    /// @notice Minting shares costs at least as much as those shares can withdraw.
    function testFuzz_mintWithdrawNoProfit(uint256 shares, uint256 borrowAmt, uint32 dt) public {
        _seedState(borrowAmt, dt);
        shares = bound(shares, 1, 1e21);
        uint256 cost = vault.previewMint(shares);
        usdg.mint(alice, cost);
        vm.startPrank(alice);
        usdg.approve(address(vault), cost);
        uint256 paid = vault.mint(shares, alice);
        assertEq(paid, cost);
        uint256 back = vault.previewRedeem(shares);
        vm.stopPrank();
        assertLe(back, paid);
    }

    /// @notice ERC-4626 rounding directions favour the vault.
    function testFuzz_previewRoundingDirection(uint256 x, uint256 borrowAmt, uint32 dt) public {
        _seedState(borrowAmt, dt);
        vault.accrueInterest();
        x = bound(x, 0, 1e24);
        uint256 supply = vault.totalSupply() + 1e6;
        uint256 assets = vault.totalAssets() + 1;
        // floor conversions
        assertEq(vault.previewDeposit(x), Math.mulDiv(x, supply, assets, Math.Rounding.Floor));
        assertEq(vault.previewRedeem(x), Math.mulDiv(x, assets, supply, Math.Rounding.Floor));
        // ceil conversions
        assertEq(vault.previewMint(x), Math.mulDiv(x, assets, supply, Math.Rounding.Ceil));
        assertEq(vault.previewWithdraw(x), Math.mulDiv(x, supply, assets, Math.Rounding.Ceil));
        assertGe(vault.previewMint(x), vault.convertToAssets(x));
        assertGe(vault.previewWithdraw(x), vault.convertToShares(x));
    }
}
