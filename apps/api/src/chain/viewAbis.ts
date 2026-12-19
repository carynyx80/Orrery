import { parseAbi } from "viem";

/**
 * Read-only ABIs used for live on-chain reads.
 *
 * Third-party ABIs (Chainlink AggregatorV3, ERC-20, ERC-4626, Robinhood ERC-8056 stock tokens)
 * are standard interfaces. Orrery contract views are the public getters named in the spec
 * (§5.2, §5.3, §7.2, §7.3). The OrreryCredit view names are kept in their own export so they
 * can be replaced by the ABI from the final forge artifact (packages/contracts/out) with a
 * one-line change.
 */

export const chainlinkAggregatorAbi = parseAbi([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);

export const erc20Abi = parseAbi([
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
]);

/** Robinhood ERC-8056 stock-token extensions. */
export const erc8056Abi = parseAbi([
  "function uiMultiplier() view returns (uint256)",
  "function oraclePaused() view returns (bool)",
]);

/** §5.2 OrreryPriceOracle. */
export const priceOracleViewAbi = parseAbi([
  "function getDisplayPriceWad(address token) view returns (uint256 effectivePriceWad, bool isStale, bool isIssuerPaused)",
]);

/** §5.3 OrreryVault (ERC-4626 + public storage getters). */
export const vaultViewAbi = parseAbi([
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function totalBorrows() view returns (uint256)",
  "function reserveFactorBps() view returns (uint16)",
]);

/** §7.3 FeeBurnRouter public state. */
export const feeBurnRouterViewAbi = parseAbi([
  "function pendingUsdgForBurn() view returns (uint256)",
  "function minBurnThresholdUsdg() view returns (uint256)",
  "function minBurnCooldown() view returns (uint256)",
  "function maxBurnPerCallUsdg() view returns (uint256)",
  "function callerBountyBps() view returns (uint256)",
  "function lastBurnTimestamp() view returns (uint256)",
  "function burnEnabled() view returns (bool)",
  "function cumulativeOrryBurned() view returns (uint256)",
]);

/** §7.2 OrreryRewardsDistributor. */
export const rewardsDistributorViewAbi = parseAbi(["function maxEpochAllocation() view returns (uint256)"]);

/** §5.4 OrreryCredit account views — replace with the forge artifact ABI once final. */
export const creditViewAbi = parseAbi([
  "function collateralBalanceOf(address user, address token) view returns (uint256)",
  "function totalCollateral(address token) view returns (uint256)",
  "function scaledDebtOf(address user) view returns (uint256)",
  "function debtOf(address user) view returns (uint256)",
  "function healthFactorWad(address user) view returns (uint256)",
]);
