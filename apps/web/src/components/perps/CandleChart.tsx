"use client";

import { useEffect, useRef, useState } from "react";
import type { IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";
import { CANDLE_INTERVALS, fetchCandles, type CandleInterval, type HlCandle } from "@/lib/hyperliquid/info";
import { useHlSubscription } from "@/hooks/trade/useHyperliquid";
import { ErrorState, Skeleton, cx } from "@/components/ui";

function cssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function toBar(c: HlCandle) {
  return { time: Math.floor(c.t / 1000) as UTCTimestamp, open: Number(c.o), high: Number(c.h), low: Number(c.l), close: Number(c.c) };
}

export function CandleChart({ coin }: { coin: string }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volume = useRef<ISeriesApi<"Histogram"> | null>(null);
  const [interval, setIntervalState] = useState<CandleInterval>("15m");
  const [state, setState] = useState<"loading" | "ready" | "error" | "empty">("loading");
  const [reload, setReload] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let disposed = false;
    void import("lightweight-charts").then(({ createChart, CrosshairMode }) => {
      if (disposed || !el.current) return;
      const fg = cssVar("--orrery-fg-muted", "#939aa8");
      const border = cssVar("--orrery-border", "#242934");
      const c = createChart(el.current, {
        autoSize: true,
        layout: { background: { color: "transparent" }, textColor: fg, fontFamily: "var(--font-jetbrains), ui-monospace, monospace", fontSize: 11 },
        grid: { vertLines: { color: border }, horzLines: { color: border } },
        rightPriceScale: { borderColor: border },
        timeScale: { borderColor: border, timeVisible: true, secondsVisible: false },
        crosshair: { mode: CrosshairMode.Normal },
      });
      const up = cssVar("--orrery-positive", "#36c78a");
      const down = cssVar("--orrery-negative", "#e55353");
      series.current = c.addCandlestickSeries({ upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down });
      volume.current = c.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" } });
      c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      chart.current = c;
      setReady(true);
    });
    return () => {
      disposed = true;
      chart.current?.remove();
      chart.current = null;
      series.current = null;
      volume.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setState("loading");
    fetchCandles(coin, interval)
      .then((candles) => {
        if (cancelled || !series.current) return;
        if (candles.length === 0) {
          series.current.setData([]);
          volume.current?.setData([]);
          setState("empty");
          return;
        }
        const up = cssVar("--orrery-positive", "#36c78a");
        const down = cssVar("--orrery-negative", "#e55353");
        series.current.setData(candles.map(toBar));
        volume.current?.setData(
          candles.map((c) => ({ time: Math.floor(c.t / 1000) as UTCTimestamp, value: Number(c.v), color: `${Number(c.c) >= Number(c.o) ? up : down}55` })),
        );
        chart.current?.timeScale().fitContent();
        setState("ready");
      })
      .catch(() => !cancelled && setState("error"));
    return () => {
      cancelled = true;
    };
  }, [coin, interval, ready, reload]);

  useHlSubscription<HlCandle>(ready ? { type: "candle", coin, interval } : null, (c) => {
    if (c.s !== coin || c.i !== interval || !series.current) return;
    try {
      series.current.update(toBar(c));
      const up = cssVar("--orrery-positive", "#36c78a");
      const down = cssVar("--orrery-negative", "#e55353");
      volume.current?.update({ time: Math.floor(c.t / 1000) as UTCTimestamp, value: Number(c.v), color: `${Number(c.c) >= Number(c.o) ? up : down}55` });
    } catch {
      // Out-of-order bar from a previous interval subscription; ignore.
    }
  });

  return (
    <div className="flex h-full min-h-[380px] flex-col">
      <div role="radiogroup" aria-label="Candle interval" className="flex gap-1 border-b border-border px-3 py-2">
        {CANDLE_INTERVALS.map((i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={interval === i}
            onClick={() => setIntervalState(i)}
            className={cx("font-mono-num rounded px-2 py-1 text-xs", interval === i ? "bg-surface-2 text-accent" : "text-muted hover:text-fg")}
          >
            {i}
          </button>
        ))}
      </div>
      <div className="relative flex-1">
        <div ref={el} className="absolute inset-0" aria-label={`${coin} ${interval} candlestick chart`} role="img" />
        {state === "loading" && (
          <div className="absolute inset-0 p-4">
            <Skeleton className="h-full w-full" />
          </div>
        )}
        {state === "error" && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface p-6">
            <ErrorState message={`Could not load ${coin} candles from Hyperliquid.`} onRetry={() => setReload((n) => n + 1)} />
          </div>
        )}
        {state === "empty" && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">No {interval} candles returned for {coin}.</div>
        )}
      </div>
    </div>
  );
}
