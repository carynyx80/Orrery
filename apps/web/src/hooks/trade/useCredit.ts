"use client";

import { useReadContracts } from "wagmi";
import { zeroAddress } from "viem";
import { orreryCreditAbi, orreryVaultAbi } from "@orrery/shared";
import { orreryAddress } from "@/lib/contracts";
import { activeChain } from "@/config/chains";
import type { Addr } from "@/lib/rbh/tokens";

export interface CreditPosition {
  tokens: readonly Addr[];
  amountsRaw: readonly bigint[];
  debtUsdg: bigint;
  /** type(uint256).max when there is no debt; undefined when the strict oracle read reverted (stale/paused feed). */
  healthFactorWad: bigint | undefined;
  borrowPowerUsdWad: bigint;
  totalDebtUsdWad: bigint;
  /** Additional USDG borrowable now (borrow power, HF >= 1 and vault liquidity); undefined if the oracle read reverted. */
  maxBorrowUsdg: bigint | undefined;
}

/** Reads the user's OrreryCredit account (only once OrreryCredit is deployed). */
export function useCreditPosition(user: Addr | undefined) {
  const credit = orreryAddress("OrreryCredit");
  const enabled = !!credit && !!user;
  const base = { address: credit, abi: orreryCreditAbi, chainId: activeChain.id } as const;
  const who = user ?? zeroAddress;
  const q = useReadContracts({
    contracts: [
      { ...base, functionName: "accountCollateral", args: [who] },
      { ...base, functionName: "debtOf", args: [who] },
      { ...base, functionName: "healthFactorWad", args: [who] },
      { ...base, functionName: "borrowPowerUsdWad", args: [who] },
      { ...base, functionName: "totalDebtUsdWad", args: [who] },
      { ...base, functionName: "maxBorrowUsdg", args: [who] },
    ],
    query: { enabled, refetchInterval: 20_000 },
  });
  const d = q.data;
  const ok = <T,>(r: { status: "success"; result: T } | { status: "failure" } | undefined): T | undefined => (r?.status === "success" ? r.result : undefined);
  const coll = ok(d?.[0]);
  const debt = ok(d?.[1]);
  const power = ok(d?.[3]);
  const debtWad = ok(d?.[4]);
  const position: CreditPosition | undefined =
    enabled && coll && debt !== undefined && power !== undefined && debtWad !== undefined
      ? { tokens: coll[0], amountsRaw: coll[1], debtUsdg: debt, healthFactorWad: ok(d?.[2]), borrowPowerUsdWad: power, totalDebtUsdWad: debtWad, maxBorrowUsdg: ok(d?.[5]) }
      : undefined;
  const coreFailed = !!d && (d[0].status === "failure" || d[1].status === "failure");
  return { deployed: !!credit, credit, position, isLoading: q.isLoading && enabled, isError: q.isError || coreFailed, refetch: q.refetch };
}

export interface VaultStats {
  totalAssets: bigint;
  totalSupply: bigint;
  utilizationWad: bigint;
  borrowRateRay: bigint;
  supplyRateRay: bigint;
  availableLiquidity: bigint;
  totalBorrows: bigint;
  userShares: bigint;
  userAssets: bigint;
}

export function useVaultStats(user: Addr | undefined) {
  const vault = orreryAddress("OrreryVault");
  const base = { address: vault as Addr, abi: orreryVaultAbi, chainId: activeChain.id } as const;
  const q = useReadContracts({
    allowFailure: false,
    contracts: vault
      ? [
          { ...base, functionName: "totalAssets" },
          { ...base, functionName: "totalSupply" },
          { ...base, functionName: "utilizationWad" },
          { ...base, functionName: "borrowRatePerYearRay" },
          { ...base, functionName: "supplyRatePerYearRay" },
          { ...base, functionName: "availableLiquidity" },
          { ...base, functionName: "totalBorrows" },
          { ...base, functionName: "balanceOf", args: [user ?? "0x0000000000000000000000000000000000000000"] },
          { ...base, functionName: "maxWithdraw", args: [user ?? "0x0000000000000000000000000000000000000000"] },
        ]
      : [],
    query: { enabled: !!vault, refetchInterval: 20_000 },
  });
  const d = q.data as unknown as bigint[] | undefined;
  const stats: VaultStats | undefined = d
    ? {
        totalAssets: d[0]!,
        totalSupply: d[1]!,
        utilizationWad: d[2]!,
        borrowRateRay: d[3]!,
        supplyRateRay: d[4]!,
        availableLiquidity: d[5]!,
        totalBorrows: d[6]!,
        userShares: user ? d[7]! : 0n,
        userAssets: user ? d[8]! : 0n,
      }
    : undefined;
  return { deployed: !!vault, vault, stats, isLoading: q.isLoading && !!vault, isError: q.isError, refetch: q.refetch };
}
