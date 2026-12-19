// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IFeeBurnRouter} from "../interfaces/IFeeBurnRouter.sol";
import {IOrreryPriceOracle} from "../interfaces/IOrreryPriceOracle.sol";
import {IOrryPriceReference} from "../interfaces/IOrryPriceReference.sol";
import {IOrryBuybackAdapter} from "../interfaces/IOrryBuybackAdapter.sol";
import {V4SwapExecutor} from "../trading/V4SwapExecutor.sol";

interface IBurnableToken {
    function burn(uint256 value) external;
}

/// @title FeeBurnRouter
/// @notice On-chain ledger of every Orrery revenue stream plus a permissionless USDG -> $ORRY buyback-and-burn with a
///         bounded caller bounty.
/// @dev Authorized fee sources MUST transfer and notify atomically within one transaction.
///      Accounting model: for every token the router keeps `accountedBalance[token]`, the amount it has attributed to
///      a revenue source. `notifyProtocolFee` (push model) only succeeds if the router's real balance covers the
///      previously accounted amount PLUS the newly notified amount, so a source can never claim more than it sent.
///
///      Sandwich guards:
///      - Buyback: Uniswap v4 pools have no built-in oracle, so the 30-minute TWAP is read from a governance-set
///        `IOrryPriceReference`. When a reference is set, `orryReceived >= max(minOrryOut, refExpected * (BPS -
///        maxBurnSlippageBps) / BPS)`. When no reference is set, the caller MUST supply a non-zero `minOrryOut`
///        which is enforced as the sole floor.
///      - Fee-token conversion: the expected USDG output is derived from `IOrreryPriceOracle` (Chainlink-backed,
///        staleness and issuer-pause checked), not from manipulable pool spot state; output must be at least
///        `max(minUsdgOut, oracleExpected * (BPS - maxConversionSlippageBps) / BPS)`.
contract FeeBurnRouter is IFeeBurnRouter, V4SwapExecutor, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_CALLER_BOUNTY_BPS = 100;
    uint256 public constant MIN_BURN_COOLDOWN = 300;
    uint256 public constant MAX_BURN_COOLDOWN = 86_400;
    uint256 public constant MIN_SLIPPAGE_BPS = 10;
    uint256 public constant MAX_SLIPPAGE_BPS = 1_000;
    /// @dev Whole-USDG bounds; multiplied by `usdgUnit` (10**usdgDecimals) at runtime.
    uint256 public constant MIN_BURN_THRESHOLD_WHOLE = 50;
    uint256 public constant MAX_BURN_THRESHOLD_WHOLE = 5_000;
    uint256 public constant MIN_MAX_BURN_PER_CALL_WHOLE = 100;
    uint256 public constant MAX_MAX_BURN_PER_CALL_WHOLE = 1_000_000;

    address public immutable usdg;
    uint256 public immutable usdgUnit;

    address public orry;
    IOrreryPriceOracle public priceOracle;
    IOrryPriceReference public orryPriceReference;
    /// @notice When set, buybacks route USDG -> $ORRY through this adapter instead of the default v4 USDG/$ORRY pool.
    IOrryBuybackAdapter public buybackAdapter;

    bool public burnEnabled;
    uint256 public minBurnThresholdUsdg;
    uint256 public minBurnCooldown;
    uint256 public maxBurnPerCallUsdg;
    uint256 public callerBountyBps;
    uint256 public maxBurnSlippageBps;
    uint256 public maxConversionSlippageBps;

    uint256 public lastBurnTimestamp;
    uint256 public cumulativeUsdgBurned;
    uint256 public cumulativeOrryBurned;
    uint256 public cumulativeBountiesPaidUsdg;
    uint256 public cumulativeExternalRevenueUsdg;
    uint256 public cumulativeUsdgFromConversions;

    mapping(address source => bool) public isFeeSource;
    mapping(address token => uint256) public accountedBalance;
    /// @notice USDG-denominated revenue per source (USDG fees, external deposits for PERPS_BUILDER).
    mapping(FeeSource source => uint256) public revenueBySource;
    /// @notice Raw token-unit revenue per source and token.
    mapping(FeeSource source => mapping(address token => uint256)) public revenueBySourceToken;
    mapping(address token => uint256) public cumulativeConvertedIn;
    /// @notice Optional per-call cap on the amount of a fee token converted (0 = convert the full balance).
    mapping(address token => uint256) public conversionCap;

    error ZeroAddress();
    error ZeroAmount();
    error UnauthorizedFeeSource(address caller);
    error FeeNotReceived(address token, uint256 notified, uint256 available);
    error BurnDisabled();
    error BelowBurnThreshold(uint256 pending, uint256 threshold);
    error BurnCooldownActive(uint256 nextAllowedTimestamp);
    error MinOrryOutRequired();
    error InsufficientOrryOut(uint256 received, uint256 required);
    error InvalidReferencePrice();
    error ParameterOutOfBounds();
    error OrryAlreadySet();
    error OrryNotSet();
    error BurnPoolNotSet();
    error PriceReferenceRequired();
    error OracleNotSet();
    error UnconvertibleToken(address token);
    error OraclePriceUnavailable(address token);
    error InsufficientUsdgOut(uint256 received, uint256 required);

    event FeeSourceSet(address indexed source, bool authorized);
    event OrryTokenSet(address indexed orry);
    event PriceOracleSet(address indexed oracle);
    event OrryPriceReferenceSet(address indexed priceReference);
    event BurnEnabled(uint24 fee, int24 tickSpacing, address hooks);
    event BurnDisabledByOwner();
    event BurnEnabledViaAdapter(address indexed adapter);
    error AdapterPulledWrongAmount(uint256 pulled, uint256 expected);
    event BurnParametersUpdated(
        uint256 minBurnThresholdUsdg,
        uint256 minBurnCooldown,
        uint256 maxBurnPerCallUsdg,
        uint256 callerBountyBps,
        uint256 maxBurnSlippageBps
    );
    event ConversionParametersUpdated(uint256 maxConversionSlippageBps);
    event ConversionCapSet(address indexed token, uint256 cap);
    event FeeTokenConverted(
        address indexed caller, address indexed token, uint256 amountIn, uint256 usdgOut, uint256 oracleMinUsdgOut
    );
    event AccruedOrryBurned(address indexed caller, uint256 orryBurned, uint256 cumulativeOrryBurned);
    event UnaccountedBalanceSynced(address indexed token, uint256 amount);

    constructor(IPoolManager poolManager_, address usdg_, address orry_, IOrreryPriceOracle oracle_, address owner_)
        V4SwapExecutor(poolManager_)
        Ownable(owner_)
    {
        if (address(poolManager_) == address(0) || usdg_ == address(0)) revert ZeroAddress();
        usdg = usdg_;
        usdgUnit = 10 ** IERC20Metadata(usdg_).decimals();
        if (orry_ != address(0)) {
            orry = orry_;
            emit OrryTokenSet(orry_);
        }
        if (address(oracle_) != address(0)) {
            priceOracle = oracle_;
            emit PriceOracleSet(address(oracle_));
        }
        minBurnThresholdUsdg = 250 * usdgUnit;
        minBurnCooldown = 3_600;
        maxBurnPerCallUsdg = 25_000 * usdgUnit;
        callerBountyBps = 50;
        maxBurnSlippageBps = 200;
        maxConversionSlippageBps = 300;
        emit BurnParametersUpdated(minBurnThresholdUsdg, minBurnCooldown, maxBurnPerCallUsdg, 50, 200);
        emit ConversionParametersUpdated(300);
    }

    // ------------------------------------------------------------------
    // Fee intake
    // ------------------------------------------------------------------

    /// @inheritdoc IFeeBurnRouter
    function notifyProtocolFee(address token, uint256 amount, FeeSource source) external nonReentrant {
        if (!isFeeSource[msg.sender]) revert UnauthorizedFeeSource(msg.sender);
        if (amount == 0) revert ZeroAmount();
        uint256 accounted = accountedBalance[token];
        uint256 balance = IERC20(token).balanceOf(address(this));
        uint256 available = balance > accounted ? balance - accounted : 0;
        if (available < amount) revert FeeNotReceived(token, amount, available);
        accountedBalance[token] = accounted + amount;
        revenueBySourceToken[source][token] += amount;
        if (token == usdg) revenueBySource[source] += amount;
        emit ProtocolFeeReceived(token, amount, source, block.timestamp);
    }

    /// @inheritdoc IFeeBurnRouter
    function depositExternalRevenue(uint256 usdgAmount, bytes32 hlBatchRef) external nonReentrant {
        if (usdgAmount == 0) revert ZeroAmount();
        uint256 before = IERC20(usdg).balanceOf(address(this));
        IERC20(usdg).safeTransferFrom(msg.sender, address(this), usdgAmount);
        uint256 received = IERC20(usdg).balanceOf(address(this)) - before;
        if (received == 0) revert ZeroAmount();
        accountedBalance[usdg] += received;
        revenueBySource[FeeSource.PERPS_BUILDER] += received;
        revenueBySourceToken[FeeSource.PERPS_BUILDER][usdg] += received;
        cumulativeExternalRevenueUsdg += received;
        emit ExternalRevenueDeposited(msg.sender, received, hlBatchRef, block.timestamp);
    }

    /// @notice Permissionless: brings tokens sent directly to the router (outside notify/deposit) into the ledger so
    ///         they become burnable / convertible. Not attributed to any FeeSource.
    function syncUnaccounted(address token) external nonReentrant returns (uint256 surplus) {
        uint256 accounted = accountedBalance[token];
        uint256 balance = IERC20(token).balanceOf(address(this));
        if (balance <= accounted) revert ZeroAmount();
        surplus = balance - accounted;
        accountedBalance[token] = balance;
        emit UnaccountedBalanceSynced(token, surplus);
    }

    // ------------------------------------------------------------------
    // Permissionless conversion & burn
    // ------------------------------------------------------------------

    /// @notice Converts the accounted balance of a non-USDG fee token into USDG through Uniswap v4.
    /// @param v4Path `abi.encode(IOrrerySwapRouter.Hop[])` ending in USDG, or empty for the governance default pool.
    function convertFeeTokenToUsdg(address token, uint256 minUsdgOut, bytes calldata v4Path)
        external
        nonReentrant
        returns (uint256 usdgOut)
    {
        if (token == usdg || token == orry || token == address(0)) revert UnconvertibleToken(token);
        IOrreryPriceOracle oracle = priceOracle;
        if (address(oracle) == address(0)) revert OracleNotSet();

        uint256 amountIn = accountedBalance[token];
        uint256 cap = conversionCap[token];
        if (cap != 0 && amountIn > cap) amountIn = cap;
        if (amountIn == 0) revert ZeroAmount();

        uint256 oracleMin = _oracleMinUsdgOut(oracle, token, amountIn);
        uint256 required = minUsdgOut > oracleMin ? minUsdgOut : oracleMin;

        (SwapStep[] memory steps,) = _buildSteps(token, usdg, v4Path);
        accountedBalance[token] -= amountIn;
        usdgOut = _swapExactInput(token, amountIn, usdg, steps);
        if (usdgOut < required) revert InsufficientUsdgOut(usdgOut, required);

        accountedBalance[usdg] += usdgOut;
        cumulativeUsdgFromConversions += usdgOut;
        cumulativeConvertedIn[token] += amountIn;
        emit FeeTokenConverted(msg.sender, token, amountIn, usdgOut, oracleMin);
    }

    /// @notice Permissionless buyback-and-burn of $ORRY with accumulated USDG; pays a bounded USDG caller bounty.
    function executeBuybackAndBurn(uint256 minOrryOut) external nonReentrant returns (uint256 orryBurned) {
        if (!burnEnabled) revert BurnDisabled();
        uint256 pending = accountedBalance[usdg];
        if (pending < minBurnThresholdUsdg) revert BelowBurnThreshold(pending, minBurnThresholdUsdg);
        uint256 nextAllowed = lastBurnTimestamp + minBurnCooldown;
        if (block.timestamp < nextAllowed) revert BurnCooldownActive(nextAllowed);

        uint256 usdgToProcess = pending > maxBurnPerCallUsdg ? maxBurnPerCallUsdg : pending;
        uint256 bountyUsdg = Math.mulDiv(usdgToProcess, callerBountyBps, BPS, Math.Rounding.Floor);
        uint256 usdgToSwap = usdgToProcess - bountyUsdg;
        uint256 requiredOrry = requiredOrryOut(usdgToSwap, minOrryOut);

        accountedBalance[usdg] = pending - usdgToProcess;
        lastBurnTimestamp = block.timestamp;

        if (bountyUsdg > 0) IERC20(usdg).safeTransfer(msg.sender, bountyUsdg);

        address orry_ = orry;
        IOrryBuybackAdapter adapter = buybackAdapter;
        if (address(adapter) != address(0)) {
            orryBurned = _buyViaAdapter(adapter, usdgToSwap, orry_);
        } else {
            SwapStep[] memory steps = _burnSteps(orry_);
            orryBurned = _swapExactInput(usdg, usdgToSwap, orry_, steps);
        }
        if (orryBurned < requiredOrry) revert InsufficientOrryOut(orryBurned, requiredOrry);

        IBurnableToken(orry_).burn(orryBurned);

        cumulativeUsdgBurned += usdgToSwap;
        cumulativeOrryBurned += orryBurned;
        cumulativeBountiesPaidUsdg += bountyUsdg;
        emit BuybackAndBurnExecuted(
            msg.sender, usdgToSwap, orryBurned, bountyUsdg, cumulativeOrryBurned, block.timestamp
        );
    }

    /// @notice Permissionless: burns $ORRY that was received as a protocol fee (e.g. OTC deals settled in $ORRY).
    function burnAccruedOrry() external nonReentrant returns (uint256 amount) {
        address orry_ = orry;
        if (orry_ == address(0)) revert OrryNotSet();
        amount = accountedBalance[orry_];
        if (amount == 0) revert ZeroAmount();
        accountedBalance[orry_] = 0;
        IBurnableToken(orry_).burn(amount);
        cumulativeOrryBurned += amount;
        emit AccruedOrryBurned(msg.sender, amount, cumulativeOrryBurned);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice USDG currently accounted and awaiting buyback-and-burn.
    function pendingUsdgForBurn() external view returns (uint256) {
        return accountedBalance[usdg];
    }

    /// @notice The $ORRY / USDG pool used for buybacks.
    function burnPoolKey() external view returns (PoolKey memory key, bool exists) {
        return getDefaultPool(usdg, orry);
    }

    /// @notice Minimum $ORRY a buyback of `usdgToSwap` must return given the caller's `minOrryOut`.
    function requiredOrryOut(uint256 usdgToSwap, uint256 minOrryOut) public view returns (uint256) {
        IOrryPriceReference ref = orryPriceReference;
        // A manipulation-resistant reference is mandatory: a caller-supplied minimum alone lets the caller
        // sandwich the buyback (pass minOrryOut = 1 and keep the price impact).
        if (address(ref) == address(0)) revert PriceReferenceRequired();
        uint256 orryPerUsdg = ref.orryPerUsdgWad();
        if (orryPerUsdg == 0) revert InvalidReferencePrice();
        uint256 expected = Math.mulDiv(usdgToSwap, orryPerUsdg, usdgUnit);
        uint256 floor = Math.mulDiv(expected, BPS - maxBurnSlippageBps, BPS);
        return minOrryOut > floor ? minOrryOut : floor;
    }

    /// @notice Bounty the next successful `executeBuybackAndBurn` would pay at the current pending balance.
    function previewBounty() external view returns (uint256 usdgToProcess, uint256 bountyUsdg) {
        uint256 pending = accountedBalance[usdg];
        usdgToProcess = pending > maxBurnPerCallUsdg ? maxBurnPerCallUsdg : pending;
        bountyUsdg = Math.mulDiv(usdgToProcess, callerBountyBps, BPS, Math.Rounding.Floor);
    }

    // ------------------------------------------------------------------
    // Governance
    // ------------------------------------------------------------------

    function setFeeSource(address source, bool authorized) external onlyOwner {
        if (source == address(0)) revert ZeroAddress();
        isFeeSource[source] = authorized;
        emit FeeSourceSet(source, authorized);
    }

    /// @notice One-time binding of the $ORRY token when it is deployed after this router.
    function setOrryToken(address orry_) external onlyOwner {
        if (orry != address(0)) revert OrryAlreadySet();
        if (orry_ == address(0) || orry_ == usdg) revert ZeroAddress();
        orry = orry_;
        emit OrryTokenSet(orry_);
    }

    function setPriceOracle(IOrreryPriceOracle oracle_) external onlyOwner {
        if (address(oracle_) == address(0)) revert ZeroAddress();
        priceOracle = oracle_;
        emit PriceOracleSet(address(oracle_));
    }

    /// @notice Sets (or clears with address(0)) the $ORRY / USDG time-weighted reference price.
    function setOrryPriceReference(IOrryPriceReference reference_) external onlyOwner {
        orryPriceReference = reference_;
        if (address(reference_) == address(0) && burnEnabled) {
            burnEnabled = false;
            emit BurnDisabledByOwner();
        }
        emit OrryPriceReferenceSet(address(reference_));
    }

    /// @notice Enables buyback-and-burn on the given $ORRY / USDG Uniswap v4 pool.
    function enableBurn(uint24 fee, int24 tickSpacing, address hooks) external onlyOwner {
        if (orry == address(0)) revert OrryNotSet();
        if (address(orryPriceReference) == address(0)) revert PriceReferenceRequired();
        _setDefaultPool(usdg, orry, fee, tickSpacing, hooks);
        burnEnabled = true;
        emit BurnEnabled(fee, tickSpacing, hooks);
    }

    /// @notice Enables buyback-and-burn through an adapter (for $ORRY that trades outside a USDG/$ORRY v4 pool).
    ///         Pass address(0) to clear the adapter and fall back to the default pool set by `enableBurn`.
    function setBuybackAdapter(IOrryBuybackAdapter adapter_) external onlyOwner {
        if (orry == address(0)) revert OrryNotSet();
        if (address(adapter_) != address(0) && address(orryPriceReference) == address(0)) {
            revert PriceReferenceRequired();
        }
        buybackAdapter = adapter_;
        if (address(adapter_) != address(0)) {
            burnEnabled = true;
        } else {
            (, bool exists) = getDefaultPool(usdg, orry);
            burnEnabled = exists && burnEnabled;
        }
        emit BurnEnabledViaAdapter(address(adapter_));
    }

    function disableBurn() external onlyOwner {
        burnEnabled = false;
        emit BurnDisabledByOwner();
    }

    function setBurnParameters(
        uint256 minBurnThresholdUsdg_,
        uint256 minBurnCooldown_,
        uint256 maxBurnPerCallUsdg_,
        uint256 callerBountyBps_,
        uint256 maxBurnSlippageBps_
    ) external onlyOwner {
        uint256 unit = usdgUnit;
        if (
            minBurnThresholdUsdg_ < MIN_BURN_THRESHOLD_WHOLE * unit
                || minBurnThresholdUsdg_ > MAX_BURN_THRESHOLD_WHOLE * unit
        ) revert ParameterOutOfBounds();
        if (minBurnCooldown_ < MIN_BURN_COOLDOWN || minBurnCooldown_ > MAX_BURN_COOLDOWN) {
            revert ParameterOutOfBounds();
        }
        if (
            maxBurnPerCallUsdg_ < MIN_MAX_BURN_PER_CALL_WHOLE * unit
                || maxBurnPerCallUsdg_ > MAX_MAX_BURN_PER_CALL_WHOLE * unit
                || maxBurnPerCallUsdg_ < minBurnThresholdUsdg_
        ) revert ParameterOutOfBounds();
        if (callerBountyBps_ > MAX_CALLER_BOUNTY_BPS) revert ParameterOutOfBounds();
        if (maxBurnSlippageBps_ < MIN_SLIPPAGE_BPS || maxBurnSlippageBps_ > MAX_SLIPPAGE_BPS) {
            revert ParameterOutOfBounds();
        }
        minBurnThresholdUsdg = minBurnThresholdUsdg_;
        minBurnCooldown = minBurnCooldown_;
        maxBurnPerCallUsdg = maxBurnPerCallUsdg_;
        callerBountyBps = callerBountyBps_;
        maxBurnSlippageBps = maxBurnSlippageBps_;
        emit BurnParametersUpdated(
            minBurnThresholdUsdg_, minBurnCooldown_, maxBurnPerCallUsdg_, callerBountyBps_, maxBurnSlippageBps_
        );
    }

    function setMaxConversionSlippageBps(uint256 bps) external onlyOwner {
        if (bps < MIN_SLIPPAGE_BPS || bps > MAX_SLIPPAGE_BPS) revert ParameterOutOfBounds();
        maxConversionSlippageBps = bps;
        emit ConversionParametersUpdated(bps);
    }

    /// @notice Default pool used by `convertFeeTokenToUsdg` when `v4Path` is empty.
    function setConversionPool(address token, uint24 fee, int24 tickSpacing, address hooks) external onlyOwner {
        if (token == usdg || token == orry) revert UnconvertibleToken(token);
        _setDefaultPool(token, usdg, fee, tickSpacing, hooks);
    }

    function setConversionCap(address token, uint256 cap) external onlyOwner {
        conversionCap[token] = cap;
        emit ConversionCapSet(token, cap);
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _buyViaAdapter(IOrryBuybackAdapter adapter, uint256 usdgIn, address orry_)
        internal
        returns (uint256 orryOut)
    {
        IERC20 usdgToken = IERC20(usdg);
        uint256 usdgBefore = usdgToken.balanceOf(address(this));
        uint256 orryBefore = IERC20(orry_).balanceOf(address(this));
        usdgToken.forceApprove(address(adapter), usdgIn);
        adapter.buyOrry(usdgIn);
        usdgToken.forceApprove(address(adapter), 0);
        uint256 pulled = usdgBefore - usdgToken.balanceOf(address(this));
        if (pulled != usdgIn) revert AdapterPulledWrongAmount(pulled, usdgIn);
        orryOut = IERC20(orry_).balanceOf(address(this)) - orryBefore;
    }

    function _burnSteps(address orry_) internal view returns (SwapStep[] memory steps) {
        (PoolKey memory key, bool exists) = getDefaultPool(usdg, orry_);
        if (!exists) revert BurnPoolNotSet();
        steps = new SwapStep[](1);
        steps[0] = SwapStep({key: key, zeroForOne: usdg < orry_, hookData: ""});
    }

    function _oracleMinUsdgOut(IOrreryPriceOracle oracle, address token, uint256 amountIn)
        internal
        view
        returns (uint256)
    {
        (uint256 tokenPrice, bool tokenStale, bool tokenPaused) = oracle.getDisplayPriceWad(token);
        if (tokenPrice == 0 || tokenStale || tokenPaused) revert OraclePriceUnavailable(token);
        (uint256 usdgPrice, bool usdgStale, bool usdgPaused) = oracle.getDisplayPriceWad(usdg);
        if (usdgPrice == 0 || usdgStale || usdgPaused) revert OraclePriceUnavailable(usdg);
        uint256 usdValueWad = Math.mulDiv(amountIn, tokenPrice, 10 ** IERC20Metadata(token).decimals());
        uint256 expectedUsdg = Math.mulDiv(usdValueWad, usdgUnit, usdgPrice);
        return Math.mulDiv(expectedUsdg, BPS - maxConversionSlippageBps, BPS);
    }
}
