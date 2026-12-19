// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {CoreBase} from "../../unit/core/CoreBase.sol";
import {OrreryCredit} from "../../../src/core/OrreryCredit.sol";

contract OrreryCreditFuzzTest is CoreBase {
    /// @notice Seize math: never more than the balance, never more value than repay * (1 + bonus) plus at most
    ///         one raw unit / one micro-USDG of rounding, and the repay is never increased.
    function testFuzz_computeSeize_neverOverSeizes(
        uint256 repay,
        uint256 priceWad,
        uint8 dec,
        uint16 bonus,
        uint256 balance
    ) public view {
        dec = uint8(bound(dec, 0, 18));
        bonus = uint16(bound(bonus, 0, 1000));
        repay = bound(repay, 1, 1e15); // up to 1B USDG
        priceWad = bound(priceWad, 1e10, 1e26); // 1e-8 .. 1e8 USD
        balance = bound(balance, 1, 1e30);
        uint256 unit = 10 ** uint256(dec);

        (uint256 actualRepay, uint256 seized) = credit.computeSeize(repay, priceWad, dec, bonus, balance);
        assertLe(seized, balance);
        assertLe(actualRepay, repay);

        uint256 seizedValue = Math.mulDiv(seized, priceWad, unit);
        uint256 entitled = Math.mulDiv(actualRepay * 1e12, 10_000 + bonus, 10_000);
        uint256 tolerance = Math.mulDiv(1, priceWad, unit, Math.Rounding.Ceil) + 2 + 1e12 * 2;
        assertLe(seizedValue, entitled + tolerance, "over-seized");
        if (seized < balance) {
            // liquidator receives at least its entitlement (rounded up to a raw unit)
            assertGe(seizedValue + Math.mulDiv(1, priceWad, unit, Math.Rounding.Ceil) + 1, entitled);
        }
    }

    /// @notice End-to-end: close factor respected (50% vs 100%), collateral never over-seized.
    function testFuzz_liquidate_closeFactorAndBonus(uint256 wethAmt, uint256 borrowBps, uint256 newPrice, uint256 repay)
        public
    {
        wethAmt = bound(wethAmt, 0.01e18, 300e18);
        _deposit(alice, weth, wethAmt);
        uint256 maxBorrow = credit.maxBorrowUsdg(alice);
        borrowBps = bound(borrowBps, 5000, 10_000);
        uint256 borrowAmt = maxBorrow * borrowBps / 10_000;
        vm.assume(borrowAmt > 0);
        _borrow(alice, borrowAmt);

        newPrice = bound(newPrice, 100, 2000);
        // casting to 'int256' is safe because newPrice is bounded to [100, 2000]
        // forge-lint: disable-next-line(unsafe-typecast)
        wethFeed.setAnswer(int256(newPrice) * 1e8);
        uint256 debt = credit.debtOf(alice);
        uint256 hf = credit.healthFactorWad(alice);
        _fundAndApproveVault(liquidator, 2_000_000e6);
        repay = bound(repay, 1, 2 * debt);

        uint256 balBefore = credit.collateralOf(alice, address(weth));
        vm.prank(liquidator);
        if (hf >= 1e18) {
            vm.expectRevert();
            credit.liquidate(alice, address(weth), repay, 0);
            return;
        }
        try credit.liquidate(alice, address(weth), repay, 0) returns (uint256 actualRepay, uint256 seized) {
            uint256 closeBps = (hf >= 0.9e18 && debt >= 100e6) ? 5000 : 10_000;
            assertLe(actualRepay, debt * closeBps / 10_000);
            assertLe(actualRepay, repay);
            assertLe(seized, balBefore);
            assertEq(weth.balanceOf(liquidator), seized);
            uint256 seizedValue = seized * (newPrice * 1e18) / 1e18;
            uint256 entitled = actualRepay * 1e12 * 10_500 / 10_000;
            assertLe(seizedValue, entitled + newPrice * 1e18 / 1e18 + 3e12, "over-seized");
            if (credit.accountTokensLength(alice) == 0) assertEq(credit.debtOf(alice), 0);
        } catch (bytes memory reason) {
            // only possible for sub-unit liquidations
            assertEq(reason, abi.encodeWithSelector(OrreryCredit.LiquidationTooSmall.selector));
        }
    }
}
