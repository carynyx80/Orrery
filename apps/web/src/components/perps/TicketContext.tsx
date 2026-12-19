"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export interface TicketPrefill {
  side: "buy" | "sell";
  size: string;
  reduceOnly?: boolean;
  /** Bumps on every prefill so the ticket re-applies identical values. */
  id: number;
}

interface TicketCtx {
  coin: string;
  setCoin: (c: string) => void;
  prefill: TicketPrefill | null;
  applyPrefill: (coin: string, p: Omit<TicketPrefill, "id">) => void;
  clickedPx: { px: string; id: number } | null;
  clickPx: (px: string) => void;
}

const Ctx = createContext<TicketCtx | null>(null);

/** Shares selected market + hedge/close prefills between the terminal panels. Seeds from ?coin=&side=&size= URL params. */
export function TicketProvider({ children, defaultCoin = "BTC" }: { children: ReactNode; defaultCoin?: string }) {
  const [coin, setCoinState] = useState(defaultCoin);
  const [prefill, setPrefill] = useState<TicketPrefill | null>(null);
  const [clickedPx, setClickedPx] = useState<{ px: string; id: number } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const c = q.get("coin");
    const side = q.get("side");
    const size = q.get("size");
    if (c) setCoinState(c);
    if (c && (side === "buy" || side === "sell") && size && /^\d*\.?\d+$/.test(size)) setPrefill({ side, size, id: Date.now() });
  }, []);

  const setCoin = useCallback((c: string) => {
    setCoinState(c);
    const url = new URL(window.location.href);
    url.searchParams.set("coin", c);
    url.searchParams.delete("side");
    url.searchParams.delete("size");
    window.history.replaceState(null, "", url.toString());
  }, []);

  const applyPrefill = useCallback(
    (c: string, p: Omit<TicketPrefill, "id">) => {
      setCoin(c);
      setPrefill({ ...p, id: Date.now() });
    },
    [setCoin],
  );

  const clickPx = useCallback((px: string) => setClickedPx({ px, id: Date.now() }), []);

  const value = useMemo(() => ({ coin, setCoin, prefill, applyPrefill, clickedPx, clickPx }), [coin, setCoin, prefill, applyPrefill, clickedPx, clickPx]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTicket(): TicketCtx | null {
  return useContext(Ctx);
}
