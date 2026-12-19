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

/// @title OrreryFixedCredit
/// @notice Deterministic, oracle-independent fixed-rate, fixed-term P2P USDG loans.
///         Lenders post offers (escrowing USDG principal) and borrowers post requests (escrowing collateral); either
///         side can be accepted by a counterparty. Interest is fixed at origination for the full term:
///         interest = ceil(principal * aprBps * durationSeconds / (10_000 * 365 days)).
///         On repayment 90% of interest goes to the lender and 10% is pushed to the FeeBurnRouter (FIXED_CREDIT).
///         After maturity + 24h, an unpaid loan's collateral can be claimed by the lender. No oracle is used anywhere.
/// @dev Non-upgradeable. The pause guardian can only block creating and accepting new offers/requests; repayments,
///      default claims, cancellations and withdrawals of credited payments are never paused.
contract OrreryFixedCredit is GuardedPause, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------------------------------------------------
    // Constants
    // ------------------------------------------------------------------------------------------------------------

    uint256 public constant BPS = 10_000;
    uint256 public constant YEAR = 365 days;
    uint16 public constant MIN_APR_BPS = 100;
    uint16 public constant MAX_APR_BPS = 5000;
    uint32 public constant MIN_DURATION = 7 days;
    uint32 public constant MAX_DURATION = 365 days;
    uint256 public constant GRACE_PERIOD = 24 hours;
    /// @notice Share of interest routed to the FeeBurnRouter (10%).
    uint256 public constant PROTOCOL_FEE_BPS = 1000;

    // ------------------------------------------------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Lender offer terms (principal escrowed by the lender).
    struct FixedOffer {
        uint256 principalUsdg;
        uint16 aprBps;
        uint32 durationSeconds;
        address collateralToken;
        uint256 collateralAmountRaw;
        uint64 expiry;
    }

    /// @notice Borrower request terms (collateral escrowed by the borrower).
    struct FixedRequest {
        uint256 principalUsdg;
        uint16 aprBps;
        uint32 durationSeconds;
        address collateralToken;
        uint256 collateralAmountRaw;
        uint64 expiry;
    }

    enum OrderStatus {
        None,
        Open,
        Accepted,
        Cancelled
    }

    enum LoanStatus {
        None,
        Active,
        Repaid,
        Defaulted
    }

    struct Offer {
        address lender;
        OrderStatus status;
        FixedOffer terms;
        uint256 loanId;
    }

    struct Request {
        address borrower;
        OrderStatus status;
        FixedRequest terms;
        uint256 loanId;
    }

    struct Loan {
        address lender;
        address borrower;
        address collateralToken;
        uint256 collateralAmountRaw;
        uint256 principalUsdg;
        uint256 interestUsdg;
        uint16 aprBps;
        uint32 durationSeconds;
        uint64 startTime;
        uint64 maturity;
        LoanStatus status;
        bool fromOffer;
        uint256 sourceId;
    }

    // ------------------------------------------------------------------------------------------------------------
    // Immutables & storage
    // ------------------------------------------------------------------------------------------------------------

    IERC20 public immutable usdg;
    IAssetRegistry public immutable registry;
    IFeeBurnRouter public immutable feeBurnRouter;

    uint256 public offerCount;
    uint256 public requestCount;
    uint256 public loanCount;

    mapping(uint256 offerId => Offer) internal _offers;
    mapping(uint256 requestId => Request) internal _requests;
    mapping(uint256 loanId => Loan) internal _loans;

    mapping(address user => uint256[]) internal _offerIdsOf;
    mapping(address user => uint256[]) internal _requestIdsOf;
    mapping(address user => uint256[]) internal _loanIdsOf;

    /// @notice USDG owed to lenders whose direct transfer failed (e.g. a frozen recipient); pull via `withdrawCredited`.
    mapping(address lender => uint256) public creditedUsdg;

    // ------------------------------------------------------------------------------------------------------------
    // Events & errors
    // ------------------------------------------------------------------------------------------------------------

    event LenderOfferCreated(
        uint256 indexed offerId,
        address indexed lender,
        address indexed collateralToken,
        uint256 principalUsdg,
        uint16 aprBps,
        uint32 durationSeconds,
        uint256 collateralAmountRaw,
        uint64 expiry
    );
    event BorrowerRequestCreated(
        uint256 indexed requestId,
        address indexed borrower,
        address indexed collateralToken,
        uint256 principalUsdg,
        uint16 aprBps,
        uint32 durationSeconds,
        uint256 collateralAmountRaw,
        uint64 expiry
    );
    event LenderOfferCancelled(uint256 indexed offerId, address indexed lender, uint256 principalRefunded);
    event BorrowerRequestCancelled(uint256 indexed requestId, address indexed borrower, uint256 collateralRefunded);
    event FixedLoanStarted(
        uint256 indexed loanId,
        address indexed lender,
        address indexed borrower,
        bool fromOffer,
        uint256 sourceId,
        uint256 principalUsdg,
        uint256 interestUsdg,
        address collateralToken,
        uint256 collateralAmountRaw,
        uint64 maturity
    );
    event FixedLoanRepaid(
        uint256 indexed loanId,
        address indexed payer,
        address indexed borrower,
        uint256 principalUsdg,
        uint256 interestUsdg,
        uint256 lenderInterestUsdg,
        uint256 protocolFeeUsdg
    );
    event DefaultCollateralClaimed(
        uint256 indexed loanId, address indexed lender, address indexed collateralToken, uint256 collateralAmountRaw
    );
    event LenderPaymentCredited(uint256 indexed loanId, address indexed lender, uint256 amountUsdg);
    event CreditedWithdrawn(address indexed lender, address indexed to, uint256 amountUsdg);

    error ZeroAddress();
    error ZeroAmount();
    error InvalidApr(uint16 aprBps);
    error InvalidDuration(uint32 durationSeconds);
    error InvalidExpiry(uint64 expiry);
    error IneligibleCollateral(address token);
    error OrderNotOpen();
    error OrderExpired(uint64 expiry);
    error NotMaker();
    error SelfMatch();
    error LoanNotActive(uint256 loanId);
    error NotLender();
    error GracePeriodNotOver(uint256 claimableAt);
    error TransferAmountMismatch(uint256 expected, uint256 received);

    // ------------------------------------------------------------------------------------------------------------
    // Constructor
    // ------------------------------------------------------------------------------------------------------------

    /// @param owner_ OwnerTimelock (governance).
    /// @param guardian Pause guardian (may only pause creation/acceptance of new offers and requests).
    /// @param usdg_ USDG (0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168 on 4663).
    /// @param registry_ OrreryAssetRegistry.
    /// @param feeBurnRouter_ FeeBurnRouter (must authorize this contract as a FIXED_CREDIT fee source).
    constructor(address owner_, address guardian, IERC20 usdg_, IAssetRegistry registry_, IFeeBurnRouter feeBurnRouter_)
        Ownable(owner_)
        GuardedPause(guardian)
    {
        if (address(usdg_) == address(0) || address(registry_) == address(0) || address(feeBurnRouter_) == address(0)) {
            revert ZeroAddress();
        }
        usdg = usdg_;
        registry = registry_;
        feeBurnRouter = feeBurnRouter_;
    }

    // ------------------------------------------------------------------------------------------------------------
    // Makers
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Post a lender offer. Escrows `principalUsdg` USDG from the caller (approve this contract).
    function createLenderOffer(FixedOffer calldata offer)
        external
        nonReentrant
        whenNewActivityAllowed
        returns (uint256 offerId)
    {
        _validateTerms(
            offer.principalUsdg,
            offer.aprBps,
            offer.durationSeconds,
            offer.collateralToken,
            offer.collateralAmountRaw,
            offer.expiry
        );
        _pullExact(usdg, msg.sender, offer.principalUsdg);

        offerId = ++offerCount;
        Offer storage o = _offers[offerId];
        o.lender = msg.sender;
        o.status = OrderStatus.Open;
        o.terms = offer;
        _offerIdsOf[msg.sender].push(offerId);

        emit LenderOfferCreated(
            offerId,
            msg.sender,
            offer.collateralToken,
            offer.principalUsdg,
            offer.aprBps,
            offer.durationSeconds,
            offer.collateralAmountRaw,
            offer.expiry
        );
    }

    /// @notice Post a borrower request. Escrows `collateralAmountRaw` of `collateralToken` (approve this contract).
    function createBorrowerRequest(FixedRequest calldata req)
        external
        nonReentrant
        whenNewActivityAllowed
        returns (uint256 requestId)
    {
        _validateTerms(
            req.principalUsdg, req.aprBps, req.durationSeconds, req.collateralToken, req.collateralAmountRaw, req.expiry
        );
        _pullExact(IERC20(req.collateralToken), msg.sender, req.collateralAmountRaw);

        requestId = ++requestCount;
        Request storage r = _requests[requestId];
        r.borrower = msg.sender;
        r.status = OrderStatus.Open;
        r.terms = req;
        _requestIdsOf[msg.sender].push(requestId);

        emit BorrowerRequestCreated(
            requestId,
            msg.sender,
            req.collateralToken,
            req.principalUsdg,
            req.aprBps,
            req.durationSeconds,
            req.collateralAmountRaw,
            req.expiry
        );
    }

    /// @notice Cancel an unaccepted lender offer (expired or not) and refund the escrowed principal. Never paused.
    function cancelLenderOffer(uint256 offerId) external nonReentrant {
        Offer storage o = _offers[offerId];
        if (o.status != OrderStatus.Open) revert OrderNotOpen();
        if (o.lender != msg.sender) revert NotMaker();
        o.status = OrderStatus.Cancelled;
        uint256 principal = o.terms.principalUsdg;
        usdg.safeTransfer(msg.sender, principal);
        emit LenderOfferCancelled(offerId, msg.sender, principal);
    }

    /// @notice Cancel an unaccepted borrower request (expired or not) and refund the escrowed collateral. Never paused.
    function cancelBorrowerRequest(uint256 requestId) external nonReentrant {
        Request storage r = _requests[requestId];
        if (r.status != OrderStatus.Open) revert OrderNotOpen();
        if (r.borrower != msg.sender) revert NotMaker();
        r.status = OrderStatus.Cancelled;
        uint256 amount = r.terms.collateralAmountRaw;
        IERC20(r.terms.collateralToken).safeTransfer(msg.sender, amount);
        emit BorrowerRequestCancelled(requestId, msg.sender, amount);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Takers
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Borrower accepts a lender offer: deposits the collateral (approve this contract) and receives principal.
    function acceptOffer(uint256 offerId) external nonReentrant whenNewActivityAllowed returns (uint256 loanId) {
        Offer storage o = _offers[offerId];
        if (o.status != OrderStatus.Open) revert OrderNotOpen();
        FixedOffer memory t = o.terms;
        if (block.timestamp > t.expiry) revert OrderExpired(t.expiry);
        if (msg.sender == o.lender) revert SelfMatch();
        _requireEligibleCollateral(t.collateralToken);

        o.status = OrderStatus.Accepted;
        loanId = _startLoan(
            o.lender,
            msg.sender,
            true,
            offerId,
            t.principalUsdg,
            t.aprBps,
            t.durationSeconds,
            t.collateralToken,
            t.collateralAmountRaw
        );
        o.loanId = loanId;

        _pullExact(IERC20(t.collateralToken), msg.sender, t.collateralAmountRaw);
        usdg.safeTransfer(msg.sender, t.principalUsdg);
    }

    /// @notice Lender accepts a borrower request: pays the principal (approve this contract) straight to the borrower.
    function acceptRequest(uint256 requestId) external nonReentrant whenNewActivityAllowed returns (uint256 loanId) {
        Request storage r = _requests[requestId];
        if (r.status != OrderStatus.Open) revert OrderNotOpen();
        FixedRequest memory t = r.terms;
        if (block.timestamp > t.expiry) revert OrderExpired(t.expiry);
        if (msg.sender == r.borrower) revert SelfMatch();
        _requireEligibleCollateral(t.collateralToken);

        r.status = OrderStatus.Accepted;
        address borrower = r.borrower;
        loanId = _startLoan(
            msg.sender,
            borrower,
            false,
            requestId,
            t.principalUsdg,
            t.aprBps,
            t.durationSeconds,
            t.collateralToken,
            t.collateralAmountRaw
        );
        r.loanId = loanId;

        usdg.safeTransferFrom(msg.sender, borrower, t.principalUsdg);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Loan settlement
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Repay a fixed loan in full (principal + fixed interest). Anyone may repay; collateral always returns to
    ///         the borrower. Caller approves this contract for `repaymentAmount(loanId)` USDG. Never paused.
    function repayFixedLoan(uint256 loanId) external nonReentrant {
        Loan storage l = _loans[loanId];
        if (l.status != LoanStatus.Active) revert LoanNotActive(loanId);
        l.status = LoanStatus.Repaid;

        uint256 principal = l.principalUsdg;
        uint256 interest = l.interestUsdg;
        uint256 fee = protocolFeeFor(interest);
        uint256 lenderInterest = interest - fee;

        _pullExact(usdg, msg.sender, principal + interest);

        _payLender(loanId, l.lender, principal + lenderInterest);
        if (fee > 0) {
            usdg.safeTransfer(address(feeBurnRouter), fee);
            feeBurnRouter.notifyProtocolFee(address(usdg), fee, IFeeBurnRouter.FeeSource.FIXED_CREDIT);
        }
        IERC20(l.collateralToken).safeTransfer(l.borrower, l.collateralAmountRaw);

        emit FixedLoanRepaid(loanId, msg.sender, l.borrower, principal, interest, lenderInterest, fee);
    }

    /// @notice Lender claims the escrowed collateral of an unpaid loan strictly after maturity + 24h. Never paused.
    function claimDefaultCollateral(uint256 loanId) external nonReentrant {
        Loan storage l = _loans[loanId];
        if (l.status != LoanStatus.Active) revert LoanNotActive(loanId);
        if (msg.sender != l.lender) revert NotLender();
        uint256 claimableAt = uint256(l.maturity) + GRACE_PERIOD;
        if (block.timestamp <= claimableAt) revert GracePeriodNotOver(claimableAt);
        l.status = LoanStatus.Defaulted;
        IERC20(l.collateralToken).safeTransfer(msg.sender, l.collateralAmountRaw);
        emit DefaultCollateralClaimed(loanId, msg.sender, l.collateralToken, l.collateralAmountRaw);
    }

    /// @notice Withdraw USDG repayments that could not be pushed to the caller directly. Never paused.
    function withdrawCredited(address to) external nonReentrant returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();
        amount = creditedUsdg[msg.sender];
        if (amount == 0) revert ZeroAmount();
        creditedUsdg[msg.sender] = 0;
        usdg.safeTransfer(to, amount);
        emit CreditedWithdrawn(msg.sender, to, amount);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------------------------------------------

    /// @notice interest = ceil(principal * aprBps * durationSeconds / (BPS * 365 days)).
    function interestFor(uint256 principalUsdg, uint16 aprBps, uint32 durationSeconds) public pure returns (uint256) {
        return Math.mulDiv(principalUsdg, uint256(aprBps) * durationSeconds, BPS * YEAR, Math.Rounding.Ceil);
    }

    /// @notice Protocol share of interest (10%, rounded up).
    function protocolFeeFor(uint256 interestUsdg) public pure returns (uint256) {
        return Math.mulDiv(interestUsdg, PROTOCOL_FEE_BPS, BPS, Math.Rounding.Ceil);
    }

    /// @notice Total USDG due to repay `loanId`.
    function repaymentAmount(uint256 loanId) external view returns (uint256) {
        Loan storage l = _loans[loanId];
        return l.principalUsdg + l.interestUsdg;
    }

    function getOffer(uint256 offerId) external view returns (Offer memory) {
        return _offers[offerId];
    }

    function getRequest(uint256 requestId) external view returns (Request memory) {
        return _requests[requestId];
    }

    function getLoan(uint256 loanId) external view returns (Loan memory) {
        return _loans[loanId];
    }

    /// @notice Offer ids created by, request ids created by, and loan ids (as lender or borrower) of `user`.
    function idsOf(address user)
        external
        view
        returns (uint256[] memory offerIds, uint256[] memory requestIds, uint256[] memory loanIds)
    {
        return (_offerIdsOf[user], _requestIdsOf[user], _loanIdsOf[user]);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------------------------------------------------

    function _startLoan(
        address lender,
        address borrower,
        bool fromOffer,
        uint256 sourceId,
        uint256 principal,
        uint16 aprBps,
        uint32 durationSeconds,
        address collateralToken,
        uint256 collateralAmountRaw
    ) internal returns (uint256 loanId) {
        loanId = ++loanCount;
        uint64 maturity = uint64(block.timestamp + durationSeconds);
        uint256 interest = interestFor(principal, aprBps, durationSeconds);
        _loans[loanId] = Loan({
            lender: lender,
            borrower: borrower,
            collateralToken: collateralToken,
            collateralAmountRaw: collateralAmountRaw,
            principalUsdg: principal,
            interestUsdg: interest,
            aprBps: aprBps,
            durationSeconds: durationSeconds,
            startTime: uint64(block.timestamp),
            maturity: maturity,
            status: LoanStatus.Active,
            fromOffer: fromOffer,
            sourceId: sourceId
        });
        _loanIdsOf[lender].push(loanId);
        _loanIdsOf[borrower].push(loanId);
        emit FixedLoanStarted(
            loanId,
            lender,
            borrower,
            fromOffer,
            sourceId,
            principal,
            interest,
            collateralToken,
            collateralAmountRaw,
            maturity
        );
    }

    function _validateTerms(
        uint256 principal,
        uint16 aprBps,
        uint32 durationSeconds,
        address collateralToken,
        uint256 collateralAmountRaw,
        uint64 expiry
    ) internal view {
        if (principal == 0 || collateralAmountRaw == 0) revert ZeroAmount();
        if (aprBps < MIN_APR_BPS || aprBps > MAX_APR_BPS) revert InvalidApr(aprBps);
        if (durationSeconds < MIN_DURATION || durationSeconds > MAX_DURATION) revert InvalidDuration(durationSeconds);
        if (expiry <= block.timestamp) revert InvalidExpiry(expiry);
        _requireEligibleCollateral(collateralToken);
    }

    function _requireEligibleCollateral(address token) internal view {
        if (token == address(0) || token == address(usdg) || registry.isHardDenied(token) || !registry.isEnabled(token))
        {
            revert IneligibleCollateral(token);
        }
    }

    /// @dev Pulls exactly `amount`; rejects fee-on-transfer behaviour.
    function _pullExact(IERC20 token, address from, uint256 amount) internal {
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(from, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - before;
        if (received != amount) revert TransferAmountMismatch(amount, received);
    }

    /// @dev Pushes USDG to the lender; if the transfer fails (e.g. frozen recipient) the amount is credited for a
    ///      later pull so a lender-side failure can never block the borrower from repaying and recovering collateral.
    function _payLender(uint256 loanId, address lender, uint256 amount) internal {
        (bool ok, bytes memory ret) = address(usdg).call(abi.encodeCall(IERC20.transfer, (lender, amount)));
        if (ok && (ret.length == 0 ? address(usdg).code.length > 0 : abi.decode(ret, (bool)))) return;
        creditedUsdg[lender] += amount;
        emit LenderPaymentCredited(loanId, lender, amount);
    }
}
