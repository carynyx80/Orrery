"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Button, cx } from "@/components/ui";
import { Segmented } from "@/components/trade/Tabs";
import { AmountField, Row } from "@/components/trade/fields";
import { buildOrders, placeOrders, updateLeverage, type OrderKind, type OrderStatus, type Tif } from "@/lib/hyperliquid/exchange";
import { abs, bpsOf, dec, div, fmt, fromInt, mul, pxDecimals, roundSz, toStr } from "@/lib/hyperliquid/decimal";
import type { HlMarket } from "@/lib/hyperliquid/info";
import { HL_BUILDER_FEE_BPS } from "@/config/env";
import { useHlUserFees, type HlUserData } from "@/hooks/trade/useHyperliquid";
import { describeError } from "@/hooks/trade/useTxFlow";
import type { useAgent } from "@/hooks/trade/useAgent";
import { playConfirmationChime, playMechanicalTick } from "@/lib/audio/orreryAudio";
import { useTicket } from "./TicketContext";

type Agent = ReturnType<typeof useAgent>;

/** Hyperliquid's published base tier (VIP 0) perp rates, used only until the connected user's own userFees load. */
const BASE_TAKER = "0.00045";
const BASE_MAKER = "0.00015";

const appliedLeverage = new Map<string, string>();

function liquidationPrice(args: { isBuy: boolean; px: bigint; size: bigint; leverage: number; maxLeverage: number; cross: boolean; user: HlUserData | undefined }): bigint | null {
  const { isBuy, px, size, leverage, maxLeverage, cross, user } = args;
  if (size <= 0n || px <= 0n || leverage <= 0) return null;
  const side = isBuy ? fromInt(1) : fromInt(-1);
  // Maintenance margin rate = 1 / (2 * maxLeverage) (Hyperliquid docs).
  const l = div(fromInt(1), fromInt(2 * maxLeverage));
  const notional = mul(px, size);
  let marginAvailable: bigint;
  if (cross) {
    const ch = user?.clearinghouseState;
    if (!ch) return null;
    const accountValue = dec(ch.crossMarginSummary.accountValue) ?? 0n;
    const maint = dec(ch.crossMaintenanceMarginUsed) ?? 0n;
    marginAvailable = accountValue - maint - mul(notional, l);
  } else {
    marginAvailable = div(notional, fromInt(leverage)) - mul(notional, l);
  }
  const denom = fromInt(1) - mul(l, side);
  const liq = px - mul(side, div(div(marginAvailable, size), denom));
  return liq > 0n ? liq : 0n;
}

export function OrderTicket({ market, markPx, user, agent, onRequireSetup }: { market: HlMarket; markPx: string; user: HlUserData | undefined; agent: Agent; onRequireSetup: () => void }) {
  const ticket = useTicket();
  const fees = useHlUserFees(agent.address);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [kind, setKind] = useState<OrderKind>("market");
  const [size, setSize] = useState("");
  const [limitPx, setLimitPx] = useState("");
  const [triggerPx, setTriggerPx] = useState("");
  const [tif, setTif] = useState<Tif>("Gtc");
  const [reduceOnly, setReduceOnly] = useState(false);
  const [tpsl, setTpsl] = useState(false);
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [slippage, setSlippage] = useState("1");
  const position = user?.clearinghouseState?.assetPositions.find((p) => p.position.coin === market.coin)?.position;
  const [leverage, setLeverage] = useState<number>(Math.min(10, market.maxLeverage));
  const [cross, setCross] = useState(!market.onlyIsolated);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const lastPrefill = useRef<number>(0);
  const lastClick = useRef<number>(0);

  useEffect(() => {
    setLeverage(position?.leverage.value ?? Math.min(10, market.maxLeverage));
    setCross(position ? position.leverage.type === "cross" : !market.onlyIsolated);
    setResult(null);
    setLimitPx("");
    setTriggerPx("");
    setTp("");
    setSl("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market.coin]);

  useEffect(() => {
    const p = ticket?.prefill;
    if (!p || p.id === lastPrefill.current) return;
    lastPrefill.current = p.id;
    setSide(p.side);
    setSize(p.size);
    setKind("market");
    setReduceOnly(!!p.reduceOnly);
  }, [ticket?.prefill]);

  useEffect(() => {
    const c = ticket?.clickedPx;
    if (!c || c.id === lastClick.current) return;
    lastClick.current = c.id;
    setLimitPx(c.px);
    if (kind === "market") setKind("limit");
    if (kind === "stopMarket") setKind("stopLimit");
  }, [ticket?.clickedPx, kind]);

  const isBuy = side === "buy";
  const mark = dec(markPx);
  const execPx = kind === "limit" || kind === "stopLimit" ? dec(limitPx) : kind === "stopMarket" ? dec(triggerPx) : mark;
  const sz = dec(size);
  const sizeRounded = sz !== null ? roundSz(sz, market.szDecimals) : null;
  const notional = execPx && sizeRounded ? mul(execPx, sizeRounded) : null;
  const margin = notional ? div(notional, fromInt(leverage)) : null;
  const liq = execPx && sizeRounded && !reduceOnly ? liquidationPrice({ isBuy, px: execPx, size: sizeRounded, leverage, maxLeverage: market.maxLeverage, cross, user }) : null;
  const isMaker = (kind === "limit" || kind === "stopLimit") && tif === "Alo";
  const rate = dec(isMaker ? (fees.data?.userAddRate ?? BASE_MAKER) : (fees.data?.userCrossRate ?? BASE_TAKER)) ?? 0n;
  const hlFee = notional ? mul(notional, rate) : null;
  const builderFee = notional ? bpsOf(notional, HL_BUILDER_FEE_BPS) : null;
  const pxDec = mark ? pxDecimals(mark, market.szDecimals) : 2;
  const withdrawable = dec(user?.clearinghouseState?.withdrawable);

  const validation = useMemo(() => {
    if (!sz || sz <= 0n) return "Enter a size";
    if (sizeRounded === 0n) return `Minimum lot ${toStr(10n ** BigInt(18 - market.szDecimals))} ${market.coin}`;
    if ((kind === "limit" || kind === "stopLimit") && (!dec(limitPx) || (dec(limitPx) ?? 0n) <= 0n)) return "Enter a limit price";
    if ((kind === "stopMarket" || kind === "stopLimit") && (!dec(triggerPx) || (dec(triggerPx) ?? 0n) <= 0n)) return "Enter a trigger price";
    if (notional !== null && notional < fromInt(10) && !reduceOnly) return "Minimum order value is $10";
    return null;
  }, [sz, sizeRounded, kind, limitPx, triggerPx, notional, reduceOnly, market]);

  function setPct(pct: number) {
    if (!withdrawable || !mark || mark === 0n) return;
    const maxSz = div(mul(withdrawable, fromInt(leverage)), mark);
    setSize(toStr(roundSz((maxSz * BigInt(pct)) / 100n, market.szDecimals)));
  }

  async function submit() {
    if (!agent.account) return onRequireSetup();
    setBusy(true);
    setResult(null);
    try {
      const { orders, grouping } = buildOrders({
        market,
        isBuy,
        kind,
        size,
        limitPx,
        triggerPx,
        tif,
        reduceOnly,
        tp: tpsl ? tp : undefined,
        sl: tpsl ? sl : undefined,
        refPx: markPx,
        slippageBps: Math.round(Number(slippage || "1") * 100),
      });
      const levKey = `${cross ? "cross" : "isolated"}:${leverage}`;
      const current = position ? `${position.leverage.type}:${position.leverage.value}` : appliedLeverage.get(`${agent.address}:${market.coin}`);
      if (!reduceOnly && current !== levKey) {
        await updateLeverage(agent.account, market.assetId, cross, leverage);
        appliedLeverage.set(`${agent.address}:${market.coin}`, levKey);
      }
      playMechanicalTick();
      const statuses = await placeOrders(agent.account, orders, grouping);
      const first = statuses[0] as OrderStatus | undefined;
      let text = "Order accepted by Hyperliquid.";
      if (first && typeof first === "object" && "filled" in first) text = `Filled ${first.filled.totalSz} ${market.coin} @ ${first.filled.avgPx}`;
      else if (first && typeof first === "object" && "resting" in first) text = `Order resting (oid ${first.resting.oid}).`;
      else if (typeof first === "string") text = `Hyperliquid: ${first}`;
      setResult({ ok: true, text });
      playConfirmationChime();
    } catch (e) {
      setResult({ ok: false, text: describeError(e) });
    } finally {
      setBusy(false);
    }
  }

  let cta: React.ReactNode;
  if (agent.status === "disconnected") cta = <ConnectButton.Custom>{({ openConnectModal }) => <Button className="w-full" onClick={openConnectModal}>Connect wallet</Button>}</ConnectButton.Custom>;
  else if (agent.status === "loading") cta = <Button className="w-full" disabled>Loading trading key…</Button>;
  else if (agent.needsSetup || agent.status === "locked" || agent.status === "error")
    cta = (
      <Button className="w-full" onClick={onRequireSetup}>
        {agent.status === "locked" ? "Unlock trading key" : "Enable trading"}
      </Button>
    );
  else
    cta = (
      <Button className={cx("w-full", isBuy ? "!bg-positive" : "!bg-negative", "!text-white")} disabled={busy || !!validation} onClick={() => void submit()}>
        {busy ? "Submitting…" : validation ?? `${isBuy ? "Buy / Long" : "Sell / Short"} ${market.coin}`}
      </Button>
    );

  return (
    <div className="space-y-3 p-4">
      <Segmented
        label="Order side"
        value={side}
        onChange={setSide}
        options={[
          { id: "buy", label: "Buy / Long", tone: "positive" },
          { id: "sell", label: "Sell / Short", tone: "negative" },
        ]}
      />
      <Segmented
        label="Order type"
        size="sm"
        value={kind}
        onChange={setKind}
        options={[
          { id: "market", label: "Market" },
          { id: "limit", label: "Limit" },
          { id: "stopMarket", label: "Stop Mkt" },
          { id: "stopLimit", label: "Stop Lmt" },
        ]}
      />

      <div className="flex items-center gap-2">
        <div className="flex-1">
          <Segmented
            label="Margin mode"
            size="sm"
            value={cross ? "cross" : "isolated"}
            onChange={(v) => setCross(v === "cross" && !market.onlyIsolated)}
            options={market.onlyIsolated ? [{ id: "isolated", label: "Isolated only" }] : [{ id: "cross", label: "Cross" }, { id: "isolated", label: "Isolated" }]}
          />
        </div>
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between text-xs">
          <label htmlFor="lev" className="font-medium uppercase tracking-wider text-muted">
            Leverage
          </label>
          <span className="font-mono-num text-fg">{leverage}x</span>
        </div>
        <input id="lev" type="range" min={1} max={market.maxLeverage} step={1} value={leverage} onChange={(e) => setLeverage(Number(e.target.value))} className="w-full accent-[var(--orrery-accent)]" />
      </div>

      {(kind === "stopMarket" || kind === "stopLimit") && <AmountField label="Trigger price (USD)" value={triggerPx} onChange={setTriggerPx} hint={mark ? `Mark ${fmt(mark, pxDec)}` : undefined} />}
      {(kind === "limit" || kind === "stopLimit") && (
        <AmountField label="Limit price (USD)" value={limitPx} onChange={setLimitPx} onMax={mark ? () => setLimitPx(toStr(mark)) : undefined} hint={mark ? `Mark ${fmt(mark, pxDec)}` : undefined} />
      )}
      <AmountField label={`Size (${market.coin})`} value={size} onChange={setSize} suffix={market.coin} hint={notional ? `≈ $${fmt(notional, 2)}` : undefined} />
      {withdrawable !== null && (
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Size as percent of buying power">
          {[25, 50, 75, 100].map((p) => (
            <button key={p} type="button" onClick={() => setPct(p)} className="font-mono-num min-h-[32px] rounded border border-border text-xs text-muted hover:border-accent hover:text-fg">
              {p}%
            </button>
          ))}
        </div>
      )}

      {kind === "limit" && (
        <Segmented
          label="Time in force"
          size="sm"
          value={tif}
          onChange={setTif}
          options={[
            { id: "Gtc", label: "GTC" },
            { id: "Ioc", label: "IOC" },
            { id: "Alo", label: "Post-only" },
          ]}
        />
      )}
      {(kind === "market" || kind === "stopMarket") && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <label htmlFor="slip" className="text-muted">
            Max slippage %
          </label>
          <input id="slip" inputMode="decimal" value={slippage} onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setSlippage(e.target.value)} className="font-mono-num w-20 rounded border border-border bg-bg px-2 py-1 text-right outline-none focus:border-accent" />
        </div>
      )}

      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={reduceOnly} onChange={(e) => setReduceOnly(e.target.checked)} className="h-4 w-4 accent-[var(--orrery-accent)]" />
          Reduce-only
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={tpsl} onChange={(e) => setTpsl(e.target.checked)} className="h-4 w-4 accent-[var(--orrery-accent)]" />
          Take-profit / Stop-loss
        </label>
      </div>
      {tpsl && (
        <div className="grid grid-cols-2 gap-2">
          <AmountField label="TP price" value={tp} onChange={setTp} />
          <AmountField label="SL price" value={sl} onChange={setSl} />
        </div>
      )}

      <div className="rounded-md border border-border bg-bg px-3 py-2">
        <Row label="Order value" value={notional ? `$${fmt(notional, 2)}` : "—"} />
        <Row label={`Margin required (${leverage}x)`} value={margin ? `$${fmt(margin, 2)}` : "—"} />
        <Row label={`Est. liquidation price (${cross ? "cross" : "isolated"})`} value={liq !== null ? `$${fmt(liq, pxDec)}` : reduceOnly ? "n/a" : "—"} tone="warning" />
        {position && <Row label="Current position" value={`${position.szi} ${market.coin}`} tone="muted" />}
        <Row label={`Hyperliquid fee (${fmt(mul(rate, fromInt(100)), 4)}% ${isMaker ? "maker" : "taker"}${fees.data ? "" : ", base tier"})`} value={hlFee ? `$${fmt(hlFee, 4)}` : "—"} />
        <Row label={`Orrery builder fee (${(HL_BUILDER_FEE_BPS / 100).toFixed(3)}%, 100% to burn)`} value={builderFee ? `$${fmt(builderFee, 4)}` : "—"} />
        {hlFee !== null && builderFee !== null && <Row label="Total fees" value={`$${fmt(abs(hlFee) + builderFee, 4)}`} />}
      </div>

      {cta}
      {result && (
        <div role={result.ok ? "status" : "alert"} className={cx("rounded-md border px-3 py-2 text-sm", result.ok ? "border-positive/40 text-positive" : "border-negative/40 text-negative")}>
          {result.text}
        </div>
      )}
    </div>
  );
}
