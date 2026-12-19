// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {OrreryVault} from "../../../src/core/OrreryVault.sol";
import {OrreryCredit} from "../../../src/core/OrreryCredit.sol";
import {MockERC20} from "../../mocks/core/MockERC20.sol";
import {MockAggregator} from "../../mocks/core/MockAggregator.sol";

/// @notice Stateful fuzzing handler driving lenders, borrowers, liquidators, price moves and time.
contract CoreHandler is Test {
    OrreryVault internal vault;
    OrreryCredit internal credit;
    MockERC20 internal usdg;
    address internal owner;
    MockERC20[] internal tokens;
    MockAggregator[] internal feeds;
    address[] internal actors;
    address internal lender = makeAddr("inv-lender");
    address internal liq = makeAddr("inv-liquidator");

    bool public borrowLeftUnhealthy;
    bool public healthyLiquidated;
    uint256 public successfulBorrows;
    uint256 public successfulLiquidations;

    constructor(
        OrreryVault vault_,
        OrreryCredit credit_,
        MockERC20 usdg_,
        address owner_,
        MockERC20[] memory tokens_,
        MockAggregator[] memory feeds_
    ) {
        vault = vault_;
        credit = credit_;
        usdg = usdg_;
        owner = owner_;
        tokens = tokens_;
        feeds = feeds_;
        actors.push(makeAddr("inv-a"));
        actors.push(makeAddr("inv-b"));
        actors.push(makeAddr("inv-c"));
        for (uint256 i; i < actors.length; ++i) {
            vm.prank(actors[i]);
            usdg.approve(address(vault), type(uint256).max);
        }
        vm.prank(lender);
        usdg.approve(address(vault), type(uint256).max);
        vm.prank(liq);
        usdg.approve(address(vault), type(uint256).max);
    }

    function _actor(uint256 s) internal view returns (address) {
        return actors[s % actors.length];
    }

    function lenderDeposit(uint256 amt) external {
        amt = bound(amt, 1e6, 1_000_000e6);
        usdg.mint(lender, amt);
        vm.prank(lender);
        vault.deposit(amt, lender);
    }

    function lenderWithdraw(uint256 amt) external {
        uint256 maxW = vault.maxWithdraw(lender);
        if (maxW == 0) return;
        amt = bound(amt, 1, maxW);
        vm.prank(lender);
        vault.withdraw(amt, lender, lender);
    }

    function depositCollateral(uint256 actorSeed, uint256 tokenSeed, uint256 amt) external {
        address a = _actor(actorSeed);
        MockERC20 t = tokens[tokenSeed % tokens.length];
        amt = bound(amt, 1, 10 ** t.decimals() * 20);
        t.mint(a, amt);
        vm.startPrank(a);
        t.approve(address(credit), amt);
        try credit.depositCollateral(address(t), amt) {} catch {}
        vm.stopPrank();
    }

    function withdrawCollateral(uint256 actorSeed, uint256 tokenSeed, uint256 amt) external {
        address a = _actor(actorSeed);
        MockERC20 t = tokens[tokenSeed % tokens.length];
        uint256 bal = credit.collateralOf(a, address(t));
        if (bal == 0) return;
        amt = bound(amt, 1, bal);
        vm.prank(a);
        try credit.withdrawCollateral(address(t), amt, a) {
            _checkNotUnhealthy(a);
        } catch {}
    }

    function borrow(uint256 actorSeed, uint256 amt) external {
        address a = _actor(actorSeed);
        uint256 maxB = credit.maxBorrowUsdg(a);
        // mostly borrow close to the limit (to create liquidatable positions), sometimes beyond it
        amt = bound(amt, maxB / 2 + 1, maxB + 100e6);
        vm.prank(a);
        try credit.borrow(amt, a) {
            successfulBorrows++;
            _checkNotUnhealthy(a);
        } catch {}
    }

    function repay(uint256 actorSeed, uint256 amt) external {
        address a = _actor(actorSeed);
        uint256 debt = credit.debtOf(a);
        if (debt == 0) return;
        amt = bound(amt, 1, debt + 10);
        usdg.mint(a, amt);
        vm.prank(a);
        credit.repay(a, amt);
    }

    function movePrice(uint256 feedSeed, uint256 bps) external {
        MockAggregator f = feeds[feedSeed % feeds.length];
        bps = bound(bps, 7000, 13_000);
        // casting to 'int256' is safe because bps is bounded to [7000, 13000]
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 next = f.answer() * int256(bps) / 10_000;
        if (next <= 0) next = 1;
        f.setAnswer(next);
    }

    function warp(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 1, 30 days));
        for (uint256 i; i < feeds.length; ++i) {
            feeds[i].setAnswer(feeds[i].answer());
        }
    }

    function liquidate(uint256 actorSeed, uint256 tokenSeed, uint256 amt) external {
        address a = _actor(actorSeed);
        MockERC20 t = tokens[tokenSeed % tokens.length];
        uint256 debt = credit.debtOf(a);
        if (debt == 0) return;
        uint256 hfBefore;
        try credit.healthFactorWad(a) returns (uint256 hf) {
            hfBefore = hf;
        } catch {
            return;
        }
        amt = bound(amt, 1, debt);
        usdg.mint(liq, amt);
        vm.prank(liq);
        try credit.liquidate(a, address(t), amt, 0) {
            successfulLiquidations++;
            if (hfBefore >= 1e18) healthyLiquidated = true;
        } catch {}
    }

    function setReserveFactor(uint16 bps) external {
        vm.prank(owner);
        try vault.setReserveFactor(bps) {} catch {}
    }

    function sweep() external {
        try vault.sweepProtocolFees() {} catch {}
    }

    function _checkNotUnhealthy(address a) internal {
        if (credit.debtOf(a) == 0) return;
        if (credit.healthFactorWad(a) < 1e18) borrowLeftUnhealthy = true;
        if (credit.borrowPowerUsdWad(a) < credit.totalDebtUsdWad(a)) borrowLeftUnhealthy = true;
    }
}
