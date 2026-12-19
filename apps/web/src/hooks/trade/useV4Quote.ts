"use client";

import { useQuery } from "@tanstack/react-query";
import { usePublicClient } from "wagmi";
import { encodeAbiParameters, keccak256, zeroAddress } from "viem";
import { UNISWAP_V4 } from "@orrery/shared";
import { stateViewAbi, v4QuoterAbi } from "@/lib/abis";
import { activeChain } from "@/config/chains";
import type { Addr } from "@/lib/rbh/tokens";

/** Standard v4 fee tier / tick spacing pairs with no hooks — the default pool keys. */
export const DEFAULT_POOL_TIERS: ReadonlyArray<{ fee: number; tickSpacing: number }> = [
  { fee: 100, tickSpacing: 1 },
  { fee: 500, tickSpacing: 10 },
  { fee: 3000, tickSpacing: 60 },
  { fee: 10000, tickSpacing: 200 },
];

export interface PoolKey {
  currency0: Addr;
  currency1: Addr;
  fee: number;
  tickSpacing: number;
  hooks: Addr;
}

export interface V4Quote {
  amountOut: bigint;
  gasEstimate: bigint;
  poolKey: PoolKey;
  zeroForOne: boolean;
  /** Price impact in basis points vs the pool's current sqrtPriceX96 (after LP fee), or null if unavailable. */
  priceImpactBps: number | null;
}

export function poolId(k: PoolKey): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks],
    ),
  );
}

const Q192 = 2n ** 192n;

export function useV4Quote(tokenIn: Addr | undefined, tokenOut: Addr | undefined, amountIn: bigint | null) {
  const client = usePublicClient({ chainId: activeChain.id });
  return useQuery({
    queryKey: ["v4quote", tokenIn, tokenOut, amountIn?.toString()],
    enabled: !!client && !!tokenIn && !!tokenOut && !!amountIn && amountIn > 0n && tokenIn !== tokenOut,
    refetchInterval: 15_000,
    retry: 1,
    queryFn: async (): Promise<V4Quote | null> => {
      const a = tokenIn as Addr;
      const b = tokenOut as Addr;
      const zeroForOne = a.toLowerCase() < b.toLowerCase();
      const [c0, c1] = zeroForOne ? [a, b] : [b, a];
      const results = await Promise.all(
        DEFAULT_POOL_TIERS.map(async ({ fee, tickSpacing }) => {
          const poolKey: PoolKey = { currency0: c0, currency1: c1, fee, tickSpacing, hooks: zeroAddress };
          try {
            const { result } = await client!.simulateContract({
              address: UNISWAP_V4.v4Quoter,
              abi: v4QuoterAbi,
              functionName: "quoteExactInputSingle",
              args: [{ poolKey, zeroForOne, exactAmount: amountIn as bigint, hookData: "0x" }],
            });
            return { poolKey, amountOut: result[0], gasEstimate: result[1] };
          } catch {
            return null;
          }
        }),
      );
      const best = results.reduce<(typeof results)[number]>((m, r) => (r && (!m || r.amountOut > m.amountOut) ? r : m), null);
      if (!best || best.amountOut === 0n) return null;
      let priceImpactBps: number | null = null;
      try {
        const [sqrtP, , , lpFee] = await client!.readContract({ address: UNISWAP_V4.stateView as Addr, abi: stateViewAbi, functionName: "getSlot0", args: [poolId(best.poolKey)] });
        if (sqrtP > 0n) {
          const p2 = sqrtP * sqrtP;
          const afterFee = ((amountIn as bigint) * (1_000_000n - BigInt(lpFee))) / 1_000_000n;
          const ideal = zeroForOne ? (afterFee * p2) / Q192 : (afterFee * Q192) / p2;
          if (ideal > 0n) priceImpactBps = Number(((ideal - best.amountOut) * 10_000n) / ideal);
        }
      } catch {
        priceImpactBps = null;
      }
      return { ...best, zeroForOne, priceImpactBps };
    },
  });
}
