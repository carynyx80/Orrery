import type { ChainService } from "../../src/chain/reads.js";
import type { UsdPricer } from "../../src/chain/pricer.js";
import type { ContractMap } from "../../src/chain/deployments.js";

/** Chain stub for HTTP tests: nothing deployed, head block fixed, no live reads. */
export function stubChain(contracts: ContractMap = {}): ChainService {
  return {
    contracts,
    headBlock: async () => 1_000n,
    chainlinkPrice: async () => {
      throw new Error("not available in tests");
    },
    stockState: async () => ({ uiMultiplierWad: 10n ** 18n, oraclePaused: false }),
    collateralMarkets: async () => [],
    vaultState: async () => null,
    burnRouterState: async () => null,
    creditAccount: async () => null,
    rewardsMaxEpochAllocation: async () => null,
  };
}

/** Values every token at a fixed USD price per whole token (6-decimal USD output). */
export function fixedPricer(pricesE6PerToken: Record<string, { priceE6: bigint; decimals: number }>): UsdPricer {
  return {
    async usdValueE6(token, amountRaw) {
      const p = pricesE6PerToken[token.toLowerCase()];
      if (!p) return null;
      return (amountRaw * p.priceE6) / 10n ** BigInt(p.decimals);
    },
  };
}

export const testConfig = {
  CORS_ORIGIN: ["https://www.orrery.fit", "https://orrery.fit"],
  LOG_LEVEL: "silent" as const,
  chainId: 4663 as const,
  HL_BUILDER_ADDRESS: "0x54d6a3c2ced47946cd7659c9adc28e6239370d16" as `0x${string}`,
};
