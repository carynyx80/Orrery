// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {OwnerTimelock} from "../../../src/governance/OwnerTimelock.sol";
import {OrreryAssetRegistry} from "../../../src/core/OrreryAssetRegistry.sol";
import {OrreryVault} from "../../../src/core/OrreryVault.sol";
import {MockERC20} from "../../mocks/core/MockERC20.sol";

contract OwnerTimelockTest is Test {
    address internal safe = makeAddr("safe");
    OwnerTimelock internal timelock;

    function setUp() public {
        timelock = new OwnerTimelock(86_400, safe);
    }

    function test_constructor_enforcesMinDelay() public {
        vm.expectRevert(abi.encodeWithSelector(OwnerTimelock.DelayBelowMinimum.selector, uint256(86_399)));
        new OwnerTimelock(86_399, safe);
        vm.expectRevert(OwnerTimelock.ZeroSafeMultisig.selector);
        new OwnerTimelock(86_400, address(0));
        OwnerTimelock longer = new OwnerTimelock(2 days, safe);
        assertEq(longer.getMinDelay(), 2 days);
    }

    function test_roles() public view {
        assertEq(timelock.getMinDelay(), 86_400);
        assertTrue(timelock.hasRole(timelock.PROPOSER_ROLE(), safe));
        assertTrue(timelock.hasRole(timelock.EXECUTOR_ROLE(), safe));
        assertTrue(timelock.hasRole(timelock.CANCELLER_ROLE(), safe));
        assertFalse(timelock.hasRole(timelock.DEFAULT_ADMIN_ROLE(), safe));
        assertFalse(timelock.hasRole(timelock.DEFAULT_ADMIN_ROLE(), address(this)));
        assertTrue(timelock.hasRole(timelock.DEFAULT_ADMIN_ROLE(), address(timelock)));
    }

    function test_24hDelayEnforcedEndToEnd() public {
        MockERC20 usdg = new MockERC20("USDG", "USDG", 6);
        OrreryVault vault = new OrreryVault(address(usdg), address(0), address(timelock), makeAddr("guardian"));
        bytes memory data = abi.encodeCall(OrreryVault.setReserveFactor, (uint16(1500)));

        vm.prank(safe);
        vm.expectRevert(
            abi.encodeWithSelector(
                TimelockController.TimelockInsufficientDelay.selector, uint256(86_399), uint256(86_400)
            )
        );
        timelock.schedule(address(vault), 0, data, bytes32(0), bytes32(0), 86_399);

        vm.expectRevert();
        vm.prank(makeAddr("stranger"));
        timelock.schedule(address(vault), 0, data, bytes32(0), bytes32(0), 86_400);

        vm.prank(safe);
        timelock.schedule(address(vault), 0, data, bytes32(0), bytes32(0), 86_400);

        vm.warp(block.timestamp + 86_399);
        vm.prank(safe);
        vm.expectRevert();
        timelock.execute(address(vault), 0, data, bytes32(0), bytes32(0));

        vm.warp(block.timestamp + 1);
        vm.prank(safe);
        timelock.execute(address(vault), 0, data, bytes32(0), bytes32(0));
        assertEq(vault.reserveFactorBps(), 1500);
    }

    function test_updateDelayCannotGoBelowFloor() public {
        bytes memory data = abi.encodeCall(TimelockController.updateDelay, (uint256(60)));
        vm.prank(safe);
        timelock.schedule(address(timelock), 0, data, bytes32(0), bytes32(0), 86_400);
        vm.warp(block.timestamp + 86_400);
        vm.prank(safe);
        timelock.execute(address(timelock), 0, data, bytes32(0), bytes32(0));
        assertEq(timelock.getMinDelay(), 86_400);

        vm.prank(safe);
        vm.expectRevert(
            abi.encodeWithSelector(TimelockController.TimelockInsufficientDelay.selector, uint256(60), uint256(86_400))
        );
        timelock.schedule(address(timelock), 0, data, bytes32(0), keccak256("x"), 60);
    }

    function test_registryOwnedByTimelock() public {
        OrreryAssetRegistry registry = new OrreryAssetRegistry(address(timelock));
        assertEq(registry.owner(), address(timelock));
    }
}
