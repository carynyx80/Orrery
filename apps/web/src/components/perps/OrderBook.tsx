"use client";

import { useL2Book, useTrades, useWsStatus } from "@/hooks/trade/useHyperliquid";
import { hlWs } from "@/lib/hyperliquid/wsClient";
import { dec, div, fmt, fromInt, mul } from "@/lib/hyperliquid/decimal";
import { Button, Skeleton } from "@/components/ui";
import { useTicket } from "./TicketContext";

const DEPTH = 11;

function WsProblem({ what }: { what: string }) {
  const status = useWsStatus();
  if (status === "open" || status === "connecting" || status === "idle") return null;
  return (
    <div role="alert" className="m-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-xs text-warning">
      {what} stream {status === "reconnecting" ? "reconnecting to Hyperliquid…" : "disconnected."}
      <Button variant="ghost" className="ml-2 min-h-0 px-2 py-1 text-xs" onClick={() => hlWs().reconnect()}>
        Reconnect
      </Button>
    </div>
  );
}

export function OrderBook({ coin, pxDecimals, szDecimals }: { coin: string; pxDecimals: number; szDecimals: number }) {
  const book = useL2Book(coin);
  const ticket = useTicket();
  if (!book) {
    return (
      <div className="p-3" aria-busy="true">
        <WsProblem what="Order book" />
        {Array.from({ length: 14 }).map((_, i) => (
          <Skeleton key={i} className="mb-1.5 h-4 w-full" />
        ))}
      </div>
    );
  }
  const [bidsRaw, asksRaw] = book.levels;
  const bids = bidsRaw.slice(0, DEPTH);
  const asks = asksRaw.slice(0, DEPTH);
  const cum = (lv: typeof bids) => {
    let acc = 0n;
    return lv.map((l) => (acc += dec(l.sz) ?? 0n));
  };
  const bidCum = cum(bids);
  const askCum = cum(asks);
  const max = [...bidCum, ...askCum].reduce((m, v) => (v > m ? v : m), 1n);
  const bestBid = dec(bids[0]?.px);
  const bestAsk = dec(asks[0]?.px);
  const spread = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
  const spreadPct = spread !== null && bestAsk ? mul(div(spread, bestAsk), fromInt(100)) : null;

  const row = (l: { px: string; sz: string }, c: bigint, side: "bid" | "ask") => {
    const pct = Number((c * 100n) / max);
    return (
      <button
        key={`${side}-${l.px}`}
        type="button"
        onClick={() => ticket?.clickPx(l.px)}
        className="font-mono-num relative grid w-full grid-cols-3 px-3 py-[3px] text-right text-xs hover:bg-surface-2"
        aria-label={`${side === "bid" ? "Bid" : "Ask"} ${l.px}, size ${l.sz}. Use price in ticket.`}
      >
        <span aria-hidden className={`absolute inset-y-0 right-0 ${side === "bid" ? "bg-positive/10" : "bg-negative/10"}`} style={{ width: `${pct}%` }} />
        <span className={`relative text-left ${side === "bid" ? "text-positive" : "text-negative"}`}>{fmt(dec(l.px), pxDecimals)}</span>
        <span className="relative text-fg">{fmt(dec(l.sz), szDecimals)}</span>
        <span className="relative text-muted">{fmt(c, szDecimals)}</span>
      </button>
    );
  };

  return (
    <div>
      <WsProblem what="Order book" />
      <div className="grid grid-cols-3 px-3 py-1.5 text-right text-[10px] uppercase tracking-wider text-muted">
        <span className="text-left">Price</span>
        <span>Size</span>
        <span>Total</span>
      </div>
      <div className="flex flex-col-reverse">{asks.map((l, i) => row(l, askCum[i] ?? 0n, "ask"))}</div>
      <div className="font-mono-num flex justify-between border-y border-border bg-bg px-3 py-1.5 text-xs text-muted">
        <span>Spread</span>
        <span>
          {spread !== null ? fmt(spread, pxDecimals) : "—"} {spreadPct !== null && `(${fmt(spreadPct, 3)}%)`}
        </span>
      </div>
      <div>{bids.map((l, i) => row(l, bidCum[i] ?? 0n, "bid"))}</div>
    </div>
  );
}

export function TradeTape({ coin, pxDecimals, szDecimals }: { coin: string; pxDecimals: number; szDecimals: number }) {
  const trades = useTrades(coin);
  return (
    <div>
      <WsProblem what="Trades" />
      <div className="grid grid-cols-3 px-3 py-1.5 text-right text-[10px] uppercase tracking-wider text-muted">
        <span className="text-left">Price</span>
        <span>Size</span>
        <span>Time</span>
      </div>
      {trades.length === 0 ? (
        <div className="px-3 py-6 text-center text-xs text-muted">Waiting for {coin} trades…</div>
      ) : (
        <ul aria-label={`${coin} recent trades`} aria-live="off" className="max-h-[320px] overflow-y-auto">
          {trades.map((t) => (
            <li key={`${t.tid}-${t.hash}`} className="font-mono-num grid grid-cols-3 px-3 py-[3px] text-right text-xs">
              <span className={`text-left ${t.side === "B" ? "text-positive" : "text-negative"}`}>{fmt(dec(t.px), pxDecimals)}</span>
              <span>{fmt(dec(t.sz), szDecimals)}</span>
              <span className="text-muted">{new Date(t.time).toLocaleTimeString([], { hour12: false })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
