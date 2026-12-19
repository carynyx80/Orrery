"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { Badge, Button, EmptyState, ErrorState, NetworkGate, Skeleton, cx } from "@/components/ui";
import { Segmented } from "@/components/trade/Tabs";
import { ConnectPrompt } from "@/components/trade/fields";
import { useChainlinkPrices, useRbhBalances } from "@/hooks/trade/useRbhReads";
import { useHlMarkets } from "@/hooks/trade/useHyperliquid";
import { buildHedgeCandidates } from "@/lib/hyperliquid/hedgeMapper";
import { formatUnitsFixed } from "@/lib/format/wad";
import { useTicket } from "./TicketContext";

/**
 * 1-Click Spot Hedge (§8.2). Inside the perps terminal it pre-fills the ticket via context;
 * elsewhere (portfolio) it links to /perps with ?coin=&side=sell&size=.
 */
export function SpotHedgePanel({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const { address } = useAccount();
  const ticket = useTicket();
  const [open, setOpen] = useState(defaultOpen);
  const [ratio, setRatio] = useState<"25" | "50" | "100">("100");
  const bal = useRbhBalances(address);
  const prices = useChainlinkPrices();
  const markets = useHlMarkets();

  const candidates = useMemo(() => {
    if (!bal.balances) return undefined;
    const pricesWad: Record<string, bigint> = {};
    for (const [k, v] of Object.entries(prices.prices ?? {})) pricesWad[k] = v.priceWad;
    return buildHedgeCandidates(bal.balances, pricesWad, markets.data?.markets, Number(ratio) as 25 | 50 | 100);
  }, [bal.balances, prices.prices, markets.data, ratio]);

  let body: React.ReactNode;
  if (!address) body = <ConnectPrompt body="Connect a wallet to read your Robinhood Chain spot holdings and hedge them on Hyperliquid." />;
  else if (bal.isLoading) body = <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>;
  else if (bal.isError) body = <ErrorState message="Could not read Robinhood Chain balances." onRetry={() => void bal.refetch()} />;
  else if (!candidates || candidates.length === 0) body = <EmptyState title="No hedgeable spot holdings" body="Hold cbBTC, WETH or Robinhood stock tokens on chain 4663 to hedge them with a Hyperliquid short." />;
  else
    body = (
      <>
        {markets.isError && (
          <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-warning">
            Hyperliquid markets are unreachable, so hedge tickers cannot be verified right now.
            <Button variant="ghost" className="min-h-0 px-2 py-1 text-xs" onClick={() => void markets.refetch()}>
              Retry
            </Button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
              <tr>
                <th className="py-2 font-medium">RBH asset</th>
                <th className="py-2 text-right font-medium">Effective units</th>
                <th className="py-2 text-right font-medium">Spot value</th>
                <th className="py-2 font-medium pl-4">HL market</th>
                <th className="py-2 text-right font-medium">Funding APR</th>
                <th className="py-2 text-right font-medium">Short size</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => {
                const dailyYield = c.hlFundingAprPct !== null ? (c.spotUsdValue * (Number(ratio) / 100) * c.hlFundingAprPct) / 100 / 365 : null;
                return (
                  <tr key={c.rbhTokenAddress} className="border-t border-border">
                    <td className="py-2 font-semibold">{c.rbhSymbol}</td>
                    <td className="font-mono-num text-right">{formatUnitsFixed(c.effectiveShares, 18, 6)}</td>
                    <td className="font-mono-num text-right">{prices.prices ? `$${c.spotUsdValue.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })}` : "—"}</td>
                    <td className="pl-4">{c.hlPerpCoin ? <span className="font-mono-num">{c.hlPerpCoin}</span> : <Badge>No live HL market</Badge>}</td>
                    <td className={cx("font-mono-num text-right", (c.hlFundingAprPct ?? 0) >= 0 ? "text-positive" : "text-negative")}>
                      {c.hlFundingAprPct !== null ? `${c.hlFundingAprPct.toFixed(2)}%` : "—"}
                      {dailyYield !== null && <div className="text-[11px] text-muted">≈ ${dailyYield.toFixed(2)}/day to shorts</div>}
                    </td>
                    <td className="font-mono-num text-right">{c.recommendedShortSize ?? "—"}</td>
                    <td className="py-2 pl-3 text-right">
                      {c.hlPerpCoin && c.recommendedShortSize ? (
                        ticket ? (
                          <Button className="min-h-[36px] px-3 text-xs" onClick={() => ticket.applyPrefill(c.hlPerpCoin as string, { side: "sell", size: c.recommendedShortSize as string })}>
                            1-Click Short Hedge
                          </Button>
                        ) : (
                          <Link
                            href={`/perps?coin=${encodeURIComponent(c.hlPerpCoin)}&side=sell&size=${c.recommendedShortSize}`}
                            className="inline-flex min-h-[36px] items-center rounded-md bg-accent px-3 text-xs font-semibold text-accent-fg hover:brightness-110"
                          >
                            1-Click Short Hedge
                          </Link>
                        )
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted">
          Stock units include the live ERC-8056 uiMultiplier. Values use live Chainlink feeds on chain 4663. Funding is Hyperliquid&apos;s current hourly rate annualized; positive funding is paid by longs to shorts.
        </p>
      </>
    );

  return (
    <section className="rounded-lg border border-border bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-3 p-4">
        <button type="button" aria-expanded={open} aria-controls="spot-hedge-body" onClick={() => setOpen((o) => !o)} className="flex items-center gap-3 text-left">
          <span aria-hidden className={cx("text-muted transition", open && "rotate-90")}>
            ▸
          </span>
          <span>
            <span className="block text-sm font-semibold uppercase tracking-wider text-muted">1-Click Spot Hedge</span>
            <span className="block text-xs text-muted">Delta-hedge Robinhood Chain spot with a Hyperliquid short</span>
          </span>
        </button>
        {open && (
          <div className="w-56">
            <Segmented
              label="Hedge ratio"
              size="sm"
              value={ratio}
              onChange={setRatio}
              options={[
                { id: "25", label: "25%" },
                { id: "50", label: "50%" },
                { id: "100", label: "100%" },
              ]}
            />
          </div>
        )}
      </header>
      {open && (
        <div id="spot-hedge-body" className="border-t border-border p-4">
          <NetworkGate>{body}</NetworkGate>
        </div>
      )}
    </section>
  );
}
