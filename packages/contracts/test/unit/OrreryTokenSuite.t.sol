// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {OrreryToken} from "../../src/token/OrreryToken.sol";
import {OrreryVesting} from "../../src/token/OrreryVesting.sol";
import {OrreryRewardsDistributor} from "../../src/token/OrreryRewardsDistributor.sol";
import {OrreryLpLocker} from "../../src/token/OrreryLpLocker.sol";
import {IPositionManagerMinimal} from "../../src/interfaces/IPositionManagerMinimal.sol";
import {MockERC20} from "../mocks/trading/MockERC20.sol";
import {MockPositionManager} from "../mocks/trading/MockPositionManager.sol";

contract OrreryTokenTest is Test {
    OrreryToken token;
    address lp = makeAddr("lp");
    address rewards = makeAddr("rewards");
    address vesting = makeAddr("vesting");

    function _dist() internal view returns (address[] memory r, uint256[] memory a) {
        r = new address[](3);
        a = new uint256[](3);
        (r[0], r[1], r[2]) = (lp, rewards, vesting);
        (a[0], a[1], a[2]) = (75_000_000e18, 15_000_000e18, 10_000_000e18);
    }

    function setUp() public {
        (address[] memory r, uint256[] memory a) = _dist();
        token = new OrreryToken(r, a);
    }

    function test_metadataAndDistribution() public view {
        assertEq(token.name(), "Orrery");
        assertEq(token.symbol(), "ORRY");
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), 100_000_000e18);
        assertEq(token.balanceOf(lp), 75_000_000e18);
        assertEq(token.balanceOf(rewards), 15_000_000e18);
        assertEq(token.balanceOf(vesting), 10_000_000e18);
    }

    function test_constructor_reverts() public {
        address[] memory r = new address[](1);
        uint256[] memory a = new uint256[](2);
        vm.expectRevert(OrreryToken.LengthMismatch.selector);
        new OrreryToken(r, a);
        vm.expectRevert(OrreryToken.EmptyDistribution.selector);
        new OrreryToken(new address[](0), new uint256[](0));
        r[0] = lp;
        uint256[] memory a1 = new uint256[](1);
        vm.expectRevert(abi.encodeWithSelector(OrreryToken.ZeroAmount.selector, 0));
        new OrreryToken(r, a1);
        a1[0] = 99_999_999e18;
        vm.expectRevert(abi.encodeWithSelector(OrreryToken.SupplyMismatch.selector, 99_999_999e18, 100_000_000e18));
        new OrreryToken(r, a1);
        a1[0] = 100_000_000e18;
        r[0] = address(0);
        vm.expectRevert();
        new OrreryToken(r, a1);
    }

    function test_burn_and_burnFrom() public {
        vm.prank(lp);
        token.burn(1e18);
        assertEq(token.totalSupply(), 100_000_000e18 - 1e18);
        vm.prank(lp);
        token.approve(address(this), 2e18);
        token.burnFrom(lp, 2e18);
        assertEq(token.totalSupply(), 100_000_000e18 - 3e18);
    }

    function test_permit() public {
        (address signer, uint256 pk) = makeAddrAndKey("signer");
        vm.prank(lp);
        assertTrue(token.transfer(signer, 10e18));
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                signer,
                address(this),
                5e18,
                token.nonces(signer),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        token.permit(signer, address(this), 5e18, deadline, v, r, s);
        assertEq(token.allowance(signer, address(this)), 5e18);
    }

    function test_noOwnerNoMint() public {
        (bool ok,) = address(token).call(abi.encodeWithSignature("owner()"));
        assertFalse(ok);
        (ok,) = address(token).call(abi.encodeWithSignature("mint(address,uint256)", address(this), 1));
        assertFalse(ok);
    }

    function test_transfer_noTax() public {
        vm.prank(lp);
        assertTrue(token.transfer(address(1234), 1_000e18));
        assertEq(token.balanceOf(address(1234)), 1_000e18);
    }
}

contract OrreryVestingTest is Test {
    MockERC20 token;
    OrreryVesting vest;
    address funder = makeAddr("funder");
    address team = makeAddr("team");
    address advisor = makeAddr("advisor");
    uint64 start;

    function setUp() public {
        vm.warp(1_800_000_000);
        start = uint64(block.timestamp);
        token = new MockERC20("Orrery", "ORRY", 18);
        vest = new OrreryVesting(funder);
    }

    function _schedules() internal view returns (OrreryVesting.ScheduleInput[] memory s) {
        s = new OrreryVesting.ScheduleInput[](2);
        s[0] = OrreryVesting.ScheduleInput(team, 9_000_000e18, start, 90 days, 365 days);
        s[1] = OrreryVesting.ScheduleInput(advisor, 1_000_000e18, start, 0, 100 days);
    }

    function test_initialize_prefunded_and_vesting() public {
        token.mint(address(vest), 10_000_000e18);
        vm.prank(funder);
        vest.initialize(token, _schedules());
        assertTrue(vest.initialized());
        assertEq(vest.funder(), address(0));
        assertEq(vest.totalAllocated(), 10_000_000e18);
        assertEq(vest.beneficiaries().length, 2);

        assertEq(vest.vestedAmount(team, start + 90 days - 1), 0);
        assertEq(vest.vestedAmount(team, start + 90 days), 0);
        assertEq(vest.vestedAmount(team, start + 90 days + 365 days / 2), 4_500_000e18);
        assertEq(vest.vestedAmount(team, start + 455 days), 9_000_000e18);
        assertEq(vest.vestedAmount(advisor, start + 50 days), 500_000e18);

        vm.expectRevert(abi.encodeWithSelector(OrreryVesting.NothingToRelease.selector, team));
        vest.release(team);

        vm.warp(start + 90 days + 365 days / 4);
        assertEq(vest.releasable(team), 2_250_000e18);
        vest.release(team);
        assertEq(token.balanceOf(team), 2_250_000e18);
        vm.warp(start + 1000 days);
        vest.release(team);
        vest.release(advisor);
        assertEq(token.balanceOf(team), 9_000_000e18);
        assertEq(token.balanceOf(advisor), 1_000_000e18);
        assertEq(vest.totalReleased(), 10_000_000e18);
        assertEq(vest.getSchedule(team).released, 9_000_000e18);
    }

    function test_initialize_pullsShortfall() public {
        token.mint(address(vest), 4_000_000e18);
        token.mint(funder, 6_000_000e18);
        vm.startPrank(funder);
        token.approve(address(vest), 6_000_000e18);
        vest.initialize(token, _schedules());
        vm.stopPrank();
        assertEq(token.balanceOf(address(vest)), 10_000_000e18);
    }

    function test_initialize_guards() public {
        vm.expectRevert(OrreryVesting.NotFunder.selector);
        vest.initialize(token, _schedules());
        vm.startPrank(funder);
        vm.expectRevert(OrreryVesting.ZeroAddress.selector);
        vest.initialize(IERC20(address(0)), _schedules());
        vm.expectRevert(OrreryVesting.EmptySchedules.selector);
        vest.initialize(token, new OrreryVesting.ScheduleInput[](0));
        OrreryVesting.ScheduleInput[] memory bad = _schedules();
        bad[1].beneficiary = team;
        token.mint(address(vest), 10_000_000e18);
        vm.expectRevert(abi.encodeWithSelector(OrreryVesting.DuplicateBeneficiary.selector, team));
        vest.initialize(token, bad);
        bad = _schedules();
        bad[0].totalAmount = 0;
        vm.expectRevert(abi.encodeWithSelector(OrreryVesting.InvalidSchedule.selector, 0));
        vest.initialize(token, bad);
        bad = _schedules();
        bad[1].vestingDuration = 3651 days;
        vm.expectRevert(abi.encodeWithSelector(OrreryVesting.InvalidSchedule.selector, 1));
        vest.initialize(token, bad);
        vest.initialize(token, _schedules());
        vm.stopPrank();
        vm.prank(funder);
        vm.expectRevert(OrreryVesting.NotFunder.selector);
        vest.initialize(token, _schedules());
    }

    function test_constructor_zero() public {
        vm.expectRevert(OrreryVesting.ZeroAddress.selector);
        new OrreryVesting(address(0));
    }

    function test_release_guards() public {
        vm.expectRevert(OrreryVesting.NotInitialized.selector);
        vest.release(team);
        token.mint(address(vest), 10_000_000e18);
        vm.prank(funder);
        vest.initialize(token, _schedules());
        vm.expectRevert(abi.encodeWithSelector(OrreryVesting.NoSchedule.selector, address(this)));
        vest.release(address(this));
    }
}

contract OrreryRewardsDistributorTest is Test {
    MockERC20 token;
    OrreryRewardsDistributor dist;
    address owner = makeAddr("timelock");
    address publisher = makeAddr("publisher");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new MockERC20("Orrery", "ORRY", 18);
        dist = new OrreryRewardsDistributor(token, owner, publisher, 300_000e18);
        token.mint(address(dist), 15_000_000e18);
    }

    function _leaf(uint256 epochId, address account, uint256 amount) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(epochId, account, amount))));
    }

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _publishTwoLeaf(uint256 epochId, uint256 aliceAmt, uint256 bobAmt, uint256 allocation)
        internal
        returns (bytes32 la, bytes32 lb)
    {
        la = _leaf(epochId, alice, aliceAmt);
        lb = _leaf(epochId, bob, bobAmt);
        vm.prank(publisher);
        dist.publishRoot(_hashPair(la, lb), allocation);
    }

    function test_publish_and_claim() public {
        (bytes32 la, bytes32 lb) = _publishTwoLeaf(1, 100e18, 200e18, 300e18);
        bytes32[] memory proofA = new bytes32[](1);
        proofA[0] = lb;
        vm.prank(alice);
        dist.claim(1, 100e18, proofA);
        assertEq(token.balanceOf(alice), 100e18);
        assertTrue(dist.isClaimed(1, alice));
        assertFalse(dist.isClaimed(1, bob));

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OrreryRewardsDistributor.AlreadyClaimed.selector, 1, alice));
        dist.claim(1, 100e18, proofA);

        bytes32[] memory proofB = new bytes32[](1);
        proofB[0] = la;
        vm.prank(bob);
        vm.expectRevert(OrreryRewardsDistributor.InvalidProof.selector);
        dist.claim(1, 201e18, proofB);
        vm.prank(bob);
        dist.claim(1, 200e18, proofB);
        assertEq(dist.totalClaimed(), 300e18);
        assertEq(dist.getEpoch(1).claimed, 300e18);
    }

    function test_publish_rateLimit_andCap() public {
        vm.prank(publisher);
        vm.expectRevert(
            abi.encodeWithSelector(OrreryRewardsDistributor.AllocationTooLarge.selector, 300_001e18, 300_000e18)
        );
        dist.publishRoot(bytes32(uint256(1)), 300_001e18);
        vm.prank(publisher);
        vm.expectRevert(OrreryRewardsDistributor.ZeroRoot.selector);
        dist.publishRoot(bytes32(0), 1);
        _publishTwoLeaf(1, 1, 1, 2);
        assertEq(dist.nextEpochAllowedAt(), block.timestamp + 7 days);
        vm.prank(publisher);
        vm.expectRevert(
            abi.encodeWithSelector(OrreryRewardsDistributor.EpochTooSoon.selector, block.timestamp + 7 days)
        );
        dist.publishRoot(bytes32(uint256(1)), 1);
        vm.warp(block.timestamp + 7 days);
        vm.prank(publisher);
        assertEq(dist.publishRoot(bytes32(uint256(1)), 1), 2);
    }

    function test_publish_onlyPublisher_setPublisherOnlyOwner() public {
        vm.expectRevert(OrreryRewardsDistributor.NotPublisher.selector);
        dist.publishRoot(bytes32(uint256(1)), 1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        dist.setPublisher(address(this));
        vm.prank(owner);
        dist.setPublisher(address(this));
        dist.publishRoot(bytes32(uint256(1)), 1);
    }

    function test_publish_requiresFunding() public {
        OrreryRewardsDistributor d2 = new OrreryRewardsDistributor(token, owner, publisher, 300_000e18);
        token.mint(address(d2), 100e18);
        vm.prank(publisher);
        vm.expectRevert(
            abi.encodeWithSelector(OrreryRewardsDistributor.InsufficientRewardsBalance.selector, 101e18, 100e18)
        );
        d2.publishRoot(bytes32(uint256(1)), 101e18);
    }

    function test_claim_cannotExceedEpochAllocation() public {
        // malicious tree: leaves sum (2 * 200) > declared allocation (300)
        (bytes32 la, bytes32 lb) = _publishTwoLeaf(1, 200e18, 200e18, 300e18);
        bytes32[] memory p = new bytes32[](1);
        p[0] = lb;
        vm.prank(alice);
        dist.claim(1, 200e18, p);
        p[0] = la;
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(OrreryRewardsDistributor.EpochAllocationExceeded.selector, 1));
        dist.claim(1, 200e18, p);
    }

    function test_claim_unknownEpoch_and_wrongEpochLeaf() public {
        vm.expectRevert(abi.encodeWithSelector(OrreryRewardsDistributor.UnknownEpoch.selector, 1));
        dist.claim(1, 1, new bytes32[](0));
        (, bytes32 lb) = _publishTwoLeaf(1, 100e18, 200e18, 300e18);
        vm.warp(block.timestamp + 7 days);
        vm.prank(publisher);
        dist.publishRoot(bytes32(uint256(5)), 1);
        bytes32[] memory p = new bytes32[](1);
        p[0] = lb;
        vm.prank(alice);
        vm.expectRevert(OrreryRewardsDistributor.InvalidProof.selector);
        dist.claim(2, 100e18, p); // epoch-1 leaf replayed on epoch 2
    }

    function test_constructor_guards() public {
        vm.expectRevert(OrreryRewardsDistributor.ZeroAddress.selector);
        new OrreryRewardsDistributor(IERC20(address(0)), owner, publisher, 1);
        vm.expectRevert(OrreryRewardsDistributor.InvalidMaxEpochAllocation.selector);
        new OrreryRewardsDistributor(token, owner, publisher, 0);
    }

    function test_bitmap_manyEpochs() public {
        for (uint256 e = 1; e <= 260; ++e) {
            bytes32 leaf = _leaf(e, alice, 1e18);
            vm.prank(publisher);
            dist.publishRoot(leaf, 1e18);
            vm.prank(alice);
            dist.claim(e, 1e18, new bytes32[](0));
            assertTrue(dist.isClaimed(e, alice));
            assertFalse(dist.isClaimed(e + 1, alice));
            vm.warp(block.timestamp + 7 days);
        }
        assertEq(token.balanceOf(alice), 260e18);
    }
}

contract OrreryLpLockerTest is Test {
    MockPositionManager posm;
    MockERC20 usdg;
    MockERC20 orry;
    OrreryLpLocker locker;
    address beneficiary = makeAddr("safe");
    address feeRecipient = makeAddr("feeRecipient");
    uint256 unlockAt;

    function setUp() public {
        vm.warp(1_800_000_000);
        posm = new MockPositionManager();
        usdg = new MockERC20("USDG", "USDG", 6);
        orry = new MockERC20("ORRY", "ORRY", 18);
        unlockAt = block.timestamp + 365 days;
        locker = new OrreryLpLocker(IPositionManagerMinimal(address(posm)), beneficiary, feeRecipient, unlockAt);
    }

    function _lockNew() internal returns (uint256 id) {
        id = posm.mint(address(this), address(usdg), address(orry), 1e18);
        posm.safeTransferFrom(address(this), address(locker), id);
    }

    function test_constructor_guards() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                OrreryLpLocker.UnlockTooEarly.selector, block.timestamp + 364 days, block.timestamp + 365 days
            )
        );
        new OrreryLpLocker(
            IPositionManagerMinimal(address(posm)), beneficiary, feeRecipient, block.timestamp + 364 days
        );
        vm.expectRevert(OrreryLpLocker.ZeroAddress.selector);
        new OrreryLpLocker(IPositionManagerMinimal(address(0)), beneficiary, feeRecipient, unlockAt);
    }

    function test_lock_viaSafeTransfer() public {
        uint256 id = _lockNew();
        assertTrue(locker.isLocked(id));
        assertEq(posm.ownerOf(id), address(locker));
        assertEq(locker.lockedTokenIds().length, 1);
    }

    function test_onERC721Received_onlyPositionManager() public {
        vm.expectRevert(OrreryLpLocker.OnlyPositionManager.selector);
        locker.onERC721Received(address(this), address(this), 1, "");
    }

    function test_claimLPFees_zeroLiquidityDecrease() public {
        uint256 id = _lockNew();
        usdg.mint(address(posm), 123e6);
        orry.mint(address(posm), 456e18);
        posm.accrue(id, 123e6, 456e18);
        vm.expectRevert(OrreryLpLocker.NotFeeRecipient.selector);
        locker.claimLPFees(id);
        vm.prank(feeRecipient);
        (uint256 a0, uint256 a1) = locker.claimLPFees(id);
        (uint256 e0, uint256 e1) =
            address(usdg) < address(orry) ? (uint256(123e6), uint256(456e18)) : (uint256(456e18), uint256(123e6));
        assertEq(a0, e0);
        assertEq(a1, e1);
        assertEq(usdg.balanceOf(feeRecipient), 123e6);
        assertEq(orry.balanceOf(feeRecipient), 456e18);
        assertEq(posm.lastDecreaseLiquidity(), 0);
        assertEq(posm.ownerOf(id), address(locker));
        vm.prank(feeRecipient);
        vm.expectRevert(abi.encodeWithSelector(OrreryLpLocker.NotLocked.selector, 999));
        locker.claimLPFees(999);
    }

    function test_withdraw_onlyAfterUnlock_onlyBeneficiary() public {
        uint256 id = _lockNew();
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(OrreryLpLocker.StillLocked.selector, unlockAt));
        locker.withdraw(id, beneficiary);
        vm.warp(unlockAt);
        vm.expectRevert(OrreryLpLocker.NotBeneficiary.selector);
        locker.withdraw(id, address(this));
        vm.startPrank(beneficiary);
        vm.expectRevert(OrreryLpLocker.ZeroAddress.selector);
        locker.withdraw(id, address(0));
        locker.withdraw(id, beneficiary);
        vm.expectRevert(abi.encodeWithSelector(OrreryLpLocker.NotLocked.selector, id));
        locker.withdraw(id, beneficiary);
        vm.stopPrank();
        assertEq(posm.ownerOf(id), beneficiary);
        assertEq(locker.lockedTokenIds().length, 0);
    }

    function test_extendLock_and_feeRecipientRotation() public {
        vm.prank(beneficiary);
        vm.expectRevert(abi.encodeWithSelector(OrreryLpLocker.LockNotExtended.selector, unlockAt, unlockAt));
        locker.extendLock(unlockAt);
        vm.expectRevert(OrreryLpLocker.NotBeneficiary.selector);
        locker.extendLock(unlockAt + 1);
        vm.prank(beneficiary);
        locker.extendLock(unlockAt + 30 days);
        assertEq(locker.unlockTimestamp(), unlockAt + 30 days);

        vm.expectRevert(OrreryLpLocker.NotFeeRecipient.selector);
        locker.setFeeRecipient(address(this));
        vm.startPrank(feeRecipient);
        vm.expectRevert(OrreryLpLocker.ZeroAddress.selector);
        locker.setFeeRecipient(address(0));
        locker.setFeeRecipient(address(this));
        vm.stopPrank();
        assertEq(locker.feeRecipient(), address(this));
    }
}
