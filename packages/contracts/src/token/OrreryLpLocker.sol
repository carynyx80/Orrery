// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {Actions} from "v4-periphery/libraries/Actions.sol";
import {IPositionManagerMinimal} from "../interfaces/IPositionManagerMinimal.sol";

/// @title OrreryLpLocker
/// @notice Custodies Uniswap v4 PositionManager LP NFTs until `unlockTimestamp` (at least 365 days after deployment).
///         The fee recipient can collect accrued trading fees at any time without touching principal liquidity
///         (DECREASE_LIQUIDITY of 0 + TAKE_PAIR). Only the beneficiary can withdraw NFTs, and only after unlock.
contract OrreryLpLocker is IERC721Receiver, ReentrancyGuard {
    uint256 public constant MIN_LOCK_DURATION = 365 days;

    IPositionManagerMinimal public immutable positionManager;
    address public immutable beneficiary;

    address public feeRecipient;
    uint256 public unlockTimestamp;

    mapping(uint256 tokenId => bool) public isLocked;
    uint256[] private _lockedTokenIds;

    error ZeroAddress();
    error UnlockTooEarly(uint256 unlockTimestamp, uint256 minimum);
    error OnlyPositionManager();
    error NotLocked(uint256 tokenId);
    error NotBeneficiary();
    error NotFeeRecipient();
    error StillLocked(uint256 unlockTimestamp);
    error LockNotExtended(uint256 current, uint256 requested);

    event PositionLocked(uint256 indexed tokenId, address indexed from, uint256 unlockTimestamp);
    event LPFeesClaimed(
        uint256 indexed tokenId,
        address indexed recipient,
        address currency0,
        address currency1,
        uint256 amount0,
        uint256 amount1
    );
    event PositionWithdrawn(uint256 indexed tokenId, address indexed to);
    event LockExtended(uint256 previousUnlockTimestamp, uint256 newUnlockTimestamp);
    event FeeRecipientUpdated(address indexed previousRecipient, address indexed newRecipient);

    constructor(
        IPositionManagerMinimal positionManager_,
        address beneficiary_,
        address feeRecipient_,
        uint256 unlockTimestamp_
    ) {
        if (address(positionManager_) == address(0) || beneficiary_ == address(0) || feeRecipient_ == address(0)) {
            revert ZeroAddress();
        }
        uint256 minimum = block.timestamp + MIN_LOCK_DURATION;
        if (unlockTimestamp_ < minimum) revert UnlockTooEarly(unlockTimestamp_, minimum);
        positionManager = positionManager_;
        beneficiary = beneficiary_;
        feeRecipient = feeRecipient_;
        unlockTimestamp = unlockTimestamp_;
    }

    /// @notice Accepts LP NFTs sent with `safeTransferFrom` from the PositionManager only.
    function onERC721Received(address, address from, uint256 tokenId, bytes calldata) external returns (bytes4) {
        if (msg.sender != address(positionManager)) revert OnlyPositionManager();
        _recordLock(tokenId, from);
        return IERC721Receiver.onERC721Received.selector;
    }

    /// @notice Collects all accrued trading fees of a locked position to the fee recipient. Principal stays locked.
    function claimLPFees(uint256 tokenId) external nonReentrant returns (uint256 amount0, uint256 amount1) {
        if (msg.sender != feeRecipient) revert NotFeeRecipient();
        if (!isLocked[tokenId]) revert NotLocked(tokenId);
        (PoolKey memory key,) = positionManager.getPoolAndPositionInfo(tokenId);
        address recipient = feeRecipient;
        uint256 before0 = _balanceOf(key.currency0, recipient);
        uint256 before1 = _balanceOf(key.currency1, recipient);

        bytes memory actions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, uint256(0), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1, recipient);
        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp);

        amount0 = _balanceOf(key.currency0, recipient) - before0;
        amount1 = _balanceOf(key.currency1, recipient) - before1;
        emit LPFeesClaimed(
            tokenId, recipient, Currency.unwrap(key.currency0), Currency.unwrap(key.currency1), amount0, amount1
        );
    }

    /// @notice Withdraws a position NFT to `to` once the lock has expired.
    function withdraw(uint256 tokenId, address to) external nonReentrant {
        if (msg.sender != beneficiary) revert NotBeneficiary();
        if (block.timestamp < unlockTimestamp) revert StillLocked(unlockTimestamp);
        if (to == address(0)) revert ZeroAddress();
        if (!isLocked[tokenId]) revert NotLocked(tokenId);
        isLocked[tokenId] = false;
        uint256 len = _lockedTokenIds.length;
        for (uint256 i = 0; i < len; ++i) {
            if (_lockedTokenIds[i] == tokenId) {
                _lockedTokenIds[i] = _lockedTokenIds[len - 1];
                _lockedTokenIds.pop();
                break;
            }
        }
        positionManager.safeTransferFrom(address(this), to, tokenId);
        emit PositionWithdrawn(tokenId, to);
    }

    /// @notice Beneficiary may only push the unlock time further out.
    function extendLock(uint256 newUnlockTimestamp) external {
        if (msg.sender != beneficiary) revert NotBeneficiary();
        if (newUnlockTimestamp <= unlockTimestamp) revert LockNotExtended(unlockTimestamp, newUnlockTimestamp);
        emit LockExtended(unlockTimestamp, newUnlockTimestamp);
        unlockTimestamp = newUnlockTimestamp;
    }

    /// @notice The current fee recipient may hand the role to another address.
    function setFeeRecipient(address newRecipient) external {
        if (msg.sender != feeRecipient) revert NotFeeRecipient();
        if (newRecipient == address(0)) revert ZeroAddress();
        emit FeeRecipientUpdated(feeRecipient, newRecipient);
        feeRecipient = newRecipient;
    }

    function lockedTokenIds() external view returns (uint256[] memory) {
        return _lockedTokenIds;
    }

    function _recordLock(uint256 tokenId, address from) internal {
        isLocked[tokenId] = true;
        _lockedTokenIds.push(tokenId);
        emit PositionLocked(tokenId, from, unlockTimestamp);
    }

    function _balanceOf(Currency currency, address account) internal view returns (uint256) {
        address token = Currency.unwrap(currency);
        return token == address(0) ? account.balance : IERC20(token).balanceOf(account);
    }
}
