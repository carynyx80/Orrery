// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {OrreryToken} from "../../src/token/OrreryToken.sol";

contract TokenHandler is Test {
    OrreryToken public token;
    address[4] public holders;
    uint256 public lastSupply;
    bool public supplyIncreased;

    constructor(OrreryToken token_, address[4] memory holders_) {
        token = token_;
        holders = holders_;
        lastSupply = token.totalSupply();
    }

    function _check() internal {
        uint256 s = token.totalSupply();
        if (s > lastSupply) supplyIncreased = true;
        lastSupply = s;
    }

    function burn(uint256 who, uint256 amount) external {
        address h = holders[who % 4];
        amount = bound(amount, 0, token.balanceOf(h));
        vm.prank(h);
        token.burn(amount);
        _check();
    }

    function burnFrom(uint256 who, uint256 spenderSeed, uint256 amount) external {
        address h = holders[who % 4];
        address spender = holders[spenderSeed % 4];
        amount = bound(amount, 0, token.balanceOf(h));
        vm.prank(h);
        token.approve(spender, amount);
        vm.prank(spender);
        token.burnFrom(h, amount);
        _check();
    }

    function transfer(uint256 from, uint256 to, uint256 amount) external {
        address f = holders[from % 4];
        amount = bound(amount, 0, token.balanceOf(f));
        vm.prank(f);
        assertTrue(token.transfer(holders[to % 4], amount));
        _check();
    }
}

contract OrreryTokenInvariantTest is Test {
    OrreryToken token;
    TokenHandler handler;

    function setUp() public {
        address[4] memory h = [makeAddr("h0"), makeAddr("h1"), makeAddr("h2"), makeAddr("h3")];
        address[] memory r = new address[](4);
        uint256[] memory a = new uint256[](4);
        for (uint256 i = 0; i < 4; ++i) {
            r[i] = h[i];
            a[i] = 25_000_000e18;
        }
        token = new OrreryToken(r, a);
        handler = new TokenHandler(token, h);
        targetContract(address(handler));
    }

    function invariant_supplyCapped() public view {
        assertLe(token.totalSupply(), 100_000_000e18);
    }

    function invariant_supplyNonIncreasing() public view {
        assertFalse(handler.supplyIncreased());
        assertEq(token.totalSupply(), handler.lastSupply());
    }

    function invariant_balancesSumToSupply() public view {
        uint256 sum;
        for (uint256 i = 0; i < 4; ++i) {
            sum += token.balanceOf(handler.holders(i));
        }
        assertEq(sum, token.totalSupply());
    }
}
