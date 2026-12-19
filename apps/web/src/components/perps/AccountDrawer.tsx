"use client";

import { useState } from "react";
import { Tabs } from "@/components/trade/Tabs";
import { Button, EmptyState, ErrorState, Skeleton, Stat, cx } from "@/components/ui";
import { dec, fmt, abs, toStr } from "@/lib/hyperliquid/decimal";
import { cancelOrder, placeOrders, buildOrders } from "@/lib/hyperliquid/exchange";
import type { HlMarket } from "@/lib/hyperliquid/info";
import type { HlUserData } from "@/hooks/trade/useHyperliquid";
import { describeError } from "@/hooks/trade/useTxFlow";
import type { useAgent } from "@/hooks/trade/useAgent";

type Agent = ReturnType<typeof useAgent>;

export function AccountSummary({ user }: { user: HlUserData | undefined }) {
  const ch = user?.clearinghouseState;
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
      <Stat label="Account value" value={ch ? `$${fmt(dec(ch.marginSummary.accountValue), 2)}` : "—"} />
      <Stat label="Margin used" value={ch ? `$${fmt(dec(ch.marginSummary.totalMarginUsed), 2)}` : "—"} />
      <Stat label="Notional" value={ch ? `$${fmt(dec(ch.marginSummary.totalNtlPos), 2)}` : "—"} />
      <Stat label="Withdrawable" value={ch ? `$${fmt(dec(ch.withdrawable), 2)}` : "—"} />
    </div>
  );
}

export function AccountDrawer({ user, isLoading, isError, onRetry, agent, markets, onSelectCoin }: {
  user: HlUserData | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  agent: Agent;
  markets: HlMarket[];
  onSelectCoin?: (coin: string) => void;
}) {
  const [tab, setTab] = useState<"positions" | "orders" | "fills">("positions");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const positions = user?.clearinghouseState?.assetPositions.map((a) => a.position).filter((p) => dec(p.szi) !== 0n) ?? [];
  const orders = user?.openOrders ?? [];
  const fills = user?.fills ?? [];
  const marketOf = (coin: string) => markets.find((m) => m.coin === coin);

  async function closePosition(coin: string, szi: string) {
    const m = marketOf(coin);
    if (!agent.account || !m) return;
    setPending(coin);
    setMsg(null);
    try {
      const s = dec(szi) ?? 0n;
      const { orders: o, grouping } = buildOrders({ market: m, isBuy: s < 0n, kind: "market", size: toStr(abs(s), m.szDecimals), tif: "Ioc", reduceOnly: true, refPx: m.ctx.markPx, slippageBps: 100 });
      await placeOrders(agent.account, o, grouping);
      setMsg({ ok: true, text: `Close order for ${coin} sent.` });
      onRetry();
    } catch (e) {
      setMsg({ ok: false, text: describeError(e) });
    } finally {
      setPending(null);
    }
  }

  async function cancel(coin: string, oid: number) {
    const m = marketOf(coin);
    if (!agent.account || !m) return;
    setPending(String(oid));
    setMsg(null);
    try {
      await cancelOrder(agent.account, m.assetId, oid);
      setMsg({ ok: true, text: `Order ${oid} cancelled.` });
      onRetry();
    } catch (e) {
      setMsg({ ok: false, text: describeError(e) });
    } finally {
      setPending(null);
    }
  }

  let body: React.ReactNode;
  if (!agent.address) body = <EmptyState title="Connect a wallet" body="Positions, open orders and fills load from your own Hyperliquid account." />;
  else if (isLoading) body = <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>;
  else if (isError) body = <ErrorState message="Could not load your Hyperliquid account state." onRetry={onRetry} />;
  else if (tab === "positions")
    body = positions.length === 0 ? (
      <EmptyState title="No open positions" body="Your Hyperliquid perp positions appear here in real time." />
    ) : (
      <Table head={["Market", "Size", "Entry", "Value", "uPnL (ROE)", "Liq. price", "Leverage", ""]}>
        {positions.map((p) => {
          const pnl = dec(p.unrealizedPnl) ?? 0n;
          const roe = dec(p.returnOnEquity) ?? 0n;
          const long = (dec(p.szi) ?? 0n) > 0n;
          return (
            <tr key={p.coin} className="border-t border-border">
              <td className="py-2">
                <button type="button" onClick={() => onSelectCoin?.(p.coin)} className="font-semibold hover:text-accent">
                  {p.coin}
                </button>
              </td>
              <td className={cx("font-mono-num", long ? "text-positive" : "text-negative")}>{p.szi}</td>
              <td className="font-mono-num">{p.entryPx ?? "—"}</td>
              <td className="font-mono-num">${fmt(dec(p.positionValue), 2)}</td>
              <td className={cx("font-mono-num", pnl >= 0n ? "text-positive" : "text-negative")}>
                ${fmt(pnl, 2)} ({fmt(roe * 100n, 2)}%)
              </td>
              <td className="font-mono-num text-warning">{p.liquidationPx ?? "—"}</td>
              <td className="font-mono-num">
                {p.leverage.value}x {p.leverage.type}
              </td>
              <td className="text-right">
                <Button variant="secondary" className="min-h-[32px] px-3 text-xs" disabled={!agent.account || pending === p.coin} onClick={() => void closePosition(p.coin, p.szi)}>
                  {pending === p.coin ? "Closing…" : "Market close"}
                </Button>
              </td>
            </tr>
          );
        })}
      </Table>
    );
  else if (tab === "orders")
    body = orders.length === 0 ? (
      <EmptyState title="No open orders" />
    ) : (
      <Table head={["Market", "Side", "Type", "Price", "Size", "Trigger", "Reduce-only", ""]}>
        {orders.map((o) => (
          <tr key={o.oid} className="border-t border-border">
            <td className="py-2 font-semibold">{o.coin}</td>
            <td className={o.side === "B" ? "text-positive" : "text-negative"}>{o.side === "B" ? "Buy" : "Sell"}</td>
            <td>{o.orderType ?? "Limit"}</td>
            <td className="font-mono-num">{o.limitPx}</td>
            <td className="font-mono-num">
              {o.sz}/{o.origSz}
            </td>
            <td className="font-mono-num">{o.isTrigger ? o.triggerPx : "—"}</td>
            <td>{o.reduceOnly ? "Yes" : "No"}</td>
            <td className="text-right">
              <Button variant="ghost" className="min-h-[32px] px-3 text-xs" disabled={!agent.account || pending === String(o.oid)} onClick={() => void cancel(o.coin, o.oid)}>
                Cancel
              </Button>
            </td>
          </tr>
        ))}
      </Table>
    );
  else
    body = fills.length === 0 ? (
      <EmptyState title="No fills yet" />
    ) : (
      <Table head={["Time", "Market", "Direction", "Price", "Size", "Fee", "Closed PnL"]}>
        {fills.map((f) => (
          <tr key={`${f.hash}-${f.oid}-${f.time}`} className="border-t border-border">
            <td className="font-mono-num py-2 text-muted">{new Date(f.time).toLocaleString([], { hour12: false })}</td>
            <td className="font-semibold">{f.coin}</td>
            <td className={f.side === "B" ? "text-positive" : "text-negative"}>{f.dir}</td>
            <td className="font-mono-num">{f.px}</td>
            <td className="font-mono-num">{f.sz}</td>
            <td className="font-mono-num">{f.fee}</td>
            <td className={cx("font-mono-num", (dec(f.closedPnl) ?? 0n) >= 0n ? "text-positive" : "text-negative")}>{f.closedPnl}</td>
          </tr>
        ))}
      </Table>
    );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          label="Account"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "positions", label: `Positions (${positions.length})` },
            { id: "orders", label: `Open orders (${orders.length})` },
            { id: "fills", label: "Fills" },
          ]}
        />
        <AccountSummary user={user} />
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {body}
      </div>
      {msg && (
        <div role={msg.ok ? "status" : "alert"} className={cx("mt-3 rounded-md border px-3 py-2 text-sm", msg.ok ? "border-positive/40 text-positive" : "border-negative/40 text-negative")}>
          {msg.text}
        </div>
      )}
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={i} className="py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
