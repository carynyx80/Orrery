import type { PrismaClient } from "@prisma/client";
import type { PublicClient } from "viem";
import { createRbhClient } from "./chain/client.js";
import { loadContractMap, type ContractMap } from "./chain/deployments.js";
import { ChainlinkUsdPricer, type UsdPricer } from "./chain/pricer.js";
import { ViemChainService, type ChainService } from "./chain/reads.js";
import type { AppConfig } from "./config/env.js";

export interface Services {
  client: PublicClient;
  contracts: ContractMap;
  chain: ChainService;
  pricer: UsdPricer;
}

/** Wires the Robinhood Chain client (primary + fallback RPC), contract map and readers. */
export function createServices(config: AppConfig): Services {
  const client = createRbhClient({ primaryUrl: config.RBH_MAINNET_RPC_URL, fallbackUrl: config.RBH_MAINNET_RPC_FALLBACK_URL });
  const contracts = loadContractMap(config.chainId);
  const chain = new ViemChainService(client, contracts);
  return { client, contracts, chain, pricer: new ChainlinkUsdPricer(chain) };
}

export type { PrismaClient };
