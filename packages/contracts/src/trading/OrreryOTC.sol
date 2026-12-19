// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {GuardedPause} from "../common/GuardedPause.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {IFeeBurnRouter} from "../interfaces/IFeeBurnRouter.sol";

/// @title OrreryOTC
/// @notice Non-custodial fixed-price block desk: makers escrow `sellToken`, takers pay `buyToken` at the fixed ratio
///         with partial fills, optional private counterparty (allowedTaker) and optional cliff + linear vesting of the
///         purchased tokens. The pause guardian can only block NEW listings (`createDeal`); fills of existing deals,
///         cancellations and vested claims are never paused.
contract OrreryOTC is GuardedPause, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct OtcDeal {
        uint256 dealId;
        address maker;
        address allowedTaker; // address(0) = public order board; non-zero = private invite link
        address sellToken;
        uint256 totalSellAmount;
        uint256 remainingSellAmount;
        uint256 minFillAmount;
        address buyToken;
        uint256 totalBuyAmount;
        uint64 expiry;
        uint64 cliffDuration; // 0 = no cliff
        uint64 vestingDuration; // 0 = instant delivery; > 0 = linear release after cliff
        bool cancelled;
    }

    struct OtcVestingPosition {
        uint256 vestingId;
        uint256 dealId;
        address taker;
        address sellToken;
        uint256 totalAmount;
        uint256 claimedAmount;
        uint64 startTime;
        uint64 cliffEnd;
        uint64 endTime;
    }

    uint256 public constant BPS = 10_000;
    uint16 public constant MAX_OTC_FEE_BPS = 50;
    uint16 public constant DEFAULT_OTC_FEE_BPS = 25;
    uint64 public constant MAX_DURATION = 10 * 365 days;

    IAssetRegistry public immutable registry;
    IFeeBurnRouter public immutable feeBurnRouter;

    uint16 public otcFeeBps;

    uint256 private _dealCount;
    uint256 private _vestingCount;
    mapping(uint256 dealId => OtcDeal) private _deals;
    mapping(uint256 vestingId => OtcVestingPosition) private _vestings;
    mapping(address maker => uint256[]) private _dealIdsOf;
    mapping(address taker => uint256[]) private _vestingIdsOf;

    /// @notice Sum of sell-token amounts delivered instantly to takers of a deal.
    mapping(uint256 dealId => uint256) public instantFilledOf;
    /// @notice Sum of sell-token amounts locked in vesting positions of a deal.
    mapping(uint256 dealId => uint256) public vestingAllocatedOf;

    error ZeroAddress();
    error IdenticalTokens();
    error InvalidAmount();
    error InvalidMinFill();
    error InvalidExpiry();
    error DurationTooLong();
    error InvalidAllowedTaker();
    error FeeOnTransferNotSupported(uint256 expected, uint256 received);
    error DealNotFound(uint256 dealId);
    error VestingNotFound(uint256 vestingId);
    error DealIsCancelled(uint256 dealId);
    error DealExpired(uint256 dealId, uint64 expiry);
    error NotAllowedTaker(uint256 dealId, address caller);
    error InvalidFillAmount(uint256 fillSellAmount, uint256 remainingSellAmount, uint256 minFillAmount);
    error NotMaker(uint256 dealId, address caller);
    error NothingToClaim(uint256 vestingId);
    error FeeTooHigh(uint256 feeBps, uint256 maxFeeBps);

    event OtcDealCreated(
        uint256 indexed dealId,
        address indexed maker,
        address indexed allowedTaker,
        address sellToken,
        uint256 totalSellAmount,
        uint256 minFillAmount,
        address buyToken,
        uint256 totalBuyAmount,
        uint64 expiry,
        uint64 cliffDuration,
        uint64 vestingDuration
    );
    event OtcDealFilled(
        uint256 indexed dealId,
        address indexed taker,
        address indexed referrer,
        uint256 fillSellAmount,
        uint256 buyAmountPaid,
        uint256 protocolFee,
        uint256 remainingSellAmount,
        uint256 vestingId
    );
    event OtcVestingCreated(
        uint256 indexed vestingId,
        uint256 indexed dealId,
        address indexed taker,
        address sellToken,
        uint256 totalAmount,
        uint64 startTime,
        uint64 cliffEnd,
        uint64 endTime
    );
    event OtcVestingClaimed(
        uint256 indexed vestingId, address indexed taker, address sellToken, uint256 amount, uint256 totalClaimed
    );
    event OtcDealCancelled(uint256 indexed dealId, address indexed maker, uint256 refundedSellAmount);
    event OtcFeeBpsUpdated(uint16 previousFeeBps, uint16 newFeeBps);

    constructor(IAssetRegistry registry_, IFeeBurnRouter feeBurnRouter_, address owner_, address guardian_)
        Ownable(owner_)
        GuardedPause(guardian_)
    {
        if (address(registry_) == address(0) || address(feeBurnRouter_) == address(0)) revert ZeroAddress();
        registry = registry_;
        feeBurnRouter = feeBurnRouter_;
        otcFeeBps = DEFAULT_OTC_FEE_BPS;
        emit OtcFeeBpsUpdated(0, DEFAULT_OTC_FEE_BPS);
    }

    // ------------------------------------------------------------------
    // Governance
    // ------------------------------------------------------------------

    function setOtcFeeBps(uint16 newFeeBps) external onlyOwner {
        if (newFeeBps > MAX_OTC_FEE_BPS) revert FeeTooHigh(newFeeBps, MAX_OTC_FEE_BPS);
        emit OtcFeeBpsUpdated(otcFeeBps, newFeeBps);
        otcFeeBps = newFeeBps;
    }

    // ------------------------------------------------------------------
    // Maker
    // ------------------------------------------------------------------

    /// @notice Lists a deal and escrows `totalSellAmount` of `sellToken` (maker must approve this contract).
    function createDeal(
        address allowedTaker,
        address sellToken,
        uint256 totalSellAmount,
        uint256 minFillAmount,
        address buyToken,
        uint256 totalBuyAmount,
        uint64 expiry,
        uint64 cliffDuration,
        uint64 vestingDuration
    ) external nonReentrant whenNewActivityAllowed returns (uint256 dealId) {
        if (sellToken == address(0) || buyToken == address(0)) revert ZeroAddress();
        if (registry.isHardDenied(sellToken)) revert IAssetRegistry.TokenHardDenied(sellToken);
        if (registry.isHardDenied(buyToken)) revert IAssetRegistry.TokenHardDenied(buyToken);
        if (sellToken == buyToken) revert IdenticalTokens();
        if (totalSellAmount == 0 || totalBuyAmount == 0) revert InvalidAmount();
        if (minFillAmount == 0 || minFillAmount > totalSellAmount) revert InvalidMinFill();
        if (expiry <= block.timestamp) revert InvalidExpiry();
        if (cliffDuration > MAX_DURATION || vestingDuration > MAX_DURATION) revert DurationTooLong();
        if (allowedTaker == msg.sender) revert InvalidAllowedTaker();

        uint256 balanceBefore = IERC20(sellToken).balanceOf(address(this));
        IERC20(sellToken).safeTransferFrom(msg.sender, address(this), totalSellAmount);
        uint256 received = IERC20(sellToken).balanceOf(address(this)) - balanceBefore;
        if (received != totalSellAmount) revert FeeOnTransferNotSupported(totalSellAmount, received);

        dealId = ++_dealCount;
        _deals[dealId] = OtcDeal({
            dealId: dealId,
            maker: msg.sender,
            allowedTaker: allowedTaker,
            sellToken: sellToken,
            totalSellAmount: totalSellAmount,
            remainingSellAmount: totalSellAmount,
            minFillAmount: minFillAmount,
            buyToken: buyToken,
            totalBuyAmount: totalBuyAmount,
            expiry: expiry,
            cliffDuration: cliffDuration,
            vestingDuration: vestingDuration,
            cancelled: false
        });
        _dealIdsOf[msg.sender].push(dealId);

        emit OtcDealCreated(
            dealId,
            msg.sender,
            allowedTaker,
            sellToken,
            totalSellAmount,
            minFillAmount,
            buyToken,
            totalBuyAmount,
            expiry,
            cliffDuration,
            vestingDuration
        );
    }

    /// @notice Cancels a deal and refunds the unfilled escrow. Never paused; existing fills/vestings are unaffected.
    function cancelDeal(uint256 dealId) external nonReentrant {
        OtcDeal storage deal = _existingDeal(dealId);
        if (msg.sender != deal.maker) revert NotMaker(dealId, msg.sender);
        if (deal.cancelled) revert DealIsCancelled(dealId);
        uint256 refund = deal.remainingSellAmount;
        // remainingSellAmount is kept as the refunded amount so remaining + fills == totalSellAmount always holds;
        // the `cancelled` flag blocks any further fill.
        deal.cancelled = true;
        if (refund > 0) IERC20(deal.sellToken).safeTransfer(deal.maker, refund);
        emit OtcDealCancelled(dealId, deal.maker, refund);
    }

    // ------------------------------------------------------------------
    // Taker
    // ------------------------------------------------------------------

    /// @notice Buys `fillSellAmount` of the deal's sell token. Taker must approve `buyToken` to this contract for
    ///         `quoteFill(dealId, fillSellAmount).buyAmountDue`.
    /// @return vestingId The vesting position created (0 for instant delivery).
    function fillDeal(uint256 dealId, uint256 fillSellAmount, address referrer)
        external
        nonReentrant
        returns (uint256 vestingId)
    {
        OtcDeal storage deal = _existingDeal(dealId);
        if (deal.cancelled) revert DealIsCancelled(dealId);
        if (block.timestamp > deal.expiry) revert DealExpired(dealId, deal.expiry);
        if (deal.allowedTaker != address(0) && msg.sender != deal.allowedTaker) {
            revert NotAllowedTaker(dealId, msg.sender);
        }
        uint256 remaining = deal.remainingSellAmount;
        if (
            fillSellAmount == 0 || fillSellAmount > remaining
                || (fillSellAmount < deal.minFillAmount && fillSellAmount != remaining)
        ) revert InvalidFillAmount(fillSellAmount, remaining, deal.minFillAmount);

        (uint256 buyAmountDue, uint256 protocolFee) = _quote(deal, fillSellAmount);

        deal.remainingSellAmount = remaining - fillSellAmount;

        IERC20 buyToken = IERC20(deal.buyToken);
        if (protocolFee > 0) {
            buyToken.safeTransferFrom(msg.sender, address(feeBurnRouter), protocolFee);
            feeBurnRouter.notifyProtocolFee(deal.buyToken, protocolFee, IFeeBurnRouter.FeeSource.OTC);
        }
        if (buyAmountDue > protocolFee) buyToken.safeTransferFrom(msg.sender, deal.maker, buyAmountDue - protocolFee);

        if (deal.cliffDuration == 0 && deal.vestingDuration == 0) {
            instantFilledOf[dealId] += fillSellAmount;
            IERC20(deal.sellToken).safeTransfer(msg.sender, fillSellAmount);
        } else {
            vestingId = _createVesting(deal, fillSellAmount);
        }

        emit OtcDealFilled(
            dealId, msg.sender, referrer, fillSellAmount, buyAmountDue, protocolFee, deal.remainingSellAmount, vestingId
        );
    }

    /// @notice Releases the vested-but-unclaimed amount to the position's taker. Callable by anyone; never paused.
    function claimVested(uint256 vestingId) external nonReentrant returns (uint256 amount) {
        OtcVestingPosition storage pos = _existingVesting(vestingId);
        amount = _vested(pos, block.timestamp) - pos.claimedAmount;
        if (amount == 0) revert NothingToClaim(vestingId);
        pos.claimedAmount += amount;
        IERC20(pos.sellToken).safeTransfer(pos.taker, amount);
        emit OtcVestingClaimed(vestingId, pos.taker, pos.sellToken, amount, pos.claimedAmount);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function getDeal(uint256 dealId) external view returns (OtcDeal memory) {
        if (dealId == 0 || dealId > _dealCount) revert DealNotFound(dealId);
        return _deals[dealId];
    }

    function getVesting(uint256 vestingId) external view returns (OtcVestingPosition memory) {
        if (vestingId == 0 || vestingId > _vestingCount) revert VestingNotFound(vestingId);
        return _vestings[vestingId];
    }

    /// @notice Amount currently claimable from a vesting position.
    function claimable(uint256 vestingId) external view returns (uint256) {
        if (vestingId == 0 || vestingId > _vestingCount) revert VestingNotFound(vestingId);
        OtcVestingPosition storage pos = _vestings[vestingId];
        return _vested(pos, block.timestamp) - pos.claimedAmount;
    }

    /// @notice Total vested (claimed + claimable) amount of a position at `timestamp`.
    function vestedAmount(uint256 vestingId, uint64 timestamp) external view returns (uint256) {
        if (vestingId == 0 || vestingId > _vestingCount) revert VestingNotFound(vestingId);
        return _vested(_vestings[vestingId], timestamp);
    }

    /// @notice Buy-token amount (incl. protocol fee) a taker pays for `fillSellAmount`, at the current fee.
    function quoteFill(uint256 dealId, uint256 fillSellAmount)
        external
        view
        returns (uint256 buyAmountDue, uint256 protocolFee)
    {
        if (dealId == 0 || dealId > _dealCount) revert DealNotFound(dealId);
        return _quote(_deals[dealId], fillSellAmount);
    }

    /// @notice Number of deals ever created; deal ids are 1..dealCount.
    function dealCount() external view returns (uint256) {
        return _dealCount;
    }

    /// @notice Number of vesting positions ever created; vesting ids are 1..vestingCount.
    function vestingCount() external view returns (uint256) {
        return _vestingCount;
    }

    function dealIdsOf(address maker) external view returns (uint256[] memory) {
        return _dealIdsOf[maker];
    }

    function vestingIdsOf(address taker) external view returns (uint256[] memory) {
        return _vestingIdsOf[taker];
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _quote(OtcDeal storage deal, uint256 fillSellAmount)
        internal
        view
        returns (uint256 buyAmountDue, uint256 protocolFee)
    {
        buyAmountDue = Math.mulDiv(fillSellAmount, deal.totalBuyAmount, deal.totalSellAmount, Math.Rounding.Ceil);
        protocolFee = Math.mulDiv(buyAmountDue, otcFeeBps, BPS, Math.Rounding.Ceil);
    }

    function _createVesting(OtcDeal storage deal, uint256 amount) internal returns (uint256 vestingId) {
        vestingId = ++_vestingCount;
        uint64 startTime = uint64(block.timestamp);
        uint64 cliffEnd = startTime + deal.cliffDuration;
        uint64 endTime = cliffEnd + deal.vestingDuration;
        _vestings[vestingId] = OtcVestingPosition({
            vestingId: vestingId,
            dealId: deal.dealId,
            taker: msg.sender,
            sellToken: deal.sellToken,
            totalAmount: amount,
            claimedAmount: 0,
            startTime: startTime,
            cliffEnd: cliffEnd,
            endTime: endTime
        });
        _vestingIdsOf[msg.sender].push(vestingId);
        vestingAllocatedOf[deal.dealId] += amount;
        emit OtcVestingCreated(vestingId, deal.dealId, msg.sender, deal.sellToken, amount, startTime, cliffEnd, endTime);
    }

    function _vested(OtcVestingPosition storage pos, uint256 timestamp) internal view returns (uint256) {
        if (timestamp < pos.cliffEnd) return 0;
        if (timestamp >= pos.endTime) return pos.totalAmount;
        return Math.mulDiv(pos.totalAmount, timestamp - pos.cliffEnd, pos.endTime - pos.cliffEnd, Math.Rounding.Floor);
    }

    function _existingDeal(uint256 dealId) internal view returns (OtcDeal storage) {
        if (dealId == 0 || dealId > _dealCount) revert DealNotFound(dealId);
        return _deals[dealId];
    }

    function _existingVesting(uint256 vestingId) internal view returns (OtcVestingPosition storage) {
        if (vestingId == 0 || vestingId > _vestingCount) revert VestingNotFound(vestingId);
        return _vestings[vestingId];
    }
}
