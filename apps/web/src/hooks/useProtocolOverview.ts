"use client";

import { zeroAddress } from "viem";
import { useReadContract, useReadContracts } from "wagmi";
import { activeChain } from "@/config/chains";
import { useApi } from "@/hooks/useApi";
import { feeBurnRouterAbi } from "@/lib/abi/feeBurnRouter";
import { orreryVaultAbi } from "@/lib/abi/vault";
import { orreryAddress } from "@/lib/contracts";

/** Shape of GET /v1/markets/overview (spec §9.4). Raw amounts are decimal strings. */
export type MarketsOverview = {
  tvlUsdgRaw: string;
  totalBorrowsUsdgRaw: string;
  vaultSupplyApyBps: number;
  vaultBorrowApyBps: number;
  volume24h: { perpsUsd: number | string; swapUsd: number | string; otcUsd: number | string };
  cumulativeOrryBurnedRaw: string;
  pendingBurnUsdgRaw: string;
};

export type Metric<T> =
  | { status: "loading" }
  | { status: "live"; value: T; source: "api" | "chain" }
  | { status: "prelaunch"; reason: string }
  | { status: "unavailable"; reason: string }
  | { status: "error"; reason: string };

function toBig(v: string | number | undefined): bigint | undefined {
  if (v === undefined || v === null) return undefined;
  try {
    return BigInt(typeof v === "number" ? Math.round(v) : v.split(".")[0]!);
  } catch {
    return undefined;
  }
}

/**
 * Landing telemetry: Railway API first (when NEXT_PUBLIC_API_URL is set), then direct Robinhood Chain
 * reads (when contracts are deployed), else honest pre-launch states. Never fabricates a value.
 */
export function useProtocolOverview() {
  const api = useApi<MarketsOverview>("/v1/markets/overview", { refetchInterval: 30_000 });
  const vault = orreryAddress("OrreryVault");
  const router = orreryAddress("FeeBurnRouter");

  const vaultReads = useReadContracts({
    allowFailure: true,
    contracts: [
      { address: vault ?? zeroAddress, abi: orreryVaultAbi, functionName: "totalAssets", chainId: activeChain.id },
      { address: vault ?? zeroAddress, abi: orreryVaultAbi, functionName: "totalBorrows", chainId: activeChain.id },
    ],
    query: { enabled: !api.data && !!vault, refetchInterval: 30_000 },
  });
  const burnRead = useReadContract({
    address: router ?? zeroAddress,
    abi: feeBurnRouterAbi,
    functionName: "cumulativeOrryBurned",
    chainId: activeChain.id,
    query: { enabled: !api.data && !!router, refetchInterval: 30_000 },
  });

  const vaultTvl = vaultReads.data?.[0]?.result;
  const vaultBorrows = vaultReads.data?.[1]?.result;
  const burned = burnRead.data;
  const chain = {
    isPending: (!!vault && vaultReads.isPending) || (!!router && burnRead.isPending),
    refetch: async () => {
      if (vault) await vaultReads.refetch();
      if (router) await burnRead.refetch();
    },
  };

  const pick = (apiValue: bigint | undefined, chainValue: bigint | undefined, deployed: boolean, contract: string): Metric<bigint> => {
    if (api.data && apiValue !== undefined) return { status: "live", value: apiValue, source: "api" };
    if (api.loading) return { status: "loading" };
    if (deployed) {
      if (chain.isPending) return { status: "loading" };
      if (chainValue !== undefined) return { status: "live", value: chainValue, source: "chain" };
      return { status: "error", reason: `Could not read ${contract} from ${activeChain.name}.` };
    }
    return { status: "prelaunch", reason: `${contract} not deployed yet` };
  };

  const tvl = pick(toBig(api.data?.tvlUsdgRaw), vaultTvl, !!vault, "OrreryVault");
  const credit = pick(toBig(api.data?.totalBorrowsUsdgRaw), vaultBorrows, !!vault, "OrreryVault");
  const orryBurned = pick(toBig(api.data?.cumulativeOrryBurnedRaw), burned, !!router, "FeeBurnRouter");

  let volume: Metric<number>;
  if (api.data) {
    const v = api.data.volume24h;
    volume = { status: "live", value: Number(v.perpsUsd) + Number(v.swapUsd) + Number(v.otcUsd), source: "api" };
  } else if (api.loading) volume = { status: "loading" };
  else if (api.error) volume = { status: "error", reason: "Indexer API unreachable" };
  else volume = { status: "unavailable", reason: "Indexer API not connected" };

  return {
    tvl,
    credit,
    orryBurned,
    volume,
    apiConfigured: api.configured,
    apiError: api.error,
    refetch: () => {
      api.refetch();
      void chain.refetch();
    },
  };
}
