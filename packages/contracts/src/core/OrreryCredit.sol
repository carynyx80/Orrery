// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {GuardedPause} from "../common/GuardedPause.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {IERC8056} from "../interfaces/IERC8056.sol";
import {IOrreryPriceOracle} from "../interfaces/IOrreryPriceOracle.sol";
import {IOrrerySwapRouter} from "../interfaces/IOrrerySwapRouter.sol";
import {IOrreryVault} from "../interfaces/IOrreryVault.sol";
import {IPermit2AllowanceTransfer} from "./interfaces/IPermit2AllowanceTransfer.sol";

/// @title OrreryCredit
/// @notice Stock & crypto cross-collateral credit (spec §5.4). One account per address holds several verified
///         collateral tokens against a single USDG debt, tracked as scaled debt against `OrreryVault.borrowIndex`.
///
///         APPROVALS (frontend):
///         - `depositCollateral` / `depositAndBorrow`: approve THIS CONTRACT (OrreryCredit) for the collateral token.
///         - `depositCollateralWithPermit2`: approve the Permit2 contract for the collateral token once, then sign a
///           Permit2 `PermitSingle` whose `spender` is THIS CONTRACT.
///         - `repay` and `liquidate`: approve the VAULT (OrreryVault) for USDG. USDG moves payer -> vault directly.
///         - `borrow`, `borrowAndSwap`, `withdrawCollateral`: no approval needed.
///
/// @dev Valuation follows §4.2 with floor rounding; debt conversion rounds up (§4.3).
///      Debt is denominated in USDG and valued at par (1 USDG = 1 USD, `debtUsdWad = debtUsdg * 1e12`).
///      Borrow/withdraw checks are conservative: a collateral token whose strict borrow price is unavailable
///      (stale/invalid primary, issuer `oraclePaused`, deviation breaker) contributes ZERO borrow power, and the
///      resulting position must ALSO satisfy healthFactor >= 1 at liquidation prices. Liquidations use strict
///      liquidation prices and revert rather than under-value a collateral asset.
///      Stock tokens are accounted in raw units; `uiMultiplier` only enters through oracle prices.
///      The guardian pause blocks `borrow`, `depositAndBorrow` and `borrowAndSwap` only. Collateral deposits
///      (risk-reducing top-ups), withdrawals, repayments, liquidations and bad-debt realization are never paused.
contract OrreryCredit is GuardedPause, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant RAY = 1e27;
    uint256 public constant WAD = 1e18;
    uint256 public constant BPS = 10_000;
    /// @notice USDG has 6 decimals; debt USD (WAD) = usdg * 1e12.
    uint256 public constant USDG_TO_WAD = 1e12;
    uint256 public constant MAX_COLLATERAL_ASSETS = 12;
    uint256 public constant PARTIAL_CLOSE_BPS = 5000;
    uint256 public constant FULL_CLOSE_BPS = 10_000;
    uint256 public constant PARTIAL_HF_FLOOR_WAD = 0.9e18;
    uint256 public constant DUST_DEBT_USDG = 100e6;

    error ZeroAddress();
    error ZeroAmount();
    error AssetNotEnabled(address token);
    error SupplyCapExceeded(address token, uint256 newTotalRaw, uint256 capRaw);
    error TooManyCollateralAssets();
    error InsufficientCollateral(address token, uint256 requested, uint256 balance);
    error InsufficientBorrowPower(uint256 borrowPowerUsdWad, uint256 debtUsdWad);
    error HealthFactorTooLow(uint256 healthFactorWad);
    error PositionHealthy(uint256 healthFactorWad);
    error NoDebt();
    error NoCollateral(address token);
    error CollateralRemaining();
    error SlippageExceeded(uint256 received, uint256 minimum);
    error SwapRouterNotSet();
    error InvalidPermit();
    error AmountTooLarge();
    error LiquidationTooSmall();

    event SwapRouterSet(address indexed swapRouter);
    event CollateralDeposited(address indexed user, address indexed token, uint256 amountRaw, uint256 newBalanceRaw);
    event CollateralWithdrawn(
        address indexed user, address indexed token, address indexed to, uint256 amountRaw, uint256 newBalanceRaw
    );
    event Borrowed(
        address indexed user,
        address indexed to,
        uint256 usdgAmount,
        uint256 scaledDebtAdded,
        uint256 newScaledDebt,
        uint256 borrowIndex
    );
    event Repaid(
        address indexed payer,
        address indexed borrower,
        uint256 usdgAmount,
        uint256 scaledDebtRemoved,
        uint256 newScaledDebt,
        uint256 borrowIndex
    );
    event BorrowedAndSwapped(address indexed user, address indexed tokenOut, uint256 usdgIn, uint256 amountOut);
    event Liquidated(
        address indexed liquidator,
        address indexed borrower,
        address indexed collateralToken,
        uint256 repaidUsdg,
        uint256 seizedRaw,
        uint256 healthFactorBeforeWad,
        uint256 closeFactorBps
    );
    event BadDebtRealized(address indexed borrower, uint256 residualDebtUsdg);

    IAssetRegistry public immutable registry;
    IOrreryPriceOracle public immutable oracle;
    IOrreryVault public immutable vault;
    IERC20 public immutable usdg;
    IPermit2AllowanceTransfer public immutable permit2;

    address public swapRouter;

    /// @notice Raw collateral units held per user per token.
    mapping(address user => mapping(address token => uint256)) public collateralOf;
    /// @notice Total raw collateral held per token across all accounts (checked against supply caps).
    mapping(address token => uint256) public totalCollateralRaw;
    /// @notice Debt scaled by the vault borrow index: debtUsdg = ceil(scaledDebt * borrowIndex / RAY).
    mapping(address user => uint256) public scaledDebtOf;
    uint256 public totalScaledDebt;

    mapping(address user => address[]) private _accountTokens;

    struct LiqVars {
        uint256 idx;
        uint256 debt;
        uint256 hf;
        uint256 closeBps;
    }

    /// @param registry_ OrreryAssetRegistry.
    /// @param oracle_ OrreryPriceOracle.
    /// @param vault_ OrreryVault (this contract must be set as an authorized borrower there).
    /// @param permit2_ Permit2 (0x000000000022D473030F116dDEE9F6B43aC78BA3 on chain 4663).
    /// @param owner_ Owner (OwnerTimelock).
    /// @param guardian_ Pause guardian.
    constructor(address registry_, address oracle_, address vault_, address permit2_, address owner_, address guardian_)
        Ownable(owner_)
        GuardedPause(guardian_)
    {
        if (registry_ == address(0) || oracle_ == address(0) || vault_ == address(0) || permit2_ == address(0)) {
            revert ZeroAddress();
        }
        registry = IAssetRegistry(registry_);
        oracle = IOrreryPriceOracle(oracle_);
        vault = IOrreryVault(vault_);
        usdg = IERC20(IOrreryVault(vault_).asset());
        permit2 = IPermit2AllowanceTransfer(permit2_);
    }

    // ---------------------------------------------------------------------
    // Owner
    // ---------------------------------------------------------------------

    function setSwapRouter(address router) external onlyOwner {
        if (router == address(0)) revert ZeroAddress();
        swapRouter = router;
        emit SwapRouterSet(router);
    }

    // ---------------------------------------------------------------------
    // Collateral
    // ---------------------------------------------------------------------

    /// @notice Deposit `amountRaw` of `token` as collateral for msg.sender. Approve THIS contract first.
    function depositCollateral(address token, uint256 amountRaw) external nonReentrant {
        _depositCollateral(msg.sender, token, amountRaw, false);
    }

    /// @notice Deposit via Permit2 AllowanceTransfer. The user approves Permit2 for `token` and signs `permitSingle`
    ///         with `spender == address(this)` and `details.token == token`. If the permit was already consumed
    ///         (e.g. front-run), the existing Permit2 allowance is used.
    function depositCollateralWithPermit2(
        address token,
        uint256 amountRaw,
        IPermit2AllowanceTransfer.PermitSingle calldata permitSingle,
        bytes calldata signature
    ) external nonReentrant {
        if (permitSingle.details.token != token || permitSingle.spender != address(this)) {
            revert InvalidPermit();
        }
        if (amountRaw > type(uint160).max) revert AmountTooLarge();
        try permit2.permit(msg.sender, permitSingle, signature) {} catch {}
        _depositCollateral(msg.sender, token, amountRaw, true);
    }

    /// @notice Withdraw collateral to `to`. Post-withdrawal borrow power must cover the debt (and HF >= 1).
    ///         Blocked for a stock token while its issuer `oraclePaused()` is true. Never blocked by the guardian.
    function withdrawCollateral(address token, uint256 amountRaw, address to) external nonReentrant {
        if (amountRaw == 0) revert ZeroAmount();
        if (to == address(0)) revert ZeroAddress();
        uint256 bal = collateralOf[msg.sender][token];
        if (amountRaw > bal) revert InsufficientCollateral(token, amountRaw, bal);

        IAssetRegistry.AssetConfig memory cfg = registry.getAssetConfig(token);
        if (cfg.isStockToken && IERC8056(token).oraclePaused()) revert IOrreryPriceOracle.IssuerOraclePaused(token);

        vault.accrueInterest();
        _decreaseCollateral(msg.sender, token, amountRaw);

        uint256 debt = _debtOf(msg.sender, vault.borrowIndex());
        if (debt != 0) _requireSolvent(msg.sender, debt);

        IERC20(token).safeTransfer(to, amountRaw);
        emit CollateralWithdrawn(msg.sender, token, to, amountRaw, bal - amountRaw);
    }

    // ---------------------------------------------------------------------
    // Borrow / repay
    // ---------------------------------------------------------------------

    /// @notice Borrow `usdgAmount` USDG from the vault, sent to `to`.
    function borrow(uint256 usdgAmount, address to) external nonReentrant whenNewActivityAllowed {
        _borrow(msg.sender, usdgAmount, to);
    }

    /// @notice One-click: deposit collateral (approve THIS contract) then borrow USDG to `to`.
    function depositAndBorrow(address token, uint256 collateralRaw, uint256 borrowUsdg, address to)
        external
        nonReentrant
        whenNewActivityAllowed
    {
        _depositCollateral(msg.sender, token, collateralRaw, false);
        _borrow(msg.sender, borrowUsdg, to);
    }

    /// @notice Atomically borrow USDG and swap it through the OrrerySwapRouter; `tokenOut` goes to msg.sender.
    /// @param v4Path `abi.encode(IOrrerySwapRouter.Hop[])`, or empty for the default direct pool.
    function borrowAndSwap(uint256 borrowUsdg, address tokenOut, uint256 minOut, bytes calldata v4Path)
        external
        nonReentrant
        whenNewActivityAllowed
        returns (uint256 amountOut)
    {
        address router = swapRouter;
        if (router == address(0)) revert SwapRouterNotSet();
        if (registry.isHardDenied(tokenOut)) revert IAssetRegistry.TokenHardDenied(tokenOut);

        uint256 usdgBefore = usdg.balanceOf(address(this));
        _borrow(msg.sender, borrowUsdg, address(this));
        usdg.forceApprove(router, borrowUsdg);
        amountOut = IOrrerySwapRouter(router)
            .swapExactInput(
                address(usdg), borrowUsdg, tokenOut, minOut, msg.sender, block.timestamp, address(0), v4Path
            );
        usdg.forceApprove(router, 0);
        if (amountOut < minOut) revert SlippageExceeded(amountOut, minOut);

        uint256 usdgAfter = usdg.balanceOf(address(this));
        if (usdgAfter > usdgBefore) usdg.safeTransfer(msg.sender, usdgAfter - usdgBefore);
        emit BorrowedAndSwapped(msg.sender, tokenOut, borrowUsdg, amountOut);
    }

    /// @notice Repay USDG debt of `borrower`. Anyone may repay; never paused. The PAYER (msg.sender) must approve
    ///         the VAULT for USDG. Pass `type(uint256).max` (or any amount >= debt) to repay in full.
    /// @return repaid USDG actually pulled from the payer.
    function repay(address borrower, uint256 usdgAmount) external nonReentrant returns (uint256 repaid) {
        if (usdgAmount == 0) revert ZeroAmount();
        vault.accrueInterest();
        uint256 idx = vault.borrowIndex();
        uint256 debt = _debtOf(borrower, idx);
        if (debt == 0) revert NoDebt();
        repaid = usdgAmount >= debt ? debt : usdgAmount;
        uint256 removed = _reduceDebt(borrower, repaid, debt, idx);
        vault.repayFrom(msg.sender, repaid);
        emit Repaid(msg.sender, borrower, repaid, removed, scaledDebtOf[borrower], idx);
    }

    // ---------------------------------------------------------------------
    // Liquidation
    // ---------------------------------------------------------------------

    /// @notice Graceful partial liquidation (§5.4). The LIQUIDATOR approves the VAULT for USDG.
    ///         Close factor: 50% when HF >= 0.90 and debt >= 100 USDG, otherwise 100%.
    ///         Seized collateral = repaid value * (1 + liqBonus) at the liquidation price, rounded up to a raw unit
    ///         and capped at the borrower's balance (in which case the repay amount is reduced to match).
    /// @return actualRepay USDG repaid on behalf of the borrower.
    /// @return seizedRaw Raw collateral units transferred to the liquidator.
    function liquidate(address borrower, address collateralToken, uint256 repayUsdg, uint256 minCollateralOut)
        external
        nonReentrant
        returns (uint256 actualRepay, uint256 seizedRaw)
    {
        if (repayUsdg == 0) revert ZeroAmount();
        vault.accrueInterest();
        LiqVars memory v;
        v.idx = vault.borrowIndex();
        v.debt = _debtOf(borrower, v.idx);
        if (v.debt == 0) revert NoDebt();

        v.hf = _healthFactorStrict(borrower, v.debt);
        if (v.hf >= WAD) revert PositionHealthy(v.hf);

        uint256 bal = collateralOf[borrower][collateralToken];
        if (bal == 0) revert NoCollateral(collateralToken);

        v.closeBps = (v.hf >= PARTIAL_HF_FLOOR_WAD && v.debt >= DUST_DEBT_USDG) ? PARTIAL_CLOSE_BPS : FULL_CLOSE_BPS;
        uint256 maxRepay = Math.mulDiv(v.debt, v.closeBps, BPS);

        IAssetRegistry.AssetConfig memory cfg = registry.getAssetConfig(collateralToken);
        (actualRepay, seizedRaw) = _computeSeize(
            repayUsdg < maxRepay ? repayUsdg : maxRepay,
            oracle.getLiquidationPriceWad(collateralToken),
            cfg.decimals,
            cfg.liqBonusBps,
            bal
        );
        if (actualRepay == 0 || seizedRaw == 0) revert LiquidationTooSmall();
        if (seizedRaw < minCollateralOut) revert SlippageExceeded(seizedRaw, minCollateralOut);

        _settleLiquidation(borrower, collateralToken, actualRepay, seizedRaw, v);
    }

    function _settleLiquidation(
        address borrower,
        address collateralToken,
        uint256 actualRepay,
        uint256 seizedRaw,
        LiqVars memory v
    ) internal {
        uint256 removed = _reduceDebt(borrower, actualRepay, v.debt, v.idx);
        _decreaseCollateral(borrower, collateralToken, seizedRaw);

        vault.repayFrom(msg.sender, actualRepay);
        IERC20(collateralToken).safeTransfer(msg.sender, seizedRaw);

        emit Repaid(msg.sender, borrower, actualRepay, removed, scaledDebtOf[borrower], v.idx);
        emit Liquidated(msg.sender, borrower, collateralToken, actualRepay, seizedRaw, v.hf, v.closeBps);

        if (_accountTokens[borrower].length == 0 && scaledDebtOf[borrower] != 0) {
            _writeOffBadDebt(borrower, v.idx);
        }
    }

    /// @notice Permissionless: write off the residual debt of an account that holds no collateral at all.
    function realizeBadDebt(address borrower) external nonReentrant returns (uint256 residual) {
        if (_accountTokens[borrower].length != 0) revert CollateralRemaining();
        if (scaledDebtOf[borrower] == 0) revert NoDebt();
        vault.accrueInterest();
        residual = _writeOffBadDebt(borrower, vault.borrowIndex());
    }

    /// @notice Pure seize math used by `liquidate` (exposed for frontend previews and tests).
    /// @param repayUsdg Requested (already close-factor capped) repay amount, 6 decimals.
    /// @param priceWad Liquidation price (18-dec USD per whole token, multiplier-adjusted).
    /// @param decimals Collateral token decimals.
    /// @param liqBonusBps Liquidation bonus.
    /// @param balanceRaw Borrower's raw balance of the collateral token.
    function computeSeize(uint256 repayUsdg, uint256 priceWad, uint8 decimals, uint16 liqBonusBps, uint256 balanceRaw)
        external
        pure
        returns (uint256 actualRepay, uint256 seizedRaw)
    {
        return _computeSeize(repayUsdg, priceWad, decimals, liqBonusBps, balanceRaw);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice Collateral tokens and raw amounts held by `user`.
    function accountCollateral(address user) external view returns (address[] memory tokens, uint256[] memory amounts) {
        tokens = _accountTokens[user];
        amounts = new uint256[](tokens.length);
        for (uint256 i; i < tokens.length; ++i) {
            amounts[i] = collateralOf[user][tokens[i]];
        }
    }

    /// @notice Current USDG debt of `user` including interest accrued up to now (rounded up).
    function debtOf(address user) public view returns (uint256) {
        return _debtOf(user, vault.currentBorrowIndex());
    }

    /// @notice Current debt valued in USD (WAD), USDG at par.
    function totalDebtUsdWad(address user) public view returns (uint256) {
        return debtOf(user) * USDG_TO_WAD;
    }

    /// @notice Total USDG owed to the vault by all Credit accounts (rounded up).
    function totalDebtUsdg() external view returns (uint256) {
        return Math.mulDiv(totalScaledDebt, vault.currentBorrowIndex(), RAY, Math.Rounding.Ceil);
    }

    /// @notice Conservative borrow power: sum(value at strict borrow price * ltv). Unpriceable tokens count as 0.
    function borrowPowerUsdWad(address user) public view returns (uint256 borrowPower) {
        (borrowPower,) = _conservativeValues(user);
    }

    /// @notice Conservative liquidation-weighted collateral: sum(value at liquidation price * liqThreshold).
    function liquidationValueUsdWad(address user) external view returns (uint256 liqValue) {
        (, liqValue) = _conservativeValues(user);
    }

    /// @notice Health factor (WAD) at strict liquidation prices, exactly as `liquidate` evaluates it.
    ///         `type(uint256).max` when there is no debt. Reverts if a collateral asset cannot be priced.
    function healthFactorWad(address user) external view returns (uint256) {
        uint256 debt = debtOf(user);
        if (debt == 0) return type(uint256).max;
        return _healthFactorStrict(user, debt);
    }

    /// @notice Additional USDG `user` could borrow right now (borrow power and HF >= 1 constraints, vault liquidity).
    function maxBorrowUsdg(address user) external view returns (uint256) {
        (uint256 bp, uint256 lv) = _conservativeValues(user);
        uint256 limit = bp < lv ? bp : lv;
        uint256 debtWad = totalDebtUsdWad(user);
        if (limit <= debtWad) return 0;
        uint256 headroom = (limit - debtWad) / USDG_TO_WAD;
        (bool ok, bytes memory data) = address(vault).staticcall(abi.encodeWithSignature("availableLiquidity()"));
        if (ok && data.length == 32) {
            uint256 avail = abi.decode(data, (uint256));
            if (avail < headroom) headroom = avail;
        }
        return headroom;
    }

    function accountTokensLength(address user) external view returns (uint256) {
        return _accountTokens[user].length;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _depositCollateral(address user, address token, uint256 amountRaw, bool viaPermit2) internal {
        if (amountRaw == 0) revert ZeroAmount();
        if (registry.isHardDenied(token)) revert IAssetRegistry.TokenHardDenied(token);
        IAssetRegistry.AssetConfig memory cfg = registry.getAssetConfig(token);
        if (!cfg.enabled) revert AssetNotEnabled(token);

        uint256 before = IERC20(token).balanceOf(address(this));
        if (viaPermit2) {
            // casting to 'uint160' is safe because depositCollateralWithPermit2 rejects amountRaw > type(uint160).max
            // forge-lint: disable-next-line(unsafe-typecast)
            permit2.transferFrom(user, address(this), uint160(amountRaw), token);
        } else {
            IERC20(token).safeTransferFrom(user, address(this), amountRaw);
        }
        uint256 received = IERC20(token).balanceOf(address(this)) - before;
        if (received == 0) revert ZeroAmount();

        uint256 newTotal = totalCollateralRaw[token] + received;
        if (newTotal > cfg.supplyCapRaw) revert SupplyCapExceeded(token, newTotal, cfg.supplyCapRaw);
        totalCollateralRaw[token] = newTotal;

        uint256 prev = collateralOf[user][token];
        if (prev == 0) {
            if (_accountTokens[user].length >= MAX_COLLATERAL_ASSETS) revert TooManyCollateralAssets();
            _accountTokens[user].push(token);
        }
        collateralOf[user][token] = prev + received;
        emit CollateralDeposited(user, token, received, prev + received);
    }

    function _decreaseCollateral(address user, address token, uint256 amountRaw) internal {
        uint256 newBal = collateralOf[user][token] - amountRaw;
        collateralOf[user][token] = newBal;
        totalCollateralRaw[token] -= amountRaw;
        if (newBal == 0) {
            address[] storage list = _accountTokens[user];
            uint256 n = list.length;
            for (uint256 i; i < n; ++i) {
                if (list[i] == token) {
                    list[i] = list[n - 1];
                    list.pop();
                    break;
                }
            }
        }
    }

    function _borrow(address user, uint256 usdgAmount, address to) internal {
        if (usdgAmount == 0) revert ZeroAmount();
        if (to == address(0)) revert ZeroAddress();
        vault.accrueInterest();
        uint256 idx = vault.borrowIndex();
        uint256 added = Math.mulDiv(usdgAmount, RAY, idx, Math.Rounding.Ceil);
        uint256 newScaled = scaledDebtOf[user] + added;
        scaledDebtOf[user] = newScaled;
        totalScaledDebt += added;

        _requireSolvent(user, _debtOf(user, idx));

        vault.borrowFor(to, usdgAmount);
        emit Borrowed(user, to, usdgAmount, added, newScaled, idx);
    }

    /// @dev Reduces scaled debt for a repayment of `amount` (<= debt). Full repayment clears the position;
    ///      partial repayment removes floor(amount * RAY / idx) scaled units (protocol-favorable).
    function _reduceDebt(address user, uint256 amount, uint256 debt, uint256 idx) internal returns (uint256 removed) {
        uint256 scaled = scaledDebtOf[user];
        if (amount >= debt) {
            removed = scaled;
        } else {
            removed = Math.mulDiv(amount, RAY, idx);
            if (removed > scaled) removed = scaled;
        }
        scaledDebtOf[user] = scaled - removed;
        totalScaledDebt -= removed;
    }

    function _writeOffBadDebt(address borrower, uint256 idx) internal returns (uint256 residual) {
        uint256 scaled = scaledDebtOf[borrower];
        residual = Math.mulDiv(scaled, idx, RAY, Math.Rounding.Ceil);
        scaledDebtOf[borrower] = 0;
        totalScaledDebt -= scaled;
        if (residual != 0) vault.realizeBadDebt(residual);
        emit BadDebtRealized(borrower, residual);
    }

    function _debtOf(address user, uint256 idx) internal view returns (uint256) {
        uint256 scaled = scaledDebtOf[user];
        if (scaled == 0) return 0;
        return Math.mulDiv(scaled, idx, RAY, Math.Rounding.Ceil);
    }

    function _valueWad(uint256 amountRaw, uint256 priceWad, uint8 decimals) internal pure returns (uint256) {
        return Math.mulDiv(amountRaw, priceWad, 10 ** uint256(decimals));
    }

    function _requireSolvent(address user, uint256 debtUsdg) internal view {
        uint256 debtWad = debtUsdg * USDG_TO_WAD;
        (uint256 bp, uint256 lv) = _conservativeValues(user);
        if (bp < debtWad) revert InsufficientBorrowPower(bp, debtWad);
        if (lv < debtWad) revert HealthFactorTooLow(Math.mulDiv(lv, WAD, debtWad));
    }

    /// @dev Conservative valuation: tokens whose price call reverts contribute 0.
    function _conservativeValues(address user) internal view returns (uint256 borrowPower, uint256 liqValue) {
        address[] storage list = _accountTokens[user];
        uint256 n = list.length;
        for (uint256 i; i < n; ++i) {
            address token = list[i];
            uint256 amt = collateralOf[user][token];
            IAssetRegistry.AssetConfig memory cfg = registry.getAssetConfig(token);
            try oracle.getBorrowPriceWad(token) returns (uint256 p) {
                borrowPower += Math.mulDiv(_valueWad(amt, p, cfg.decimals), cfg.ltvBps, BPS);
            } catch {}
            try oracle.getLiquidationPriceWad(token) returns (uint256 p) {
                liqValue += Math.mulDiv(_valueWad(amt, p, cfg.decimals), cfg.liqThresholdBps, BPS);
            } catch {}
        }
    }

    /// @dev Strict health factor: reverts if any collateral asset cannot be priced in liquidation mode.
    function _healthFactorStrict(address user, uint256 debtUsdg) internal view returns (uint256) {
        address[] storage list = _accountTokens[user];
        uint256 n = list.length;
        uint256 liqValue;
        for (uint256 i; i < n; ++i) {
            address token = list[i];
            IAssetRegistry.AssetConfig memory cfg = registry.getAssetConfig(token);
            uint256 p = oracle.getLiquidationPriceWad(token);
            liqValue += Math.mulDiv(_valueWad(collateralOf[user][token], p, cfg.decimals), cfg.liqThresholdBps, BPS);
        }
        return Math.mulDiv(liqValue, WAD, debtUsdg * USDG_TO_WAD);
    }

    function _computeSeize(uint256 repayUsdg, uint256 priceWad, uint8 decimals, uint16 liqBonusBps, uint256 balanceRaw)
        internal
        pure
        returns (uint256 actualRepay, uint256 seizedRaw)
    {
        if (priceWad == 0) return (0, 0);
        uint256 unit = 10 ** uint256(decimals);
        uint256 bonusFactor = BPS + liqBonusBps;
        // seizeUsdWad = repay * 1e12 * (BPS + bonus) / BPS ; seizeRaw = ceil(seizeUsdWad * unit / price)
        uint256 seizeUsdWad = Math.mulDiv(repayUsdg * USDG_TO_WAD, bonusFactor, BPS, Math.Rounding.Ceil);
        seizedRaw = Math.mulDiv(seizeUsdWad, unit, priceWad, Math.Rounding.Ceil);
        actualRepay = repayUsdg;
        if (seizedRaw > balanceRaw) {
            seizedRaw = balanceRaw;
            // Largest repay whose bonus-inclusive value fits within the whole balance (rounded down).
            uint256 balanceUsdWad = _valueWad(balanceRaw, priceWad, decimals);
            actualRepay = Math.mulDiv(balanceUsdWad, BPS, bonusFactor * USDG_TO_WAD);
        }
    }
}
