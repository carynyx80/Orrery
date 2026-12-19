"use client";

import { useMemo, useState } from "react";
import { Modal } from "@/components/trade/Modal";
import { Tabs } from "@/components/trade/Tabs";
import { Badge, cx } from "@/components/ui";
import { fundingAprPct, type HlMarket } from "@/lib/hyperliquid/info";
import { dec, div, fmt, fromInt, mul, pxDecimals } from "@/lib/hyperliquid/decimal";

export function change24h(m: HlMarket): bigint | null {
  const mark = dec(m.ctx.markPx);
  const prev = dec(m.ctx.prevDayPx);
  if (mark === null || prev === null || prev === 0n) return null;
  return mul(div(mark - prev, prev), fromInt(100));
}

export function compactUsd(v: string): string {
  const n = dec(v);
  if (n === null) return "—";
  const units: Array<[bigint, string]> = [
    [fromInt(1_000_000_000), "B"],
    [fromInt(1_000_000), "M"],
    [fromInt(1_000), "K"],
  ];
  for (const [u, s] of units) if (n >= u) return `$${fmt(div(n, u), 2)}${s}`;
  return `$${fmt(n, 0)}`;
}

export function MarketSelector({ markets, value, onChange }: { markets: HlMarket[]; value: HlMarket | undefined; onChange: (coin: string) => void }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"crypto" | "equity">(value?.dex ? "equity" : "crypto");
  const [q, setQ] = useState("");
  const hasHip3 = markets.some((m) => m.dex !== "");
  const list = useMemo(
    () =>
      markets
        .filter((m) => (tab === "crypto" ? m.dex === "" : m.dex !== ""))
        .filter((m) => !q || m.coin.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => Number(b.ctx.dayNtlVlm) - Number(a.ctx.dayNtlVlm)),
    [markets, tab, q],
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[44px] items-center gap-2 rounded-md border border-border bg-surface-2 px-3 hover:border-accent"
        aria-label={`Select market, current ${value?.coin ?? "none"}`}
      >
        <span className="font-display text-2xl leading-none">{value?.coin ?? "Select market"}</span>
        {value && <span className="font-mono-num text-xs text-muted">{value.maxLeverage}x</span>}
        <span aria-hidden className="text-muted">▾</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Hyperliquid perpetual markets" wide>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Tabs
            label="Market type"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "crypto", label: "Crypto" },
              { id: "equity", label: "Equity perps (HIP-3)" },
            ]}
          />
          <label className="sr-only" htmlFor="market-search">
            Search markets
          </label>
          <input
            id="market-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search"
            className="min-h-[40px] flex-1 rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-accent"
          />
        </div>
        {tab === "equity" && !hasHip3 ? (
          <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted">Hyperliquid&apos;s perpDexs endpoint returned no HIP-3 equity perp markets.</p>
        ) : (
          <div className="max-h-[60vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface text-left text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2 font-medium">Market</th>
                  <th className="py-2 text-right font-medium">Mark</th>
                  <th className="py-2 text-right font-medium">24h</th>
                  <th className="py-2 text-right font-medium">Funding APR</th>
                  <th className="py-2 text-right font-medium">24h volume</th>
                </tr>
              </thead>
              <tbody>
                {list.map((m) => {
                  const ch = change24h(m);
                  const apr = fundingAprPct(m.ctx.funding);
                  const mark = dec(m.ctx.markPx);
                  return (
                    <tr key={m.coin} className={cx("border-t border-border hover:bg-surface-2", value?.coin === m.coin && "bg-surface-2")}>
                      <td className="py-0">
                        <button
                          type="button"
                          className="flex min-h-[40px] w-full items-center gap-2 text-left font-semibold"
                          onClick={() => {
                            onChange(m.coin);
                            setOpen(false);
                          }}
                        >
                          {m.coin}
                          <span className="font-mono-num text-xs font-normal text-muted">{m.maxLeverage}x</span>
                          {m.dex && <Badge tone="accent">{m.dex}</Badge>}
                        </button>
                      </td>
                      <td className="font-mono-num text-right">{mark !== null ? fmt(mark, pxDecimals(mark, m.szDecimals)) : "—"}</td>
                      <td className={cx("font-mono-num text-right", ch !== null && ch >= 0n ? "text-positive" : "text-negative")}>{ch !== null ? `${fmt(ch, 2)}%` : "—"}</td>
                      <td className={cx("font-mono-num text-right", apr >= 0 ? "text-positive" : "text-negative")}>{apr.toFixed(2)}%</td>
                      <td className="font-mono-num text-right text-muted">{compactUsd(m.ctx.dayNtlVlm)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {list.length === 0 && <p className="py-6 text-center text-sm text-muted">No markets match “{q}”.</p>}
          </div>
        )}
      </Modal>
    </>
  );
}
