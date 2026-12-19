import { parseAbi } from "viem";

/** Robinhood Chain stock-token extension (ERC-8056) exposed by every verified RBH stock/ETF token. */
export const erc8056Abi = parseAbi([
  "function uiMultiplier() view returns (uint256)",
  "function oraclePaused() view returns (bool)",
]);
