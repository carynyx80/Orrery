// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @title OrreryRewardsDistributor
/// @notice Weekly Merkle-root distributor for points and referral rewards in $ORRY.
///         Leaf = keccak256(bytes.concat(keccak256(abi.encode(epochId, account, amount)))).
///         A publisher (set by the owner/timelock) publishes at most one epoch per 7 days, each capped by the immutable
///         `maxEpochAllocation`; claims per epoch can never exceed that epoch's declared allocation, so a compromised
///         publisher cannot drain the pool faster than `maxEpochAllocation` per week.
contract OrreryRewardsDistributor is Ownable {
    using SafeERC20 for IERC20;

    struct Epoch {
        bytes32 merkleRoot;
        uint256 allocation;
        uint256 claimed;
        uint64 publishedAt;
    }

    uint256 public constant EPOCH_INTERVAL = 7 days;

    IERC20 public immutable token;
    uint256 public immutable maxEpochAllocation;

    address public publisher;
    uint256 public epochCount;
    uint256 public lastPublishedAt;
    uint256 public totalAllocated;
    uint256 public totalClaimed;

    mapping(uint256 epochId => Epoch) private _epochs;
    /// @dev account => word index (epochId >> 8) => bitmap of claimed epochs.
    mapping(address account => mapping(uint256 wordIndex => uint256)) private _claimedBitmap;

    error ZeroAddress();
    error NotPublisher();
    error ZeroRoot();
    error InvalidMaxEpochAllocation();
    error AllocationTooLarge(uint256 allocation, uint256 maxEpochAllocation);
    error EpochTooSoon(uint256 nextAllowedTimestamp);
    error InsufficientRewardsBalance(uint256 required, uint256 available);
    error UnknownEpoch(uint256 epochId);
    error AlreadyClaimed(uint256 epochId, address account);
    error InvalidProof();
    error EpochAllocationExceeded(uint256 epochId);

    event PublisherSet(address indexed publisher);
    event EpochPublished(uint256 indexed epochId, bytes32 merkleRoot, uint256 allocation, uint256 publishedAt);
    event Claimed(uint256 indexed epochId, address indexed account, uint256 amount);

    constructor(IERC20 token_, address owner_, address publisher_, uint256 maxEpochAllocation_) Ownable(owner_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        if (maxEpochAllocation_ == 0) revert InvalidMaxEpochAllocation();
        token = token_;
        maxEpochAllocation = maxEpochAllocation_;
        publisher = publisher_;
        emit PublisherSet(publisher_);
    }

    function setPublisher(address publisher_) external onlyOwner {
        publisher = publisher_;
        emit PublisherSet(publisher_);
    }

    /// @notice Publishes the next epoch. `allocation` must equal the sum of the tree's leaf amounts.
    function publishRoot(bytes32 merkleRoot, uint256 allocation) external returns (uint256 epochId) {
        if (msg.sender != publisher) revert NotPublisher();
        if (merkleRoot == bytes32(0)) revert ZeroRoot();
        if (allocation == 0 || allocation > maxEpochAllocation) {
            revert AllocationTooLarge(allocation, maxEpochAllocation);
        }
        if (epochCount != 0 && block.timestamp < lastPublishedAt + EPOCH_INTERVAL) {
            revert EpochTooSoon(lastPublishedAt + EPOCH_INTERVAL);
        }
        uint256 outstanding = totalAllocated - totalClaimed;
        uint256 balance = token.balanceOf(address(this));
        uint256 available = balance > outstanding ? balance - outstanding : 0;
        if (allocation > available) revert InsufficientRewardsBalance(allocation, available);

        epochId = ++epochCount;
        _epochs[epochId] =
            Epoch({merkleRoot: merkleRoot, allocation: allocation, claimed: 0, publishedAt: uint64(block.timestamp)});
        lastPublishedAt = block.timestamp;
        totalAllocated += allocation;
        emit EpochPublished(epochId, merkleRoot, allocation, block.timestamp);
    }

    /// @notice Claims `amount` for msg.sender from `epochId`.
    function claim(uint256 epochId, uint256 amount, bytes32[] calldata proof) external {
        if (epochId == 0 || epochId > epochCount) revert UnknownEpoch(epochId);
        if (isClaimed(epochId, msg.sender)) revert AlreadyClaimed(epochId, msg.sender);
        Epoch storage e = _epochs[epochId];
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(epochId, msg.sender, amount))));
        if (!MerkleProof.verifyCalldata(proof, e.merkleRoot, leaf)) revert InvalidProof();
        if (e.claimed + amount > e.allocation) revert EpochAllocationExceeded(epochId);

        uint256 bitIndex = epochId & 0xff;
        // forge-lint: disable-next-line(incorrect-shift)
        _claimedBitmap[msg.sender][epochId >> 8] |= (uint256(1) << bitIndex);
        e.claimed += amount;
        totalClaimed += amount;
        token.safeTransfer(msg.sender, amount);
        emit Claimed(epochId, msg.sender, amount);
    }

    function isClaimed(uint256 epochId, address account) public view returns (bool) {
        return (_claimedBitmap[account][epochId >> 8] >> (epochId & 0xff)) & 1 == 1;
    }

    function getEpoch(uint256 epochId) external view returns (Epoch memory) {
        return _epochs[epochId];
    }

    /// @notice Earliest timestamp at which the next epoch may be published.
    function nextEpochAllowedAt() external view returns (uint256) {
        return epochCount == 0 ? 0 : lastPublishedAt + EPOCH_INTERVAL;
    }
}
