"use client";

import { useState } from "react";
import { PageBody, PageHeader } from "@/components/info/PageHeader";
import { Card, EmptyState, ErrorState, Skeleton, cx } from "@/components/ui";
import { explorerAddress } from "@/config/chains";
import { useApi } from "@/hooks/useApi";
import { shortAddress } from "@/lib/format/address";

type Row = { rank: number; address: string; pnlUsd: number | string; volumeUsd: number | string; points: number | string };
type Resp = { items?: Row[]; rows?: Row[] } | Row[];

const TIMEFRAMES = [
  ["7d", "7 days"],
  ["30d", "30 days"],
  ["all", "All time"],
] as const;
const SORTS = [
  ["pnl", "PnL"],
  ["volume", "Volume"],
  ["points", "Points"],
] as const;

const usd = (v: number | string) => {
  const n = Number(v);
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-border bg-surface p-0.5">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cx("min-h-[40px] rounded px-3 text-sm transition", value === v ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export function LeaderboardView() {
  const [timeframe, setTimeframe] = useState<(typeof TIMEFRAMES)[number][0]>("7d");
  const [sortBy, setSortBy] = useState<(typeof SORTS)[number][0]>("pnl");
  const q = useApi<Resp>(`/v1/leaderboard?timeframe=${timeframe}&sortBy=${sortBy}`, { refetchInterval: 60_000 });
  const rows = Array.isArray(q.data) ? q.data : (q.data?.items ?? q.data?.rows);

  return (
    <PageBody>
      <PageHeader eyebrow="Verifiable" title="Leaderboard">
        PnL is synced from Hyperliquid for fills routed with the builder fee; volume and points come from indexed on-chain events.
      </PageHeader>
      <div className="flex flex-wrap gap-3">
        <Segmented label="Timeframe" options={TIMEFRAMES} value={timeframe} onChange={setTimeframe} />
        <Segmented label="Sort by" options={SORTS} value={sortBy} onChange={setSortBy} />
      </div>
      <Card>
        {!q.configured ? (
          <EmptyState title="Leaderboard indexer not connected" body="Rankings are served by the Orrery API, which is not configured for this deployment." />
        ) : q.loading ? (
          <div className="space-y-2">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : q.error ? (
          <ErrorState message="Could not load the leaderboard." onRetry={q.refetch} />
        ) : !rows || rows.length === 0 ? (
          <EmptyState title="No ranked traders yet" body="The first traders will appear once activity is indexed for this timeframe." />
        ) : (
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted">
                <tr className="border-b border-border">
                  <th scope="col" className="px-5 py-2 font-medium">#</th>
                  <th scope="col" className="px-3 py-2 font-medium">Trader</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">PnL</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Volume</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.address}>
                    <td className="font-mono-num px-5 py-2.5 text-muted">{r.rank}</td>
                    <td className="font-mono-num px-3 py-2.5">
                      <a href={explorerAddress(r.address)} target="_blank" rel="noreferrer noopener" className="hover:text-accent">
                        {shortAddress(r.address)}
                      </a>
                    </td>
                    <td className={cx("font-mono-num px-3 py-2.5 text-right", Number(r.pnlUsd) >= 0 ? "text-positive" : "text-negative")}>{usd(r.pnlUsd)}</td>
                    <td className="font-mono-num px-3 py-2.5 text-right">{usd(r.volumeUsd)}</td>
                    <td className="font-mono-num px-5 py-2.5 text-right">{Number(r.points).toLocaleString("en-US", { maximumFractionDigits: 1 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </PageBody>
  );
}
