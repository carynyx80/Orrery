// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {PositionInfo, PositionInfoLibrary} from "@uniswap/v4-periphery/src/libraries/PositionInfoLibrary.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";

import {GuardedPause} from "../common/GuardedPause.sol";
import {IOrreryVault} from "../interfaces/IOrreryVault.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {IOrreryPriceOracle} from "../interfaces/IOrreryPriceOracle.sol";
import {IPositionManagerMinimal} from "../interfaces/uniswap/IPositionManagerMinimal.sol";

/// @title OrreryLPCredit
/// @notice Isolated USDG credit lines against Uniswap v4 LP NFTs custodied from the Robinhood Chain PositionManager.
/// @dev Valuation is flash-loan immune: the pool spot price (slot0) is never read. The position's liquidity and tick
///      range are priced at an oracle-derived sqrtPriceX96 built from OrreryPriceOracle USD prices of both currencies.
///      Debt is tracked per tokenId as RAY-scaled debt against the OrreryVault borrow index.
///      Non-upgradeable. The pause guardian can only block new locks and new borrows; repayments, unlocks, fee
///      claims, fee withdrawals and liquidations are never paused.
contract OrreryLPCredit is GuardedPause, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using EnumerableSet for EnumerableSet.UintSet;
    using PoolIdLibrary for PoolKey;
    using PositionInfoLibrary for PositionInfo;

    // ------------------------------------------------------------------------------------------------------------
    // Constants
    // ------------------------------------------------------------------------------------------------------------

    uint256 internal constant WAD = 1e18;
    uint256 internal constant RAY = 1e27;
    uint256 internal constant BPS = 10_000;

    /// @notice Minimum health factor required to collect LP fees while debt is outstanding.
    uint256 public constant CLAIM_FEES_MIN_HF_WAD = 1.05e18;
    /// @notice Health factor at/above which only a partial (close-factor) liquidation is allowed.
    uint256 public constant PARTIAL_LIQUIDATION_HF_WAD = 0.9e18;
    /// @notice Close factor for partial liquidations.
    uint256 public constant CLOSE_FACTOR_BPS = 5000;

    uint16 public constant MIN_LP_LTV_BPS = 1000;
    uint16 public constant MAX_LP_LTV_BPS = 7500;
    uint16 public constant MIN_LTV_TO_THRESHOLD_GAP_BPS = 500;
    uint16 public constant MAX_LP_LIQ_THRESHOLD_BPS = 8500;
    uint16 public constant MIN_LP_LIQ_BONUS_BPS = 100;
    uint16 public constant MAX_LP_LIQ_BONUS_BPS = 1000;

    // ------------------------------------------------------------------------------------------------------------
    // Immutables
    // ------------------------------------------------------------------------------------------------------------

    IPositionManagerMinimal public immutable positionManager;
    IOrreryVault public immutable vault;
    IAssetRegistry public immutable registry;
    IOrreryPriceOracle public immutable oracle;
    /// @notice Borrowed asset (the vault's underlying, USDG on 4663).
    address public immutable usdg;
    /// @notice 10**decimals of USDG.
    uint256 public immutable usdgUnit;
    /// @notice Debt below which a liquidation may always close 100% (dust), 100 USDG.
    uint256 public immutable minPartialLiquidationDebt;

    // ------------------------------------------------------------------------------------------------------------
    // Storage
    // ------------------------------------------------------------------------------------------------------------

    struct Position {
        address owner;
        uint256 scaledDebt;
    }

    struct PositionView {
        address owner;
        PoolId poolId;
        address currency0;
        address currency1;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        uint256 scaledDebt;
        uint256 debtUsdg;
    }

    struct LiquidationPlan {
        address owner;
        PoolKey key;
        uint128 liquidity;
        uint128 liquidityToRemove;
        uint256 debt;
        uint256 index;
        uint256 repaid;
    }

    uint16 public lpLtvBps = 6000;
    uint16 public lpLiqThresholdBps = 7200;
    uint16 public lpLiqBonusBps = 750;

    uint256 public totalScaledDebt;

    mapping(uint256 tokenId => Position) internal _positions;
    mapping(address owner => EnumerableSet.UintSet) internal _tokenIdsOf;
    mapping(PoolId poolId => bool) public isPoolAllowed;
    /// @notice LP fees collected on behalf of a borrower during liquidation, withdrawable via `withdrawFees`.
    mapping(address owner => mapping(address token => uint256)) public claimableFees;

    // ------------------------------------------------------------------------------------------------------------
    // Events & errors
    // ------------------------------------------------------------------------------------------------------------

    event PoolAllowed(
        PoolId indexed poolId,
        address indexed currency0,
        address indexed currency1,
        uint24 fee,
        int24 tickSpacing,
        address hooks
    );
    event PoolDisallowed(PoolId indexed poolId);
    event LpParamsUpdated(uint16 lpLtvBps, uint16 lpLiqThresholdBps, uint16 lpLiqBonusBps);
    event LPLocked(address indexed owner, uint256 indexed tokenId, PoolId indexed poolId, uint128 liquidity);
    event LPBorrowed(
        address indexed owner, uint256 indexed tokenId, address indexed to, uint256 usdgAmount, uint256 debtUsdg
    );
    event LPRepaid(address indexed payer, uint256 indexed tokenId, uint256 usdgAmount, uint256 remainingDebtUsdg);
    event LPUnlocked(address indexed owner, uint256 indexed tokenId);
    event LPFeesClaimed(
        address indexed owner, uint256 indexed tokenId, address indexed recipient, uint256 amount0, uint256 amount1
    );
    event LiquidationFeesCredited(address indexed owner, uint256 indexed tokenId, uint256 fees0, uint256 fees1);
    event FeesWithdrawn(address indexed owner, address indexed token, address indexed to, uint256 amount);
    event LPLiquidated(
        address indexed liquidator,
        address indexed owner,
        uint256 indexed tokenId,
        uint256 repaidUsdg,
        uint128 liquidityRemoved,
        uint256 amount0,
        uint256 amount1
    );
    event BadDebtRealized(address indexed owner, uint256 indexed tokenId, uint256 residualDebtUsdg);

    error ZeroAddress();
    error ZeroAmount();
    error PoolNotAllowed(PoolId poolId);
    error PoolCurrencyNotEligible(address currency);
    error PositionHasSubscriber(uint256 tokenId);
    error ZeroLiquidity(uint256 tokenId);
    error NotPositionOwner(uint256 tokenId, address caller);
    error PositionNotLocked(uint256 tokenId);
    error PositionAlreadyLocked(uint256 tokenId);
    error InsufficientBorrowPower(uint256 borrowPowerUsdWad, uint256 debtUsdWad);
    error HealthFactorTooLow(uint256 healthFactorWad, uint256 requiredWad);
    error PositionHealthy(uint256 healthFactorWad);
    error DebtOutstanding(uint256 debtUsdg);
    error SlippageExceeded(uint256 amount0, uint256 amount1, uint256 minAmount0, uint256 minAmount1);
    error InvalidLpParams();
    error InvalidAssetDecimals(address token);

    // ------------------------------------------------------------------------------------------------------------
    // Constructor
    // ------------------------------------------------------------------------------------------------------------

    /// @param owner_ OwnerTimelock (governance).
    /// @param guardian Pause guardian (may only pause new locks/borrows).
    /// @param positionManager_ Uniswap v4 PositionManager (0x58daec3116aae6D93017bAAea7749052E8a04fA7 on 4663).
    /// @param vault_ OrreryVault (must authorize this contract as a borrower).
    /// @param registry_ OrreryAssetRegistry.
    /// @param oracle_ OrreryPriceOracle.
    constructor(
        address owner_,
        address guardian,
        IPositionManagerMinimal positionManager_,
        IOrreryVault vault_,
        IAssetRegistry registry_,
        IOrreryPriceOracle oracle_
    ) Ownable(owner_) GuardedPause(guardian) {
        if (
            address(positionManager_) == address(0) || address(vault_) == address(0) || address(registry_) == address(0)
                || address(oracle_) == address(0)
        ) revert ZeroAddress();
        positionManager = positionManager_;
        vault = vault_;
        registry = registry_;
        oracle = oracle_;
        address asset = vault_.asset();
        usdg = asset;
        uint256 unit = 10 ** IERC20Metadata(asset).decimals();
        usdgUnit = unit;
        minPartialLiquidationDebt = 100 * unit;
        emit LpParamsUpdated(6000, 7200, 750);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Governance
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Allow-list a v4 pool. Both currencies must be ERC-20s enabled in the registry (and not hard-denied).
    function allowPool(PoolKey calldata key) external onlyOwner {
        _requireEligibleCurrency(Currency.unwrap(key.currency0));
        _requireEligibleCurrency(Currency.unwrap(key.currency1));
        PoolId poolId = key.toId();
        isPoolAllowed[poolId] = true;
        emit PoolAllowed(
            poolId,
            Currency.unwrap(key.currency0),
            Currency.unwrap(key.currency1),
            key.fee,
            key.tickSpacing,
            address(key.hooks)
        );
    }

    /// @notice Remove a pool from the allow-list. Blocks new locks and new borrows only; existing positions stay
    ///         valued, repayable, unlockable and liquidatable.
    function disallowPool(PoolId poolId) external onlyOwner {
        isPoolAllowed[poolId] = false;
        emit PoolDisallowed(poolId);
    }

    function setLpParams(uint16 ltvBps, uint16 liqThresholdBps, uint16 liqBonusBps) external onlyOwner {
        if (
            ltvBps < MIN_LP_LTV_BPS || ltvBps > MAX_LP_LTV_BPS || liqThresholdBps > MAX_LP_LIQ_THRESHOLD_BPS
                || liqThresholdBps < ltvBps + MIN_LTV_TO_THRESHOLD_GAP_BPS || liqBonusBps < MIN_LP_LIQ_BONUS_BPS
                || liqBonusBps > MAX_LP_LIQ_BONUS_BPS
        ) revert InvalidLpParams();
        lpLtvBps = ltvBps;
        lpLiqThresholdBps = liqThresholdBps;
        lpLiqBonusBps = liqBonusBps;
        emit LpParamsUpdated(ltvBps, liqThresholdBps, liqBonusBps);
    }

    // ------------------------------------------------------------------------------------------------------------
    // User actions
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Lock an LP NFT (caller must approve this contract on the PositionManager) and optionally borrow.
    /// @param tokenId PositionManager tokenId owned by the caller.
    /// @param borrowUsdg USDG to borrow immediately (0 = lock only).
    /// @param to Recipient of the borrowed USDG.
    function lockLPAndBorrow(uint256 tokenId, uint256 borrowUsdg, address to)
        external
        nonReentrant
        whenNewActivityAllowed
    {
        if (_positions[tokenId].owner != address(0)) revert PositionAlreadyLocked(tokenId);
        (PoolKey memory key, PositionInfo info) = positionManager.getPoolAndPositionInfo(tokenId);
        PoolId poolId = key.toId();
        if (!isPoolAllowed[poolId]) revert PoolNotAllowed(poolId);
        // A subscriber is notified (and can revert) on every liquidity change, which could block liquidations.
        if (info.hasSubscriber()) revert PositionHasSubscriber(tokenId);
        uint128 liquidity = positionManager.getPositionLiquidity(tokenId);
        if (liquidity == 0) revert ZeroLiquidity(tokenId);

        _positions[tokenId] = Position({owner: msg.sender, scaledDebt: 0});
        _tokenIdsOf[msg.sender].add(tokenId);
        // Reverts unless msg.sender owns the NFT and approved this contract.
        positionManager.transferFrom(msg.sender, address(this), tokenId);
        emit LPLocked(msg.sender, tokenId, poolId, liquidity);

        if (borrowUsdg > 0) _borrow(tokenId, borrowUsdg, to);
    }

    /// @notice Borrow additional USDG against an already locked position.
    function borrowMore(uint256 tokenId, uint256 borrowUsdg, address to) external nonReentrant whenNewActivityAllowed {
        _requireOwner(tokenId);
        if (borrowUsdg == 0) revert ZeroAmount();
        _borrow(tokenId, borrowUsdg, to);
    }

    /// @notice Repay debt of any locked position on behalf of its owner. Caller approves the VAULT for USDG.
    ///         Pass type(uint256).max to repay everything. Never paused.
    function repayLP(uint256 tokenId, uint256 repayUsdg) external nonReentrant returns (uint256 repaid) {
        if (_positions[tokenId].owner == address(0)) revert PositionNotLocked(tokenId);
        if (repayUsdg == 0) revert ZeroAmount();
        repaid = _repay(tokenId, msg.sender, repayUsdg);
    }

    /// @notice Repay (caller approves the VAULT for USDG) and return the NFT to its owner once debt is zero.
    ///         Pass type(uint256).max to repay everything. Never paused.
    function repayAndUnlockLP(uint256 tokenId, uint256 repayUsdg) external nonReentrant {
        address owner_ = _requireOwner(tokenId);
        if (repayUsdg > 0) _repay(tokenId, msg.sender, repayUsdg);
        Position storage p = _positions[tokenId];
        if (p.scaledDebt != 0) revert DebtOutstanding(_debtOf(p.scaledDebt, vault.currentBorrowIndex()));

        _tokenIdsOf[owner_].remove(tokenId);
        delete _positions[tokenId];
        positionManager.transferFrom(address(this), owner_, tokenId);
        emit LPUnlocked(owner_, tokenId);
    }

    /// @notice Collect accrued Uniswap v4 trading fees while the NFT stays locked. Requires HF >= 1.05 when indebted.
    function claimLPFees(uint256 tokenId, address recipient)
        external
        nonReentrant
        returns (uint256 amount0, uint256 amount1)
    {
        _requireOwner(tokenId);
        if (recipient == address(0)) revert ZeroAddress();
        (PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity) = _readPosition(tokenId);
        uint256 scaled = _positions[tokenId].scaledDebt;
        if (scaled != 0) {
            vault.accrueInterest();
            uint256 debt = _debtOf(scaled, vault.borrowIndex());
            (uint256 value,,,) = _valuation(key, tickLower, tickUpper, liquidity, true);
            uint256 hf = _healthFactor(value, debt, oracle.getLiquidationPriceWad(usdg));
            if (hf < CLAIM_FEES_MIN_HF_WAD) revert HealthFactorTooLow(hf, CLAIM_FEES_MIN_HF_WAD);
        }
        if (liquidity == 0) revert ZeroLiquidity(tokenId);
        (amount0, amount1) = _modifyAndTake(tokenId, key, 0, recipient);
        emit LPFeesClaimed(msg.sender, tokenId, recipient, amount0, amount1);
    }

    /// @notice Liquidate an unhealthy position (HF < 1). Liquidator approves the VAULT for USDG.
    /// @dev Removes liquidity proportional to repay * (1 + lpLiqBonusBps) at oracle valuation; the seized underlying
    ///      goes to the liquidator, the remaining liquidity stays locked for the borrower. Uncollected LP fees are
    ///      credited to the borrower (withdrawable via `withdrawFees`), not seized. Never paused.
    function liquidateLP(uint256 tokenId, uint256 repayUsdg, uint256 minAmount0, uint256 minAmount1)
        external
        nonReentrant
        returns (uint256 repaid, uint256 amount0, uint256 amount1)
    {
        LiquidationPlan memory plan = _planLiquidation(tokenId, repayUsdg);
        Position storage p = _positions[tokenId];
        repaid = plan.repaid;

        if (repaid > 0) {
            uint256 scaledBurn = repaid == plan.debt ? p.scaledDebt : Math.mulDiv(repaid, RAY, plan.index);
            p.scaledDebt -= scaledBurn;
            totalScaledDebt -= scaledBurn;
            vault.repayFrom(msg.sender, repaid);
        }

        if (plan.liquidity > 0) {
            // 1) Collect pending fees for the borrower so they are not swept into the seized amounts.
            _creditFeesToOwner(tokenId, plan.owner, plan.key);
            // 2) Remove the seized liquidity and forward the underlying to the liquidator.
            (amount0, amount1) = _modifyAndTake(tokenId, plan.key, plan.liquidityToRemove, address(this));
            if (amount0 < minAmount0 || amount1 < minAmount1) {
                revert SlippageExceeded(amount0, amount1, minAmount0, minAmount1);
            }
            if (amount0 > 0) IERC20(Currency.unwrap(plan.key.currency0)).safeTransfer(msg.sender, amount0);
            if (amount1 > 0) IERC20(Currency.unwrap(plan.key.currency1)).safeTransfer(msg.sender, amount1);
        } else if (minAmount0 > 0 || minAmount1 > 0) {
            revert SlippageExceeded(0, 0, minAmount0, minAmount1);
        }

        // 3) No collateral left but debt remains: write it off against vault lenders.
        if (plan.liquidityToRemove == plan.liquidity && p.scaledDebt > 0) {
            uint256 residual = _debtOf(p.scaledDebt, plan.index);
            totalScaledDebt -= p.scaledDebt;
            p.scaledDebt = 0;
            vault.realizeBadDebt(residual);
            emit BadDebtRealized(plan.owner, tokenId, residual);
        }

        emit LPLiquidated(msg.sender, plan.owner, tokenId, repaid, plan.liquidityToRemove, amount0, amount1);
    }

    /// @notice Withdraw LP fees that were credited to the caller during a liquidation of their position. Never paused.
    function withdrawFees(address token, address to) external nonReentrant returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();
        amount = claimableFees[msg.sender][token];
        if (amount == 0) revert ZeroAmount();
        claimableFees[msg.sender][token] = 0;
        IERC20(token).safeTransfer(to, amount);
        emit FeesWithdrawn(msg.sender, token, to, amount);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------------------------------------------

    function positionOf(uint256 tokenId) external view returns (PositionView memory v) {
        Position storage p = _positions[tokenId];
        v.owner = p.owner;
        v.scaledDebt = p.scaledDebt;
        if (p.owner == address(0)) return v;
        (PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity) = _readPosition(tokenId);
        v.poolId = key.toId();
        v.currency0 = Currency.unwrap(key.currency0);
        v.currency1 = Currency.unwrap(key.currency1);
        v.tickLower = tickLower;
        v.tickUpper = tickUpper;
        v.liquidity = liquidity;
        v.debtUsdg = _debtOf(p.scaledDebt, vault.currentBorrowIndex());
    }

    /// @notice Current debt in USDG (raw units), including interest accrued up to now.
    function debtOf(uint256 tokenId) external view returns (uint256) {
        return _debtOf(_positions[tokenId].scaledDebt, vault.currentBorrowIndex());
    }

    /// @notice Oracle (liquidation-mode) USD value of the position's liquidity, 18 decimals. Excludes unclaimed fees.
    function lpValueUsdWad(uint256 tokenId) external view returns (uint256 value) {
        (PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity) = _readPosition(tokenId);
        (value,,,) = _valuation(key, tickLower, tickUpper, liquidity, true);
    }

    /// @notice Full oracle valuation of any PositionManager tokenId (locked or not).
    /// @param liquidationMode true = OrreryPriceOracle liquidation prices, false = strict borrow prices.
    function positionValuation(uint256 tokenId, bool liquidationMode)
        external
        view
        returns (uint256 valueUsdWad, uint256 amount0, uint256 amount1, uint160 sqrtPriceX96)
    {
        (PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity) = _readPosition(tokenId);
        return _valuation(key, tickLower, tickUpper, liquidity, liquidationMode);
    }

    /// @notice Liquidation-mode health factor (WAD). type(uint256).max when there is no debt.
    function healthFactorWad(uint256 tokenId) external view returns (uint256) {
        uint256 debt = _debtOf(_positions[tokenId].scaledDebt, vault.currentBorrowIndex());
        if (debt == 0) return type(uint256).max;
        (PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity) = _readPosition(tokenId);
        (uint256 value,,,) = _valuation(key, tickLower, tickUpper, liquidity, true);
        return _healthFactor(value, debt, oracle.getLiquidationPriceWad(usdg));
    }

    /// @notice Remaining USDG that can be borrowed against the position under strict borrow prices.
    function availableToBorrow(uint256 tokenId) external view returns (uint256) {
        (PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity) = _readPosition(tokenId);
        (uint256 value,,,) = _valuation(key, tickLower, tickUpper, liquidity, false);
        uint256 powerUsd = Math.mulDiv(value, lpLtvBps, BPS);
        uint256 powerUsdg = Math.mulDiv(powerUsd, usdgUnit, oracle.getBorrowPriceWad(usdg));
        uint256 debt = _debtOf(_positions[tokenId].scaledDebt, vault.currentBorrowIndex());
        return powerUsdg > debt ? powerUsdg - debt : 0;
    }

    function tokenIdsOf(address owner_) external view returns (uint256[] memory) {
        return _tokenIdsOf[owner_].values();
    }

    /// @notice sqrtPriceX96 (amount1Raw per amount0Raw) implied by two 18-decimal USD prices per whole token.
    function oracleSqrtPriceX96(uint256 price0Wad, uint8 decimals0, uint256 price1Wad, uint8 decimals1)
        external
        pure
        returns (uint160)
    {
        return _oracleSqrtPriceX96(price0Wad, decimals0, price1Wad, decimals1);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------------------------------------------------

    /// @dev Accrues interest, checks HF < 1 and sizes the repay (close factor) and the liquidity to seize.
    function _planLiquidation(uint256 tokenId, uint256 repayUsdg) internal returns (LiquidationPlan memory plan) {
        plan.owner = _positions[tokenId].owner;
        if (plan.owner == address(0)) revert PositionNotLocked(tokenId);

        vault.accrueInterest();
        plan.index = vault.borrowIndex();
        plan.debt = _debtOf(_positions[tokenId].scaledDebt, plan.index);
        if (plan.debt == 0) revert PositionHealthy(type(uint256).max);

        int24 tickLower;
        int24 tickUpper;
        (plan.key, tickLower, tickUpper, plan.liquidity) = _readPosition(tokenId);
        (uint256 value,,,) = _valuation(plan.key, tickLower, tickUpper, plan.liquidity, true);
        uint256 usdgPrice = oracle.getLiquidationPriceWad(usdg);
        uint256 hf = _healthFactor(value, plan.debt, usdgPrice);
        if (hf >= WAD) revert PositionHealthy(hf);

        uint256 maxRepay = (hf >= PARTIAL_LIQUIDATION_HF_WAD && plan.debt >= minPartialLiquidationDebt)
            ? plan.debt * CLOSE_FACTOR_BPS / BPS
            : plan.debt;
        plan.repaid = repayUsdg < maxRepay ? repayUsdg : maxRepay;
        if (plan.repaid == 0) revert ZeroAmount();

        uint256 bonusFactor = BPS + lpLiqBonusBps;
        uint256 seizeUsd = Math.mulDiv(
            Math.mulDiv(plan.repaid, usdgPrice, usdgUnit, Math.Rounding.Ceil), bonusFactor, BPS, Math.Rounding.Ceil
        );
        if (seizeUsd >= value) {
            // Collateral cannot cover repay + bonus: the liquidator takes all liquidity and pays at most its value
            // net of the bonus; any residual debt is realized as bad debt.
            plan.liquidityToRemove = plan.liquidity;
            uint256 maxRepayForCollateral = Math.mulDiv(Math.mulDiv(value, BPS, bonusFactor), usdgUnit, usdgPrice);
            if (maxRepayForCollateral < plan.repaid) plan.repaid = maxRepayForCollateral;
        } else {
            plan.liquidityToRemove = uint128(Math.mulDiv(plan.liquidity, seizeUsd, value, Math.Rounding.Ceil));
        }
    }

    function _creditFeesToOwner(uint256 tokenId, address owner_, PoolKey memory key) internal {
        (uint256 fees0, uint256 fees1) = _modifyAndTake(tokenId, key, 0, address(this));
        if (fees0 == 0 && fees1 == 0) return;
        if (fees0 > 0) claimableFees[owner_][Currency.unwrap(key.currency0)] += fees0;
        if (fees1 > 0) claimableFees[owner_][Currency.unwrap(key.currency1)] += fees1;
        emit LiquidationFeesCredited(owner_, tokenId, fees0, fees1);
    }

    function _borrow(uint256 tokenId, uint256 amount, address to) internal {
        if (to == address(0)) revert ZeroAddress();
        uint256 powerUsd = _borrowPowerUsd(tokenId);

        vault.accrueInterest();
        uint256 index = vault.borrowIndex();
        Position storage p = _positions[tokenId];
        uint256 added = Math.mulDiv(amount, RAY, index, Math.Rounding.Ceil);
        uint256 newScaled = p.scaledDebt + added;
        uint256 newDebt = _debtOf(newScaled, index);
        uint256 debtUsd = Math.mulDiv(newDebt, oracle.getBorrowPriceWad(usdg), usdgUnit, Math.Rounding.Ceil);
        if (powerUsd < debtUsd) revert InsufficientBorrowPower(powerUsd, debtUsd);

        p.scaledDebt = newScaled;
        totalScaledDebt += added;
        vault.borrowFor(to, amount);
        emit LPBorrowed(p.owner, tokenId, to, amount, newDebt);
    }

    /// @dev Strict (borrow-mode) borrow power in USD WAD; requires the pool to still be allow-listed and both
    ///      currencies to still be enabled.
    function _borrowPowerUsd(uint256 tokenId) internal view returns (uint256) {
        (PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity) = _readPosition(tokenId);
        PoolId poolId = key.toId();
        if (!isPoolAllowed[poolId]) revert PoolNotAllowed(poolId);
        _requireEligibleCurrency(Currency.unwrap(key.currency0));
        _requireEligibleCurrency(Currency.unwrap(key.currency1));
        (uint256 value,,,) = _valuation(key, tickLower, tickUpper, liquidity, false);
        return Math.mulDiv(value, lpLtvBps, BPS);
    }

    function _repay(uint256 tokenId, address payer, uint256 amount) internal returns (uint256 repaid) {
        vault.accrueInterest();
        uint256 index = vault.borrowIndex();
        Position storage p = _positions[tokenId];
        uint256 debt = _debtOf(p.scaledDebt, index);
        if (debt == 0) return 0;
        repaid = amount < debt ? amount : debt;
        uint256 scaledBurn = repaid == debt ? p.scaledDebt : Math.mulDiv(repaid, RAY, index);
        p.scaledDebt -= scaledBurn;
        totalScaledDebt -= scaledBurn;
        vault.repayFrom(payer, repaid);
        emit LPRepaid(payer, tokenId, repaid, debt - repaid);
    }

    /// @dev DECREASE_LIQUIDITY(liquidity) + TAKE_PAIR(recipient); returns the amounts received by `recipient`.
    ///      With liquidity == 0 this collects only accrued fees.
    function _modifyAndTake(uint256 tokenId, PoolKey memory key, uint128 liquidity, address recipient)
        internal
        returns (uint256 amount0, uint256 amount1)
    {
        IERC20 t0 = IERC20(Currency.unwrap(key.currency0));
        IERC20 t1 = IERC20(Currency.unwrap(key.currency1));
        uint256 b0 = t0.balanceOf(recipient);
        uint256 b1 = t1.balanceOf(recipient);

        bytes memory actions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, uint256(liquidity), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1, recipient);
        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp);

        amount0 = t0.balanceOf(recipient) - b0;
        amount1 = t1.balanceOf(recipient) - b1;
    }

    function _readPosition(uint256 tokenId)
        internal
        view
        returns (PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity)
    {
        PositionInfo info;
        (key, info) = positionManager.getPoolAndPositionInfo(tokenId);
        tickLower = info.tickLower();
        tickUpper = info.tickUpper();
        liquidity = positionManager.getPositionLiquidity(tokenId);
    }

    function _valuation(PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity, bool liqMode)
        internal
        view
        returns (uint256 valueUsdWad, uint256 amount0, uint256 amount1, uint160 sqrtPriceX96)
    {
        (uint256 p0, uint8 d0) = _priceAndDecimals(Currency.unwrap(key.currency0), liqMode);
        (uint256 p1, uint8 d1) = _priceAndDecimals(Currency.unwrap(key.currency1), liqMode);
        sqrtPriceX96 = _oracleSqrtPriceX96(p0, d0, p1, d1);
        (amount0, amount1) = _amountsForLiquidity(sqrtPriceX96, tickLower, tickUpper, liquidity);
        valueUsdWad = Math.mulDiv(amount0, p0, 10 ** d0) + Math.mulDiv(amount1, p1, 10 ** d1);
    }

    function _priceAndDecimals(address token, bool liqMode) internal view returns (uint256 priceWad, uint8 d) {
        priceWad = liqMode ? oracle.getLiquidationPriceWad(token) : oracle.getBorrowPriceWad(token);
        d = _decimals(token);
    }

    function _decimals(address token) internal view returns (uint8 d) {
        d = registry.getAssetConfig(token).decimals;
        if (d == 0 || d > 36) revert InvalidAssetDecimals(token);
    }

    /// @dev Token amounts (rounded down) held by `liquidity` in [tickLower, tickUpper] at price `sqrtPriceX96`.
    function _amountsForLiquidity(uint160 sqrtPriceX96, int24 tickLower, int24 tickUpper, uint128 liquidity)
        internal
        pure
        returns (uint256 amount0, uint256 amount1)
    {
        uint160 sqrtPriceLowerX96 = TickMath.getSqrtPriceAtTick(tickLower);
        uint160 sqrtPriceUpperX96 = TickMath.getSqrtPriceAtTick(tickUpper);
        if (sqrtPriceX96 <= sqrtPriceLowerX96) {
            amount0 = SqrtPriceMath.getAmount0Delta(sqrtPriceLowerX96, sqrtPriceUpperX96, liquidity, false);
        } else if (sqrtPriceX96 < sqrtPriceUpperX96) {
            amount0 = SqrtPriceMath.getAmount0Delta(sqrtPriceX96, sqrtPriceUpperX96, liquidity, false);
            amount1 = SqrtPriceMath.getAmount1Delta(sqrtPriceLowerX96, sqrtPriceX96, liquidity, false);
        } else {
            amount1 = SqrtPriceMath.getAmount1Delta(sqrtPriceLowerX96, sqrtPriceUpperX96, liquidity, false);
        }
    }

    /// @dev price (token1 raw per token0 raw) = (p0 / 10^d0) / (p1 / 10^d1) = p0 * 10^d1 / (p1 * 10^d0);
    ///      sqrtPriceX96 = sqrt(price) * 2^96, clamped to the v4 [MIN_SQRT_PRICE, MAX_SQRT_PRICE) range.
    function _oracleSqrtPriceX96(uint256 p0, uint8 d0, uint256 p1, uint8 d1) internal pure returns (uint160) {
        uint256 num = p0 * 10 ** d1;
        uint256 den = p1 * 10 ** d0;
        uint256 ratio = num / den;
        uint256 sqrtP;
        if (ratio < (1 << 64)) {
            // ratio * 2^192 < 2^256
            sqrtP = Math.sqrt(FullMath.mulDiv(num, 1 << 192, den));
        } else if (ratio < (1 << 128)) {
            // ratio >= 2^64 keeps >= 64 bits of precision in sqrt(ratio * 2^64)
            sqrtP = Math.sqrt(FullMath.mulDiv(num, 1 << 64, den)) << 64;
        } else {
            return TickMath.MAX_SQRT_PRICE - 1;
        }
        if (sqrtP < TickMath.MIN_SQRT_PRICE) return TickMath.MIN_SQRT_PRICE;
        if (sqrtP >= TickMath.MAX_SQRT_PRICE) return TickMath.MAX_SQRT_PRICE - 1;
        // casting to 'uint160' is safe because sqrtP < MAX_SQRT_PRICE < 2^160 was checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint160(sqrtP);
    }

    function _healthFactor(uint256 valueUsdWad, uint256 debtUsdg, uint256 usdgPriceWad)
        internal
        view
        returns (uint256)
    {
        if (debtUsdg == 0) return type(uint256).max;
        uint256 debtUsd = Math.mulDiv(debtUsdg, usdgPriceWad, usdgUnit, Math.Rounding.Ceil);
        return Math.mulDiv(valueUsdWad, uint256(lpLiqThresholdBps) * WAD, debtUsd * BPS);
    }

    function _debtOf(uint256 scaledDebt, uint256 index) internal pure returns (uint256) {
        if (scaledDebt == 0) return 0;
        return Math.mulDiv(scaledDebt, index, RAY, Math.Rounding.Ceil);
    }

    function _requireOwner(uint256 tokenId) internal view returns (address owner_) {
        owner_ = _positions[tokenId].owner;
        if (owner_ == address(0)) revert PositionNotLocked(tokenId);
        if (owner_ != msg.sender) revert NotPositionOwner(tokenId, msg.sender);
    }

    function _requireEligibleCurrency(address currency) internal view {
        if (currency == address(0) || registry.isHardDenied(currency) || !registry.isEnabled(currency)) {
            revert PoolCurrencyNotEligible(currency);
        }
    }
}
