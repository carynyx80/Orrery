import type { OrreryContractName } from "@orrery/shared";
import { parseAbi, type Abi } from "viem";

/**
 * Event ABIs indexed from Orrery contracts on Robinhood Chain 4663.
 *
 * FINAL (taken verbatim from the spec):
 *   - feeBurnRouterEvents  (§7.3)
 *   - swapRouterEvents     (§6.1 — `referrer` is NOT indexed: the spec lists 4 indexed params,
 *                           which is invalid for a non-anonymous event; 3 indexed + referrer data)
 *   - vaultEvents          (standard ERC-4626 Deposit/Withdraw emitted by OZ ERC4626)
 *
 * PROVISIONAL (swap for the forge artifact ABIs in packages/contracts/out once final):
 *   - otcEvents, creditEvents, lpCreditEvents, fixedCreditEvents, rewardsDistributorEvents
 *
 * Projection handlers in ./handlers.ts are keyed by event name and read args by name, so
 * replacing an ABI only requires keeping (or remapping) the arg names used there.
 */

export const feeBurnRouterEvents = parseAbi([
  "event ProtocolFeeReceived(address indexed token, uint256 amount, uint8 indexed source, uint256 timestamp)",
  "event ExternalRevenueDeposited(address indexed depositor, uint256 usdgAmount, bytes32 indexed hlBatchRef, uint256 timestamp)",
  "event BuybackAndBurnExecuted(address indexed caller, uint256 usdgSpent, uint256 orryBurned, uint256 bountyUsdg, uint256 cumulativeOrryBurned, uint256 timestamp)",
]);

export const swapRouterEvents = parseAbi([
  "event OrrerySwap(address indexed trader, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut, uint256 feeAmount, address referrer)",
]);

export const vaultEvents = parseAbi([
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)",
]);

// ---------------------------------------------------------------- provisional ABIs below

export const otcEvents = parseAbi([
  "event OtcDealCreated(uint256 indexed dealId, address indexed maker, address indexed allowedTaker, address sellToken, uint256 totalSellAmount, uint256 minFillAmount, address buyToken, uint256 totalBuyAmount, uint64 expiry, uint64 cliffDuration, uint64 vestingDuration)",
  "event OtcDealFilled(uint256 indexed dealId, address indexed taker, address indexed referrer, uint256 fillSellAmount, uint256 buyAmountDue, uint256 protocolFee, uint256 remainingSellAmount)",
  "event OtcVestingCreated(uint256 indexed vestingId, uint256 indexed dealId, address indexed taker, address sellToken, uint256 totalAmount, uint64 startTime, uint64 cliffEnd, uint64 endTime)",
  "event OtcVestingClaimed(uint256 indexed vestingId, address indexed taker, uint256 amount, uint256 totalClaimed)",
  "event OtcDealCancelled(uint256 indexed dealId, address indexed maker, uint256 refundedSellAmount)",
]);

export const creditEvents = parseAbi([
  "event CollateralDeposited(address indexed user, address indexed token, uint256 amountRaw)",
  "event CollateralWithdrawn(address indexed user, address indexed token, uint256 amountRaw, address to)",
  "event Borrowed(address indexed user, uint256 usdgAmount, uint256 scaledDebtAdded, address to)",
  "event Repaid(address indexed payer, address indexed borrower, uint256 usdgAmount, uint256 scaledDebtRemoved)",
  "event Liquidated(address indexed liquidator, address indexed borrower, address indexed collateralToken, uint256 repaidUsdg, uint256 seizedRaw)",
  "event BadDebtRealized(address indexed borrower, uint256 residualDebt)",
]);

export const lpCreditEvents = parseAbi([
  "event LPCollateralLocked(address indexed owner, uint256 indexed tokenId, uint256 valueUsdWad)",
  "event LPCollateralUnlocked(address indexed owner, uint256 indexed tokenId)",
  "event Borrowed(address indexed user, uint256 usdgAmount, uint256 scaledDebtAdded, address to)",
  "event Repaid(address indexed payer, address indexed borrower, uint256 usdgAmount, uint256 scaledDebtRemoved)",
  "event LPLiquidated(address indexed liquidator, address indexed owner, uint256 indexed tokenId, uint256 repaidUsdg)",
]);

export const fixedCreditEvents = parseAbi([
  "event FixedLoanStarted(uint256 indexed loanId, address indexed lender, address indexed borrower, address collateralToken, uint256 collateralAmountRaw, uint256 principalUsdg, uint16 aprBps, uint64 maturity)",
  "event FixedLoanRepaid(uint256 indexed loanId, uint256 interestUsdg, uint256 protocolFee)",
  "event FixedLoanDefaultClaimed(uint256 indexed loanId, address indexed lender)",
]);

export const rewardsDistributorEvents = parseAbi([
  "event EpochRootPublished(uint256 indexed epochId, bytes32 merkleRoot, uint256 totalAllocation)",
  "event Claimed(uint256 indexed epochId, address indexed account, uint256 amount)",
]);

/** Contracts the indexer follows (§9.1) and the event ABI for each. */
export const INDEXED_CONTRACTS = {
  OrreryVault: vaultEvents,
  OrreryCredit: creditEvents,
  OrreryLPCredit: lpCreditEvents,
  OrreryFixedCredit: fixedCreditEvents,
  OrrerySwapRouter: swapRouterEvents,
  OrreryOTC: otcEvents,
  FeeBurnRouter: feeBurnRouterEvents,
  OrreryRewardsDistributor: rewardsDistributorEvents,
} as const satisfies Partial<Record<OrreryContractName, Abi>>;

export type IndexedContractName = keyof typeof INDEXED_CONTRACTS;
export const INDEXED_CONTRACT_NAMES = Object.keys(INDEXED_CONTRACTS) as IndexedContractName[];
