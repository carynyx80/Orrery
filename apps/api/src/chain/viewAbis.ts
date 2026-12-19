import { parseAbi } from "viem";

/**
 * Read-only ABIs for third-party contracts (Chainlink AggregatorV3, ERC-20, Robinhood ERC-8056
 * stock tokens). Orrery contract reads use the generated Foundry artifact ABIs exported by
 * @orrery/shared (orreryPriceOracleAbi, orreryVaultAbi, orreryCreditAbi, ...).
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
