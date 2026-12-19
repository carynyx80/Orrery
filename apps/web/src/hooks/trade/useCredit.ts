"use client";

import { useReadContracts } from "wagmi";
import { orreryCreditAbi, orreryVaultAbi } from "@/lib/abis";
import { orreryAddress } from "@/lib/contracts";
import { activeChain } from "@/config/chains";
import type { Addr } from "@/lib/rbh/tokens";

export interface CreditPosition {
  tokens: readonly Addr[];
  amountsRaw: readonly bigint[];
  debtUsdg: bigint;
  healthFactorWad: bigint;
  borrowPowerUsdWad: bigint;
  totalDebtUsdWad: bigint;
}

/** Reads the user's OrreryCredit account (only once OrreryCredit is deployed). */
export function useCreditPosition(user: Addr | undefined) {
  const credit = orreryAddress("OrreryCredit");
  const enabled = !!credit && !!user;
  const base = { address: credit as Addr, abi: orreryCreditAbi, chainId: activeChain.id } as const;
  const q = useReadContracts({
    allowFailure: false,
    contracts: enabled
      ? [
          { ...base, functionName: "accountCollateral", args: [user as Addr] },
          { ...base, functionName: "debtOf", args: [user as Addr] },
          { ...base, functionName: "healthFactorWad", args: [user as Addr] },
          { ...base, functionName: "borrowPowerUsdWad", args: [user as Addr] },
          { ...base, functionName: "totalDebtUsdWad", args: [user as Addr] },
        ]
      : [],
    query: { enabled, refetchInterval: 20_000 },
  });
  const d = q.data as unknown as [readonly [readonly Addr[], readonly bigint[]], bigint, bigint, bigint, bigint] | undefined;
  const position: CreditPosition | undefined = d
    ? { tokens: d[0][0], amountsRaw: d[0][1], debtUsdg: d[1], healthFactorWad: d[2], borrowPowerUsdWad: d[3], totalDebtUsdWad: d[4] }
    : undefined;
  return { deployed: !!credit, credit, position, isLoading: q.isLoading && enabled, isError: q.isError, refetch: q.refetch };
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
