"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { hlWs, type HlSubscription, type WsStatus } from "@/lib/hyperliquid/wsClient";
import {
  fetchAllMarkets,
  fetchClearinghouse,
  fetchOpenOrders,
  fetchUserFills,
  fetchUserFees,
  type HlAssetCtx,
  type HlClearinghouseState,
  type HlFill,
  type HlOpenOrder,
} from "@/lib/hyperliquid/info";

export function useHlMarkets() {
  return useQuery({ queryKey: ["hl", "markets"], queryFn: fetchAllMarkets, refetchInterval: (q) => (q.state.status === "error" ? false : 20_000), retry: 1, retryOnMount: false, staleTime: 10_000 });
}

export function useWsStatus(): WsStatus {
  const [s, setS] = useState<WsStatus>("idle");
  useEffect(() => hlWs().onStatus(setS), []);
  return s;
}

/** Subscribes for the component lifetime; `key` must change whenever `sub` changes. */
export function useHlSubscription<T>(sub: HlSubscription | null, onData: (d: T) => void) {
  const cb = useRef(onData);
  cb.current = onData;
  const key = sub ? JSON.stringify(sub) : null;
  useEffect(() => {
    if (!sub) return;
    return hlWs().subscribe(sub, (d) => cb.current(d as T));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export interface BookLevel {
  px: string;
  sz: string;
  n: number;
}
export interface L2Book {
  coin: string;
  time: number;
  levels: [BookLevel[], BookLevel[]];
}

export function useL2Book(coin: string | null) {
  const [book, setBook] = useState<L2Book | null>(null);
  useEffect(() => setBook(null), [coin]);
  useHlSubscription<L2Book>(coin ? { type: "l2Book", coin } : null, setBook);
  return book;
}

export interface HlTrade {
  coin: string;
  side: "A" | "B";
  px: string;
  sz: string;
  time: number;
  hash: string;
  tid: number;
}

export function useTrades(coin: string | null, max = 60) {
  const [trades, setTrades] = useState<HlTrade[]>([]);
  useEffect(() => setTrades([]), [coin]);
  useHlSubscription<HlTrade[]>(coin ? { type: "trades", coin } : null, (d) => setTrades((prev) => [...d.slice().reverse(), ...prev].slice(0, max)));
  return trades;
}

export function useActiveAssetCtx(coin: string | null) {
  const [ctx, setCtx] = useState<HlAssetCtx | null>(null);
  useEffect(() => setCtx(null), [coin]);
  useHlSubscription<{ coin: string; ctx: HlAssetCtx }>(coin ? { type: "activeAssetCtx", coin } : null, (d) => setCtx(d.ctx));
  return ctx;
}

export interface HlUserData {
  clearinghouseState: HlClearinghouseState | null;
  openOrders: HlOpenOrder[];
  fills: HlFill[];
}

/**
 * Live user state: REST snapshot (clearinghouseState + frontendOpenOrders + userFills) refreshed by the
 * webData2 WebSocket stream for the main dex.
 */
export function useHlUser(user: string | undefined) {
  const q = useQuery({
    queryKey: ["hl", "user", user?.toLowerCase()],
    enabled: !!user,
    retry: 1,
    retryOnMount: false,
    refetchInterval: (q) => (q.state.status === "error" ? false : 30_000),
    queryFn: async (): Promise<HlUserData> => {
      const u = user as string;
      const [ch, oo, fills] = await Promise.all([fetchClearinghouse(u), fetchOpenOrders(u), fetchUserFills(u)]);
      return { clearinghouseState: ch, openOrders: oo, fills: fills.slice(0, 100) };
    },
  });
  const [live, setLive] = useState<Partial<HlUserData> | null>(null);
  useEffect(() => setLive(null), [user]);
  useHlSubscription<{ clearinghouseState?: HlClearinghouseState; openOrders?: HlOpenOrder[] }>(user ? { type: "webData2", user: user.toLowerCase() } : null, (d) =>
    setLive({ clearinghouseState: d.clearinghouseState ?? null, openOrders: d.openOrders ?? [] }),
  );
  const data: HlUserData | undefined = q.data
    ? { clearinghouseState: live?.clearinghouseState ?? q.data.clearinghouseState, openOrders: live?.openOrders ?? q.data.openOrders, fills: q.data.fills }
    : live?.clearinghouseState
      ? { clearinghouseState: live.clearinghouseState, openOrders: live.openOrders ?? [], fills: [] }
      : undefined;
  const refetch = useCallback(() => void q.refetch(), [q]);
  return { data, isLoading: q.isLoading && !live, isError: q.isError && !live, error: q.error, refetch };
}

export function useHlUserFees(user: string | undefined) {
  return useQuery({ queryKey: ["hl", "fees", user?.toLowerCase()], enabled: !!user, retry: 1, queryFn: () => fetchUserFees(user as string), staleTime: 300_000 });
}
