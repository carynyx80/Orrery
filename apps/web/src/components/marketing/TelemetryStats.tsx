"use client";

import { BRAND } from "@/config/brand";
import { Skeleton, cx } from "@/components/ui";
import { formatFixed } from "@/lib/format/wad";
import { useProtocolOverview, type Metric } from "@/hooks/useProtocolOverview";

function usd(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function Cell({ label, metric, render, zero, onRetry }: { label: string; metric: Metric<bigint> | Metric<number>; render: (v: never) => string; zero: string; onRetry: () => void }) {
  let value: React.ReactNode;
  let sub: React.ReactNode;
  let tone = "text-fg";
  switch (metric.status) {
    case "loading":
      value = <Skeleton className="h-8 w-36" />;
      sub = <Skeleton className="mt-1 h-3 w-24" />;
      break;
    case "live":
      value = render(metric.value as never);
      sub = metric.source === "api" ? "Indexed from on-chain events" : `Read live from ${BRAND.name} contracts`;
      break;
    case "prelaunch":
      value = zero;
      sub = metric.reason;
      tone = "text-fg/80";
      break;
    case "unavailable":
      value = "Pre-launch";
      sub = metric.reason;
      tone = "text-fg/80";
      break;
    case "error":
      value = "Unavailable";
      sub = (
        <button type="button" onClick={onRetry} className="underline decoration-dotted underline-offset-2 hover:text-fg">
          {metric.reason} Retry
        </button>
      );
      tone = "text-warning";
      break;
  }
  return (
    <div className="flex flex-col gap-4 bg-surface p-5 sm:p-6">
      <div className="eyebrow">{label}</div>
      <div>
        <div className={cx("font-mono-num text-2xl tracking-tight sm:text-[1.7rem]", tone)}>{value}</div>
        <div className="mt-1.5 min-h-[1rem] text-xs text-muted">{sub}</div>
      </div>
    </div>
  );
}

/** Live 4-stat protocol telemetry. Shows honest zero/pre-launch states until contracts or the indexer exist. */
export function TelemetryStats() {
  const o = useProtocolOverview();
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-4" aria-live="polite">
        <Cell label="Protocol TVL" metric={o.tvl} zero="0.00 USDG" render={(v: bigint) => `${formatFixed(v, 6, 2)} USDG`} onRetry={o.refetch} />
        <Cell label="24h Volume" metric={o.volume} zero="$0.00" render={(v: number) => usd(v)} onRetry={o.refetch} />
        <Cell label="Active Credit" metric={o.credit} zero="0.00 USDG" render={(v: bigint) => `${formatFixed(v, 6, 2)} USDG`} onRetry={o.refetch} />
        <Cell
          label={`Cumulative ${BRAND.ticker} Burned`}
          metric={o.orryBurned}
          zero={`0.00 ${BRAND.tokenSymbol}`}
          render={(v: bigint) => `${formatFixed(v, 18, 2)} ${BRAND.tokenSymbol}`}
          onRetry={o.refetch}
        />
      </div>
    </div>
  );
}
