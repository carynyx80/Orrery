import { MULTICALL3, RBH_MAINNET } from "@orrery/shared";
import { createPublicClient, defineChain, fallback, http, type Chain, type PublicClient, type Transport } from "viem";

export const robinhoodChain: Chain = defineChain({
  id: RBH_MAINNET.id,
  name: RBH_MAINNET.name,
  nativeCurrency: RBH_MAINNET.nativeCurrency,
  rpcUrls: { default: { http: [RBH_MAINNET.rpcUrl] } },
  blockExplorers: { default: { name: "Blockscout", url: RBH_MAINNET.explorerUrl } },
  contracts: { multicall3: { address: MULTICALL3 } },
});

export interface RpcConfig {
  primaryUrl: string;
  fallbackUrl?: string | undefined;
}

/**
 * Primary + fallback HTTP transports. Each transport retries with viem's exponential
 * backoff; callers additionally wrap long-running jobs in `withRetry` (full jitter).
 */
export function createRbhClient(cfg: RpcConfig): PublicClient {
  const transports: Transport[] = [http(cfg.primaryUrl, { retryCount: 3, retryDelay: 250, timeout: 15_000 })];
  if (cfg.fallbackUrl) transports.push(http(cfg.fallbackUrl, { retryCount: 3, retryDelay: 250, timeout: 15_000 }));
  return createPublicClient({
    chain: robinhoodChain,
    transport: transports.length > 1 ? fallback(transports, { rank: false, retryCount: 2 }) : transports[0]!,
    batch: { multicall: true },
  }) as PublicClient;
}
