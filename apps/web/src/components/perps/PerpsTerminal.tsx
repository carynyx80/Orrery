"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, ErrorState, Skeleton, cx } from "@/components/ui";
import { Tabs } from "@/components/trade/Tabs";
import { useActiveAssetCtx, useHlMarkets, useHlUser, useWsStatus } from "@/hooks/trade/useHyperliquid";
import { useAgent } from "@/hooks/trade/useAgent";
import { fundingAprPct } from "@/lib/hyperliquid/info";
import { dec, fmt, pxDecimals } from "@/lib/hyperliquid/decimal";
import { hlWs } from "@/lib/hyperliquid/wsClient";
import { playEnterChord } from "@/lib/audio/orreryAudio";
import { TicketProvider, useTicket } from "./TicketContext";
import { MarketSelector, change24h, compactUsd } from "./MarketSelector";
import { CandleChart } from "./CandleChart";
import { OrderBook, TradeTape } from "./OrderBook";
import { OrderTicket } from "./OrderTicket";
import { AccountDrawer } from "./AccountDrawer";
import { SetupModal } from "./SetupModal";
import { SpotHedgePanel } from "./SpotHedgePanel";
import { BorrowToPerpsModal } from "./BorrowToPerpsModal";

export function PerpsTerminal() {
  return (
    <TicketProvider>
      <Terminal />
    </TicketProvider>
  );
}

function StatCell({ label, value, tone }: { label: string; value: string; tone?: "positive" | "negative" }) {
  return (
    <div className="min-w-[96px]">
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={cx("font-mono-num text-sm", tone === "positive" ? "text-positive" : tone === "negative" ? "text-negative" : "text-fg")}>{value}</div>
    </div>
  );
}

function WsPill() {
  const s = useWsStatus();
  const tone = s === "open" ? "bg-positive" : s === "reconnecting" || s === "connecting" ? "bg-warning" : "bg-muted";
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted" role="status" aria-label={`Hyperliquid stream ${s}`}>
      <span aria-hidden className={cx("h-2 w-2 rounded-full", tone, s === "open" && "animate-pulse")} />
      HL {s === "open" ? "live" : s}
    </span>
  );
}

function Terminal() {
  const ticket = useTicket()!;
  const markets = useHlMarkets();
  const agent = useAgent();
  const user = useHlUser(agent.address);
  const [setupOpen, setSetupOpen] = useState(false);
  const [b2p, setB2p] = useState(false);
  const [side, setSide] = useState<"book" | "trades">("book");
  const list = markets.data?.markets ?? [];
  const market = useMemo(() => list.find((m) => m.coin === ticket.coin), [list, ticket.coin]);
  const liveCtx = useActiveAssetCtx(market ? market.coin : null);
  const ctx = liveCtx ?? market?.ctx;

  useEffect(() => {
    if (agent.status === "none" && agent.address) setSetupOpen(true);
  }, [agent.status, agent.address]);

  if (markets.isError && !markets.data) {
    return (
      <div className="space-y-5">
        <ErrorState
          message="Hyperliquid API is unreachable, so live perp markets cannot load. Check your connection and retry."
          onRetry={() => {
            void markets.refetch();
            hlWs().reconnect();
          }}
        />
        <SpotHedgePanel />
      </div>
    );
  }
  if (!markets.data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-16 w-full" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px_340px]">
          <Skeleton className="h-[520px] w-full" />
          <Skeleton className="h-[520px] w-full" />
          <Skeleton className="h-[520px] w-full" />
        </div>
      </div>
    );
  }
  if (!market) {
    return (
      <ErrorState
        message={`Market “${ticket.coin}” is not listed on Hyperliquid.`}
        onRetry={() => ticket.setCoin(list.find((m) => m.coin === "BTC")?.coin ?? list[0]?.coin ?? "BTC")}
      />
    );
  }

  const mark = dec(ctx?.markPx);
  const pxDec = mark ? pxDecimals(mark, market.szDecimals) : 2;
  const ch = change24h({ ...market, ctx: ctx ?? market.ctx });
  const apr = ctx ? fundingAprPct(ctx.funding) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-border bg-surface px-4 py-3">
        <MarketSelector
          markets={list}
          value={market}
          onChange={(c) => {
            ticket.setCoin(c);
            playEnterChord();
          }}
        />
        <StatCell label="Mark" value={mark ? fmt(mark, pxDec) : "—"} />
        <StatCell label="Oracle" value={ctx ? fmt(dec(ctx.oraclePx), pxDec) : "—"} />
        <StatCell label="24h change" value={ch !== null ? `${fmt(ch, 2)}%` : "—"} tone={ch !== null ? (ch >= 0n ? "positive" : "negative") : undefined} />
        <StatCell label="Funding (1h / APR)" value={ctx ? `${fmt((dec(ctx.funding) ?? 0n) * 100n, 4)}% / ${apr?.toFixed(2)}%` : "—"} tone={apr !== null ? (apr >= 0 ? "positive" : "negative") : undefined} />
        <StatCell label="Open interest" value={ctx && mark ? compactUsd(fmt(((dec(ctx.openInterest) ?? 0n) * mark) / 10n ** 18n, 0).replace(/,/g, "")) : "—"} />
        <StatCell label="24h volume" value={ctx ? compactUsd(ctx.dayNtlVlm) : "—"} />
        <div className="ml-auto flex items-center gap-3">
          <WsPill />
          <Button variant="secondary" className="min-h-[36px] px-3 text-xs" onClick={() => setB2p(true)}>
            Borrow-to-Perps
          </Button>
          {agent.address && (
            <Button variant="ghost" className="min-h-[36px] px-3 text-xs" onClick={() => setSetupOpen(true)}>
              Trading key
            </Button>
          )}
        </div>
      </div>
      {markets.data.hip3Error && <p className="text-xs text-warning">{markets.data.hip3Error}</p>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px_340px]">
        <section aria-label="Price chart" className="min-h-[520px] overflow-hidden rounded-lg border border-border bg-surface">
          <CandleChart coin={market.coin} />
        </section>
        <section aria-label="Order book and trades" className="overflow-hidden rounded-lg border border-border bg-surface">
          <div className="border-b border-border p-2">
            <Tabs label="Market depth" value={side} onChange={setSide} tabs={[{ id: "book", label: "Order book" }, { id: "trades", label: "Trades" }]} />
          </div>
          {side === "book" ? <OrderBook coin={market.coin} pxDecimals={pxDec} szDecimals={market.szDecimals} /> : <TradeTape coin={market.coin} pxDecimals={pxDec} szDecimals={market.szDecimals} />}
        </section>
        <section aria-label="Order ticket" className="rounded-lg border border-border bg-surface">
          <OrderTicket market={market} markPx={ctx?.markPx ?? market.ctx.markPx} user={user.data} agent={agent} onRequireSetup={() => setSetupOpen(true)} />
        </section>
      </div>

      <section aria-label="Account" className="rounded-lg border border-border bg-surface p-4">
        <AccountDrawer user={user.data} isLoading={user.isLoading} isError={user.isError} onRetry={user.refetch} agent={agent} markets={list} onSelectCoin={ticket.setCoin} />
      </section>

      <SpotHedgePanel />
      <SetupModal open={setupOpen} onClose={() => setSetupOpen(false)} agent={agent} />
      <BorrowToPerpsModal open={b2p} onClose={() => setB2p(false)} />
    </div>
  );
}
