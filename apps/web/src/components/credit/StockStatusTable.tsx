"use client";

import { TOKENS } from "@orrery/shared";
import { useAccount } from "wagmi";
import { Badge, ErrorState, Skeleton } from "@/components/ui";
import { useChainlinkPrices, useRbhBalances, useStockStatus } from "@/hooks/trade/useRbhReads";
import { formatFixed, formatUnitsFixed, formatBps } from "@/lib/format/wad";
import { effectiveWad } from "@/lib/rbh/math";
import { riskFor } from "@/lib/rbh/tokens";
import { formatDuration } from "@/lib/format/time";

/** Live collateral board: Chainlink price, ERC-8056 uiMultiplier + oraclePaused, risk params, wallet balance. */
export function StockStatusTable() {
  const { address } = useAccount();
  const status = useStockStatus();
  const prices = useChainlinkPrices();
  const bal = useRbhBalances(address);
  const rows = TOKENS.filter((t) => t.creditCollateral || t.isStock);
  const now = Math.floor(Date.now() / 1000);

  if (status.isError && prices.isError) return <ErrorState message="Could not reach Robinhood Chain RPC." onRetry={() => { void status.refetch(); void prices.refetch(); }} />;

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-sm">
        <caption className="sr-only">Collateral assets with live oracle and corporate-action status</caption>
        <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
          <tr>
            <th className="whitespace-nowrap px-2 py-2 font-medium">Asset</th>
            <th className="whitespace-nowrap px-2 py-2 text-right font-medium">Chainlink price</th>
            <th className="whitespace-nowrap px-2 py-2 text-right font-medium">Feed age</th>
            <th className="whitespace-nowrap px-2 py-2 text-right font-medium">uiMultiplier</th>
            <th className="whitespace-nowrap px-2 py-2 text-center font-medium">Issuer oracle</th>
            <th className="whitespace-nowrap px-2 py-2 text-right font-medium">LTV / Liq.</th>
            <th className="whitespace-nowrap px-2 py-2 text-right font-medium">Your effective units</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const s = status.statuses?.find((x) => x.token.address === t.address);
            const p = prices.prices?.[t.symbol];
            const r = riskFor(t.symbol);
            const b = bal.balances?.find((x) => x.token.address === t.address);
            return (
              <tr key={t.address} className="border-t border-border">
                <td className="py-2.5 pr-2">
                  <div className="flex items-center gap-2 font-semibold">
                    {t.symbol}
                    {!t.creditCollateral && <Badge tone="warning">Collateral disabled</Badge>}
                  </div>
                  <div className="text-xs text-muted">{t.name}</div>
                </td>
                <td className="font-mono-num whitespace-nowrap px-2 text-right">{prices.isLoading ? <Skeleton className="ml-auto h-4 w-20" /> : p ? `$${formatFixed(p.priceWad, 18, 2)}` : <span className="text-muted">No verified feed</span>}</td>
                <td className="font-mono-num whitespace-nowrap px-2 text-right text-muted">{p ? formatDuration(now - p.updatedAt) : "—"}</td>
                <td className="font-mono-num whitespace-nowrap px-2 text-right">
                  {!t.isStock ? <span className="text-muted">n/a</span> : status.isLoading ? <Skeleton className="ml-auto h-4 w-16" /> : s?.multWad != null ? formatFixed(s.multWad, 18, 6) : "—"}
                </td>
                <td className="px-2 text-center">
                  {!t.isStock ? <span className="text-muted">n/a</span> : s?.oraclePaused == null ? "—" : s.oraclePaused ? <Badge tone="negative">Paused</Badge> : <Badge tone="positive">Live</Badge>}
                </td>
                <td className="font-mono-num whitespace-nowrap px-2 text-right">{r ? `${formatBps(r.ltvBps, 0)} / ${formatBps(r.liqThresholdBps, 0)}` : "—"}</td>
                <td className="font-mono-num whitespace-nowrap px-2 text-right">{!address ? "—" : b ? formatUnitsFixed(effectiveWad(b.raw, t.decimals, b.multWad), 18, 4) : <Skeleton className="ml-auto h-4 w-16" />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-muted">Effective units = raw balance × live uiMultiplier ÷ 1e18. When an issuer oracle is paused, new borrows and withdrawals against that token are blocked; repayments and top-ups always work.</p>
    </div>
  );
}
