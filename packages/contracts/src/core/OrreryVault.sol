// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {GuardedPause} from "../common/GuardedPause.sol";
import {IFeeBurnRouter} from "../interfaces/IFeeBurnRouter.sol";
import {IOrreryVault} from "../interfaces/IOrreryVault.sol";

/// @title OrreryVault (orUSDG)
/// @notice ERC-4626 flexible USDG liquidity vault that funds Orrery credit (spec §5.3).
///         Lenders deposit USDG (approve THIS vault) and receive orUSDG shares (12 decimals: 6 + offset 6).
///         Authorized borrower contracts (OrreryCredit, OrreryLPCredit) draw USDG via `borrowFor` and repay via
///         `repayFrom`, which pulls USDG from the payer directly into this vault (the payer approves THIS vault).
/// @dev Accounting:
///      - `cash` = USDG.balanceOf(this).
///      - `totalAssets() = cash + totalBorrows - accruedProtocolFeesUsdg` (pending interest included in the view).
///      - Reserved protocol fees are always backed by idle cash: `accruedProtocolFeesUsdg <= cash` at all times.
///        Outflows (`withdraw`/`redeem`/`borrowFor`) can only use `availableLiquidity() = cash - fees`, sweeps reduce
///        both sides equally, and on accrual the protocol fee is capped at the unreserved cash (`cash - fees`);
///        any capped excess stays with lenders. Hence `totalAssets() >= totalBorrows` always holds.
///      - Interest per accrual: `interest = ceil(totalBorrows * ratePerSecondRay * dt / RAY)`,
///        `fee = ceil(interest * reserveFactorBps / BPS)` (capped as above),
///        `borrowIndex += ceil(borrowIndex * ratePerSecondRay * dt / RAY)`.
///      Pause (guardian or owner) blocks `deposit`, `mint` and `borrowFor` only; never withdraw/redeem/repayFrom.
contract OrreryVault is ERC4626, GuardedPause, ReentrancyGuard, IOrreryVault {
    using SafeERC20 for IERC20;

    uint256 public constant RAY = 1e27;
    uint256 public constant WAD = 1e18;
    uint256 public constant BPS = 10_000;
    uint256 public constant SECONDS_PER_YEAR = 365 days;
    uint16 public constant MAX_RESERVE_FACTOR_BPS = 2000;
    /// @notice Upper bound on the borrow APR at 100% utilization (base + slope1 + slope2): 1000% APR.
    uint256 public constant MAX_TOTAL_RATE_RAY = 10e27;

    error ZeroAddress();
    error ZeroAmount();
    error NotAuthorizedBorrower(address caller);
    error InsufficientLiquidity(uint256 requested, uint256 available);
    error ReserveFactorTooHigh(uint16 bps);
    error InvalidRateModel();
    error FeeBurnRouterNotSet();
    error OnlySelf();

    event BorrowerSet(address indexed borrower, bool authorized);
    event FeeBurnRouterSet(address indexed feeBurnRouter);
    event ReserveFactorSet(uint16 reserveFactorBps);
    event RateModelSet(uint256 baseRateRay, uint256 kinkUtilizationWad, uint256 slope1Ray, uint256 slope2Ray);
    event InterestAccrued(
        uint256 interestAccrued,
        uint256 protocolFee,
        uint256 borrowIndex,
        uint256 totalBorrows,
        uint256 accruedProtocolFeesUsdg,
        uint256 timestamp
    );
    event BorrowedFor(address indexed borrower, address indexed to, uint256 usdgAmount, uint256 totalBorrows);
    event RepaidFrom(address indexed borrower, address indexed payer, uint256 usdgAmount, uint256 totalBorrows);
    event BadDebtRealized(address indexed borrower, uint256 usdgAmount, uint256 totalBorrows);
    event ProtocolFeesSwept(address indexed feeBurnRouter, uint256 usdgAmount);

    /// @notice Outstanding USDG owed by all authorized borrowers, including accrued interest (6 decimals).
    uint256 public totalBorrows;
    /// @notice RAY-scaled cumulative borrow index (starts at 1e27).
    uint256 public borrowIndex = RAY;
    uint64 public lastAccrualTime;
    uint16 public reserveFactorBps = 1000;
    /// @notice USDG reserved for the protocol (FeeBurnRouter), not owned by lenders.
    uint256 public accruedProtocolFeesUsdg;

    uint256 public baseRateRay = 0.02e27;
    uint256 public kinkUtilizationWad = 0.8e18;
    uint256 public slope1Ray = 0.06e27;
    uint256 public slope2Ray = 0.45e27;

    address public feeBurnRouter;
    mapping(address borrower => bool) public isAuthorizedBorrower;

    modifier onlyBorrower() {
        _checkBorrower();
        _;
    }

    function _checkBorrower() internal view {
        if (!isAuthorizedBorrower[msg.sender]) revert NotAuthorizedBorrower(msg.sender);
    }

    /// @param usdg_ USDG token (6 decimals).
    /// @param feeBurnRouter_ FeeBurnRouter receiving reserve-factor fees (may be zero and set later by the owner).
    /// @param owner_ Owner (OwnerTimelock).
    /// @param guardian_ Pause guardian (may only pause new activity).
    constructor(address usdg_, address feeBurnRouter_, address owner_, address guardian_)
        ERC20("Orrery USDG Vault", "orUSDG")
        ERC4626(IERC20(usdg_))
        Ownable(owner_)
        GuardedPause(guardian_)
    {
        if (usdg_ == address(0)) revert ZeroAddress();
        feeBurnRouter = feeBurnRouter_;
        lastAccrualTime = uint64(block.timestamp);
        emit FeeBurnRouterSet(feeBurnRouter_);
        emit ReserveFactorSet(reserveFactorBps);
        emit RateModelSet(baseRateRay, kinkUtilizationWad, slope1Ray, slope2Ray);
    }

    // ---------------------------------------------------------------------
    // Owner configuration
    // ---------------------------------------------------------------------

    function setBorrower(address borrower, bool authorized) external onlyOwner {
        if (borrower == address(0)) revert ZeroAddress();
        isAuthorizedBorrower[borrower] = authorized;
        emit BorrowerSet(borrower, authorized);
    }

    function setFeeBurnRouter(address router) external onlyOwner {
        if (router == address(0)) revert ZeroAddress();
        feeBurnRouter = router;
        emit FeeBurnRouterSet(router);
    }

    function setReserveFactor(uint16 bps) external onlyOwner {
        if (bps > MAX_RESERVE_FACTOR_BPS) revert ReserveFactorTooHigh(bps);
        _accrue();
        reserveFactorBps = bps;
        emit ReserveFactorSet(bps);
    }

    /// @notice Bounds: 0 < kink < 1e18 and base + slope1 + slope2 <= MAX_TOTAL_RATE_RAY.
    function setRateModel(uint256 baseRay, uint256 kinkWad, uint256 s1Ray, uint256 s2Ray) external onlyOwner {
        if (kinkWad == 0 || kinkWad >= WAD) revert InvalidRateModel();
        if (baseRay > MAX_TOTAL_RATE_RAY || s1Ray > MAX_TOTAL_RATE_RAY || s2Ray > MAX_TOTAL_RATE_RAY) {
            revert InvalidRateModel();
        }
        if (baseRay + s1Ray + s2Ray > MAX_TOTAL_RATE_RAY) revert InvalidRateModel();
        _accrue();
        (baseRateRay, kinkUtilizationWad, slope1Ray, slope2Ray) = (baseRay, kinkWad, s1Ray, s2Ray);
        emit RateModelSet(baseRay, kinkWad, s1Ray, s2Ray);
    }

    // ---------------------------------------------------------------------
    // Interest
    // ---------------------------------------------------------------------

    /// @inheritdoc IOrreryVault
    function accrueInterest() external {
        _accrue();
    }

    /// @inheritdoc IOrreryVault
    function currentBorrowIndex() external view returns (uint256) {
        (,, uint256 idx,,) = _pendingAccrual();
        return idx;
    }

    /// @notice Total borrows including interest accrued up to now (view).
    function currentTotalBorrows() public view returns (uint256 tb) {
        (tb,,,,) = _pendingAccrual();
    }

    /// @notice Protocol fees reserved including the pending accrual (view).
    function currentAccruedProtocolFees() public view returns (uint256 fees) {
        (, fees,,,) = _pendingAccrual();
    }

    /// @notice USDG held by the vault (lender liquidity + reserved fees).
    function cash() public view returns (uint256) {
        return IERC20(asset()).balanceOf(address(this));
    }

    /// @notice USDG that can leave the vault via withdraw/redeem/borrowFor right now (cash minus reserved fees).
    function availableLiquidity() public view returns (uint256) {
        uint256 c = cash();
        uint256 fees = currentAccruedProtocolFees();
        return c > fees ? c - fees : 0;
    }

    /// @notice Utilization = totalBorrows / (cash - fees + totalBorrows), WAD.
    function utilizationWad() public view returns (uint256) {
        (uint256 tb, uint256 fees,,,) = _pendingAccrual();
        return _utilization(cash(), tb, fees);
    }

    /// @notice Current per-year borrow rate (RAY) at current utilization.
    function borrowRatePerYearRay() public view returns (uint256) {
        return _borrowRate(utilizationWad());
    }

    /// @notice Current per-year supply rate (RAY): borrowRate * utilization * (1 - reserveFactor).
    function supplyRatePerYearRay() external view returns (uint256) {
        uint256 u = utilizationWad();
        uint256 br = _borrowRate(u);
        return Math.mulDiv(Math.mulDiv(br, u, WAD), BPS - reserveFactorBps, BPS);
    }

    /// @notice Borrow rate (RAY, per year) for an arbitrary utilization (WAD), for frontend curve rendering.
    function borrowRateAtUtilization(uint256 uWad) external view returns (uint256) {
        return _borrowRate(uWad > WAD ? WAD : uWad);
    }

    function _utilization(uint256 c, uint256 tb, uint256 fees) internal pure returns (uint256) {
        if (tb == 0) return 0;
        uint256 lenderCash = c > fees ? c - fees : 0;
        uint256 denom = lenderCash + tb;
        uint256 u = Math.mulDiv(tb, WAD, denom);
        return u > WAD ? WAD : u;
    }

    function _borrowRate(uint256 u) internal view returns (uint256) {
        uint256 kink = kinkUtilizationWad;
        if (u <= kink) return baseRateRay + Math.mulDiv(slope1Ray, u, kink);
        return baseRateRay + slope1Ray + Math.mulDiv(slope2Ray, u - kink, WAD - kink);
    }

    function _pendingAccrual()
        internal
        view
        returns (uint256 tb, uint256 fees, uint256 idx, uint256 interest, uint256 fee)
    {
        tb = totalBorrows;
        fees = accruedProtocolFeesUsdg;
        idx = borrowIndex;
        uint256 dt = block.timestamp - lastAccrualTime;
        if (dt == 0 || tb == 0) return (tb, fees, idx, 0, 0);

        uint256 c = cash();
        uint256 rate = _borrowRate(_utilization(c, tb, fees));
        // Spec §5.3: per-second RAY rate (rate / year) times elapsed seconds.
        // forge-lint: disable-next-line(divide-before-multiply)
        uint256 factor = (rate / SECONDS_PER_YEAR) * dt;
        interest = Math.mulDiv(tb, factor, RAY, Math.Rounding.Ceil);
        fee = Math.mulDiv(interest, reserveFactorBps, BPS, Math.Rounding.Ceil);
        uint256 unreserved = c > fees ? c - fees : 0;
        if (fee > unreserved) fee = unreserved;
        tb += interest;
        fees += fee;
        idx += Math.mulDiv(idx, factor, RAY, Math.Rounding.Ceil);
    }

    function _accrue() internal {
        if (block.timestamp == lastAccrualTime) return;
        (uint256 tb, uint256 fees, uint256 idx, uint256 interest, uint256 fee) = _pendingAccrual();
        lastAccrualTime = uint64(block.timestamp);
        if (interest == 0 && idx == borrowIndex) return;
        totalBorrows = tb;
        accruedProtocolFeesUsdg = fees;
        borrowIndex = idx;
        emit InterestAccrued(interest, fee, idx, tb, fees, block.timestamp);
    }

    // ---------------------------------------------------------------------
    // Borrower hooks
    // ---------------------------------------------------------------------

    /// @inheritdoc IOrreryVault
    function borrowFor(address to, uint256 usdgAmount) external nonReentrant onlyBorrower whenNewActivityAllowed {
        if (usdgAmount == 0) revert ZeroAmount();
        if (to == address(0)) revert ZeroAddress();
        _accrue();
        uint256 avail = availableLiquidity();
        if (usdgAmount > avail) revert InsufficientLiquidity(usdgAmount, avail);
        totalBorrows += usdgAmount;
        IERC20(asset()).safeTransfer(to, usdgAmount);
        emit BorrowedFor(msg.sender, to, usdgAmount, totalBorrows);
    }

    /// @inheritdoc IOrreryVault
    /// @dev Never paused. After the repayment, reserved protocol fees are flushed to the FeeBurnRouter on a
    ///      best-effort basis: a failing router can never block a repayment.
    function repayFrom(address payer, uint256 usdgAmount) external nonReentrant onlyBorrower {
        if (usdgAmount == 0) revert ZeroAmount();
        _accrue();
        IERC20(asset()).safeTransferFrom(payer, address(this), usdgAmount);
        uint256 tb = totalBorrows;
        totalBorrows = usdgAmount >= tb ? 0 : tb - usdgAmount;
        emit RepaidFrom(msg.sender, payer, usdgAmount, totalBorrows);
        if (feeBurnRouter != address(0) && accruedProtocolFeesUsdg != 0) {
            try this.sweepProtocolFeesFromSelf() {} catch {}
        }
    }

    /// @inheritdoc IOrreryVault
    function realizeBadDebt(uint256 usdgAmount) external nonReentrant onlyBorrower {
        if (usdgAmount == 0) revert ZeroAmount();
        _accrue();
        uint256 tb = totalBorrows;
        uint256 amount = usdgAmount > tb ? tb : usdgAmount;
        totalBorrows = tb - amount;
        emit BadDebtRealized(msg.sender, amount, totalBorrows);
    }

    // ---------------------------------------------------------------------
    // Protocol fees
    // ---------------------------------------------------------------------

    /// @notice Permissionless: push all reserved protocol fees to the FeeBurnRouter
    ///         (transfer USDG first, then `notifyProtocolFee(USDG, amount, CREDIT)`).
    function sweepProtocolFees() external nonReentrant returns (uint256 swept) {
        if (feeBurnRouter == address(0)) revert FeeBurnRouterNotSet();
        _accrue();
        return _sweep();
    }

    /// @dev Self-call used by `repayFrom` so that a reverting router rolls back the transfer atomically
    ///      without reverting the repayment. Not callable by anyone but this contract.
    function sweepProtocolFeesFromSelf() external returns (uint256) {
        if (msg.sender != address(this)) revert OnlySelf();
        return _sweep();
    }

    function _sweep() internal returns (uint256 amount) {
        amount = accruedProtocolFeesUsdg;
        if (amount == 0) return 0;
        accruedProtocolFeesUsdg = 0;
        address router = feeBurnRouter;
        IERC20(asset()).safeTransfer(router, amount);
        IFeeBurnRouter(router).notifyProtocolFee(asset(), amount, IFeeBurnRouter.FeeSource.CREDIT);
        emit ProtocolFeesSwept(router, amount);
    }

    // ---------------------------------------------------------------------
    // ERC-4626
    // ---------------------------------------------------------------------

    /// @inheritdoc IOrreryVault
    function asset() public view override(ERC4626, IOrreryVault) returns (address) {
        return super.asset();
    }

    /// @notice cash + totalBorrows - reserved protocol fees, including interest accrued up to now.
    function totalAssets() public view override returns (uint256) {
        (uint256 tb, uint256 fees,,,) = _pendingAccrual();
        return cash() + tb - fees;
    }

    function maxDeposit(address receiver) public view override returns (uint256) {
        if (newActivityPaused) return 0;
        return super.maxDeposit(receiver);
    }

    function maxMint(address receiver) public view override returns (uint256) {
        if (newActivityPaused) return 0;
        return super.maxMint(receiver);
    }

    function maxWithdraw(address owner_) public view override returns (uint256) {
        uint256 byShares = super.maxWithdraw(owner_);
        uint256 avail = availableLiquidity();
        return byShares < avail ? byShares : avail;
    }

    function maxRedeem(address owner_) public view override returns (uint256) {
        uint256 bal = balanceOf(owner_);
        uint256 availShares = _convertToShares(availableLiquidity(), Math.Rounding.Floor);
        return bal < availShares ? bal : availShares;
    }

    function deposit(uint256 assets, address receiver)
        public
        override
        nonReentrant
        whenNewActivityAllowed
        returns (uint256)
    {
        _accrue();
        return super.deposit(assets, receiver);
    }

    function mint(uint256 shares, address receiver)
        public
        override
        nonReentrant
        whenNewActivityAllowed
        returns (uint256)
    {
        _accrue();
        return super.mint(shares, receiver);
    }

    function withdraw(uint256 assets, address receiver, address owner_) public override nonReentrant returns (uint256) {
        _accrue();
        return super.withdraw(assets, receiver, owner_);
    }

    function redeem(uint256 shares, address receiver, address owner_) public override nonReentrant returns (uint256) {
        _accrue();
        return super.redeem(shares, receiver, owner_);
    }

    function _decimalsOffset() internal pure override returns (uint8) {
        return 6;
    }
}
