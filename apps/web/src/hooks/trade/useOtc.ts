"use client";

import { useQuery } from "@tanstack/react-query";
import { usePublicClient } from "wagmi";
import { orreryOTCAbi as orreryOtcAbi } from "@orrery/shared";
import { orreryAddress } from "@/lib/contracts";
import { API_URL } from "@/config/env";
import { activeChain } from "@/config/chains";
import type { Addr } from "@/lib/rbh/tokens";

export interface OtcDeal {
  dealId: bigint;
  maker: Addr;
  allowedTaker: Addr;
  sellToken: Addr;
  totalSellAmount: bigint;
  remainingSellAmount: bigint;
  minFillAmount: bigint;
  buyToken: Addr;
  totalBuyAmount: bigint;
  expiry: bigint;
  cliffDuration: bigint;
  vestingDuration: bigint;
  cancelled: boolean;
}

export interface OtcVesting {
  vestingId: bigint;
  dealId: bigint;
  taker: Addr;
  sellToken: Addr;
  totalAmount: bigint;
  claimedAmount: bigint;
  startTime: bigint;
  cliffEnd: bigint;
  endTime: bigint;
  claimable: bigint;
}

export type OtcSource = "api" | "contract" | "none";

const MAX_DEALS = 200n;
const ZERO: Addr = "0x0000000000000000000000000000000000000000";

/** Normalizes an API deal payload (raw quantities serialized as decimal strings, §4.4). */
function fromApi(d: Record<string, unknown>): OtcDeal {
  const big = (k: string) => BigInt(String(d[k] ?? "0"));
  return {
    dealId: big("dealId"),
    maker: String(d.maker) as Addr,
    allowedTaker: (String(d.allowedTaker ?? ZERO) || ZERO) as Addr,
    sellToken: String(d.sellToken) as Addr,
    totalSellAmount: big("totalSellAmount"),
    remainingSellAmount: big("remainingSellAmount"),
    minFillAmount: big("minFillAmount"),
    buyToken: String(d.buyToken) as Addr,
    totalBuyAmount: big("totalBuyAmount"),
    expiry: big("expiry"),
    cliffDuration: big("cliffDuration"),
    vestingDuration: big("vestingDuration"),
    cancelled: Boolean(d.cancelled),
  };
}

function unwrapList(json: unknown): Record<string, unknown>[] {
  if (Array.isArray(json)) return json as Record<string, unknown>[];
  const o = json as Record<string, unknown>;
  const inner = (o.data ?? o.deals ?? o.items) as unknown;
  if (Array.isArray(inner)) return inner as Record<string, unknown>[];
  if (inner && typeof inner === "object" && Array.isArray((inner as Record<string, unknown>).deals)) return (inner as { deals: Record<string, unknown>[] }).deals;
  return [];
}

export function otcSource(): OtcSource {
  if (API_URL) return "api";
  if (orreryAddress("OrreryOTC")) return "contract";
  return "none";
}

/** Deals via the Railway API when configured, else directly from OrreryOTC (dealCount + getDeal). */
export function useOtcDeals() {
  const client = usePublicClient({ chainId: activeChain.id });
  const otc = orreryAddress("OrreryOTC");
  const source = otcSource();
  const q = useQuery({
    queryKey: ["otc", "deals", source],
    enabled: source !== "none",
    refetchInterval: 20_000,
    retry: 1,
    queryFn: async (): Promise<OtcDeal[]> => {
      if (source === "api") {
        const res = await fetch(`${API_URL}/v1/otc/deals?status=open&vestedOnly=false`);
        if (!res.ok) throw new Error(`OTC API responded ${res.status}`);
        return unwrapList(await res.json()).map(fromApi);
      }
      const count = await client!.readContract({ address: otc!, abi: orreryOtcAbi, functionName: "dealCount" });
      // Deal ids are 1-indexed: valid ids are 1..dealCount.
      const start = count > MAX_DEALS ? count - MAX_DEALS + 1n : 1n;
      const ids: bigint[] = [];
      for (let i = start; i <= count; i++) ids.push(i);
      const res = await client!.multicall({ contracts: ids.map((id) => ({ address: otc!, abi: orreryOtcAbi, functionName: "getDeal" as const, args: [id] as const })), allowFailure: true });
      return res.flatMap((r): OtcDeal[] => (r.status === "success" ? [r.result] : [])).reverse();
    },
  });
  return { ...q, source };
}

export function useOtcDeal(dealId: bigint | null) {
  const client = usePublicClient({ chainId: activeChain.id });
  const otc = orreryAddress("OrreryOTC");
  return useQuery({
    queryKey: ["otc", "deal", dealId?.toString(), !!otc],
    enabled: dealId !== null && (!!otc || !!API_URL),
    refetchInterval: 15_000,
    retry: 1,
    queryFn: async (): Promise<OtcDeal | null> => {
      if (otc) {
        // Ids are 1-indexed; getDeal reverts DealNotFound for 0 or > dealCount, so bound-check first.
        const count = await client!.readContract({ address: otc, abi: orreryOtcAbi, functionName: "dealCount" });
        if (dealId! === 0n || dealId! > count) return null;
        const d: OtcDeal = await client!.readContract({ address: otc, abi: orreryOtcAbi, functionName: "getDeal", args: [dealId!] });
        return d.maker === ZERO ? null : d;
      }
      const res = await fetch(`${API_URL}/v1/otc/deals/${dealId!.toString()}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`OTC API responded ${res.status}`);
      const json = (await res.json()) as Record<string, unknown>;
      const inner = (json.data ?? json.deal ?? json) as Record<string, unknown>;
      return fromApi((inner.deal as Record<string, unknown>) ?? inner);
    },
  });
}

export function useMyVesting(user: Addr | undefined) {
  const client = usePublicClient({ chainId: activeChain.id });
  const otc = orreryAddress("OrreryOTC");
  return useQuery({
    queryKey: ["otc", "vesting", user],
    enabled: !!otc && !!user,
    refetchInterval: 15_000,
    queryFn: async (): Promise<OtcVesting[]> => {
      const ids = await client!.readContract({ address: otc!, abi: orreryOtcAbi, functionName: "vestingIdsOf", args: [user!] });
      if (ids.length === 0) return [];
      const calls = ids.flatMap((id) => [
        { address: otc!, abi: orreryOtcAbi, functionName: "getVesting" as const, args: [id] as const },
        { address: otc!, abi: orreryOtcAbi, functionName: "claimable" as const, args: [id] as const },
      ]);
      const res = await client!.multicall({ contracts: calls, allowFailure: false });
      return ids.map((_, i) => ({ ...(res[i * 2] as unknown as Omit<OtcVesting, "claimable">), claimable: res[i * 2 + 1] as unknown as bigint }));
    },
  });
}
