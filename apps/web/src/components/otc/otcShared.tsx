"use client";

import { useId } from "react";
import { tokenByAddress, type RbhToken } from "@orrery/shared";
import { useChainlinkPrices, useStockStatus } from "@/hooks/trade/useRbhReads";
import { rawToWad, WAD, vestedAt } from "@/lib/rbh/math";
import { formatDuration } from "@/lib/format/time";
import type { OtcDeal } from "@/hooks/trade/useOtc";

/** Price of one whole sell token in whole buy tokens, as WAD. */
export function dealPriceWad(totalSell: bigint, sellDec: number, totalBuy: bigint, buyDec: number): bigint {
  const s = rawToWad(totalSell, sellDec);
  return s === 0n ? 0n : (rawToWad(totalBuy, buyDec) * WAD) / s;
}

/** Live Chainlink-implied price of one whole `sell` token in `buy` tokens (stock tokens include uiMultiplier). */
export function useOracleRate() {
  const prices = useChainlinkPrices();
  const stocks = useStockStatus();
  return (sell?: RbhToken, buy?: RbhToken): bigint | null => {
    if (!sell || !buy) return null;
    const usd = (t: RbhToken) => {
      const p = prices.prices?.[t.symbol]?.priceWad;
      if (!p) return null;
      const m = t.isStock ? stocks.statuses?.find((s) => s.token.address === t.address)?.multWad : WAD;
      return m ? (p * m) / WAD : null;
    };
    const a = usd(sell);
    const b = usd(buy);
    return a && b ? (a * WAD) / b : null;
  };
}

export function premiumBps(priceWad: bigint, oracleWad: bigint | null): number | null {
  if (!oracleWad || oracleWad === 0n) return null;
  return Number(((priceWad - oracleWad) * 10_000n) / oracleWad);
}

export function PremiumTag({ bps }: { bps: number | null }) {
  if (bps === null) return <span className="text-muted">no oracle</span>;
  const tone = bps > 0 ? "text-positive" : bps < 0 ? "text-negative" : "text-muted";
  return <span className={`font-mono-num ${tone}`}>{`${bps >= 0 ? "+" : ""}${(bps / 100).toFixed(2)}% ${bps >= 0 ? "premium" : "discount"}`}</span>;
}

export function tokenMeta(addr: string): RbhToken | undefined {
  return tokenByAddress(addr);
}

export type DealStatus = "open" | "filled" | "cancelled" | "expired";
export function dealStatus(d: OtcDeal, nowSec: bigint): DealStatus {
  if (d.cancelled) return "cancelled";
  if (d.remainingSellAmount === 0n) return "filled";
  if (d.expiry < nowSec) return "expired";
  return "open";
}

export function vestingLabel(cliff: bigint, vest: bigint): string {
  if (cliff === 0n && vest === 0n) return "Instant";
  return `${cliff > 0n ? `${formatDuration(Number(cliff))} cliff` : "No cliff"} · ${vest > 0n ? `${formatDuration(Number(vest))} linear` : "then instant"}`;
}

/** Release-curve preview: 0% until cliff, linear to 100% at cliff + vesting. */
export function ReleaseCurve({ cliffSec, vestSec, nowFraction }: { cliffSec: number; vestSec: number; nowFraction?: number }) {
  const id = useId();
  const W = 420;
  const H = 140;
  const P = 28;
  const total = Math.max(1, cliffSec + vestSec);
  const x = (t: number) => P + ((W - 2 * P) * t) / total;
  const y = (f: number) => H - P - (H - 2 * P) * f;
  const steps = 40;
  const pts = Array.from({ length: steps + 1 }, (_, i) => {
    const t = (total * i) / steps;
    const f = Number(vestedAt(10_000n, BigInt(Math.round(t)), BigInt(cliffSec), BigInt(cliffSec + vestSec))) / 10_000;
    return `${x(t).toFixed(1)},${y(f).toFixed(1)}`;
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-labelledby={`${id}-t`}>
      <title id={`${id}-t`}>{cliffSec === 0 && vestSec === 0 ? "Instant delivery at fill" : `Release curve: nothing unlocks for ${formatDuration(cliffSec)}, then linear release over ${formatDuration(vestSec)}`}</title>
      <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} stroke="var(--orrery-border)" />
      <line x1={P} x2={W - P} y1={y(1)} y2={y(1)} stroke="var(--orrery-border)" strokeDasharray="2 4" />
      <text x={P - 4} y={y(1) + 4} textAnchor="end" className="fill-[var(--orrery-fg-muted)] font-mono text-[10px]">100%</text>
      <text x={P - 4} y={y(0) + 4} textAnchor="end" className="fill-[var(--orrery-fg-muted)] font-mono text-[10px]">0%</text>
      {cliffSec > 0 && (
        <>
          <line x1={x(cliffSec)} x2={x(cliffSec)} y1={y(0)} y2={y(1)} stroke="var(--orrery-warning)" strokeDasharray="3 3" />
          <text x={x(cliffSec)} y={H - 8} textAnchor="middle" className="fill-[var(--orrery-warning)] font-mono text-[10px]">cliff {formatDuration(cliffSec)}</text>
        </>
      )}
      <text x={W - P} y={H - 8} textAnchor="end" className="fill-[var(--orrery-fg-muted)] font-mono text-[10px]">{formatDuration(total)}</text>
      <polyline points={pts.join(" ")} fill="none" stroke="var(--orrery-accent)" strokeWidth={2} />
      {nowFraction !== undefined && nowFraction >= 0 && nowFraction <= 1 && <line x1={x(total * nowFraction)} x2={x(total * nowFraction)} y1={y(0)} y2={y(1)} stroke="var(--orrery-positive)" />}
    </svg>
  );
}
