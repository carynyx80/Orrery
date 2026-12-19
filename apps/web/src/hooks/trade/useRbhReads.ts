"use client";

import { useMemo } from "react";
import { useReadContracts } from "wagmi";
import { TOKENS, FEEDS, type RbhToken } from "@orrery/shared";
import { erc20Abi, erc8056Abi, aggregatorV3Abi } from "@/lib/abis";
import { activeChain } from "@/config/chains";
import { chainlinkToWad, WAD } from "@/lib/rbh/math";
import type { Addr } from "@/lib/rbh/tokens";

export interface TokenBalance {
  token: RbhToken;
  raw: bigint;
  /** 1e18 for non-stock tokens; live ERC-8056 uiMultiplier for stock tokens. */
  multWad: bigint;
  oraclePaused: boolean;
}

/** One Multicall3 batch: balanceOf for every verified token + uiMultiplier/oraclePaused for every stock token. */
export function useRbhBalances(owner: Addr | undefined) {
  const contracts = useMemo(() => {
    if (!owner) return [];
    return TOKENS.flatMap((t) => {
      const base = [{ address: t.address, abi: erc20Abi, functionName: "balanceOf" as const, args: [owner] as const, chainId: activeChain.id }];
      if (!t.isStock) return base;
      return [
        ...base,
        { address: t.address, abi: erc8056Abi, functionName: "uiMultiplier" as const, chainId: activeChain.id },
        { address: t.address, abi: erc8056Abi, functionName: "oraclePaused" as const, chainId: activeChain.id },
      ];
    });
  }, [owner]);

  const q = useReadContracts({ contracts, allowFailure: true, query: { enabled: !!owner, refetchInterval: 30_000 } });

  const balances = useMemo<TokenBalance[] | undefined>(() => {
    if (!q.data) return undefined;
    let i = 0;
    return TOKENS.map((t) => {
      const bal = q.data[i++];
      let multWad = WAD;
      let paused = false;
      if (t.isStock) {
        const m = q.data[i++];
        const p = q.data[i++];
        if (m?.status === "success") multWad = m.result as bigint;
        if (p?.status === "success") paused = p.result as boolean;
      }
      return { token: t, raw: bal?.status === "success" ? (bal.result as bigint) : 0n, multWad, oraclePaused: paused };
    });
  }, [q.data]);

  return { balances, isLoading: q.isLoading, isError: q.isError, error: q.error, refetch: q.refetch };
}

export interface StockStatus {
  token: RbhToken;
  multWad: bigint | null;
  oraclePaused: boolean | null;
}

/** Live ERC-8056 status for every verified stock token (no wallet needed). */
export function useStockStatus() {
  const stocks = TOKENS.filter((t) => t.isStock);
  const contracts = useMemo(
    () =>
      stocks.flatMap((t) => [
        { address: t.address, abi: erc8056Abi, functionName: "uiMultiplier" as const, chainId: activeChain.id },
        { address: t.address, abi: erc8056Abi, functionName: "oraclePaused" as const, chainId: activeChain.id },
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const q = useReadContracts({ contracts, allowFailure: true, query: { refetchInterval: 60_000 } });
  const statuses = useMemo<StockStatus[] | undefined>(() => {
    if (!q.data) return undefined;
    return stocks.map((t, i) => {
      const m = q.data[i * 2];
      const p = q.data[i * 2 + 1];
      return {
        token: t,
        multWad: m?.status === "success" ? (m.result as bigint) : null,
        oraclePaused: p?.status === "success" ? (p.result as boolean) : null,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  return { statuses, isLoading: q.isLoading, isError: q.isError, refetch: q.refetch };
}

export interface FeedPrice {
  asset: string;
  description: string;
  priceWad: bigint;
  updatedAt: number;
}

/** Live Chainlink latestRoundData for every verified feed (8 decimals -> WAD). */
export function useChainlinkPrices() {
  const contracts = useMemo(
    () => FEEDS.map((f) => ({ address: f.proxy, abi: aggregatorV3Abi, functionName: "latestRoundData" as const, chainId: activeChain.id })),
    [],
  );
  const q = useReadContracts({ contracts, allowFailure: true, query: { refetchInterval: 30_000 } });
  const prices = useMemo<Record<string, FeedPrice> | undefined>(() => {
    if (!q.data) return undefined;
    const out: Record<string, FeedPrice> = {};
    FEEDS.forEach((f, i) => {
      const r = q.data[i];
      if (r?.status !== "success") return;
      const [, answer, , updatedAt] = r.result as readonly [bigint, bigint, bigint, bigint, bigint];
      if (answer <= 0n) return;
      out[f.asset] = { asset: f.asset, description: f.description, priceWad: chainlinkToWad(answer, f.decimals), updatedAt: Number(updatedAt) };
    });
    return out;
  }, [q.data]);
  return { prices, isLoading: q.isLoading, isError: q.isError, refetch: q.refetch };
}
