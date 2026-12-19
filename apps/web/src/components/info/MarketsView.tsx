"use client";

import { COLLATERAL_RISK, FEEDS, UNISWAP_V4 } from "@orrery/shared";
import { useReadContracts } from "wagmi";
import { PageBody, PageHeader } from "@/components/info/PageHeader";
import { IconExternal } from "@/components/icons";
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { activeChain, explorerAddress } from "@/config/chains";
import { useApi } from "@/hooks/useApi";
import { useNow } from "@/hooks/useNow";
import { aggregatorV3Abi } from "@/lib/abi/chainlink";
import { orreryAddress } from "@/lib/contracts";
import { formatDuration } from "@/lib/format/time";
import { formatFixed } from "@/lib/format/wad";
import { bpsPct } from "@/lib/rates";

type CreditMarket = { symbol: string; totalDepositedUsdWad?: string; totalDeposited?: string; utilizationBps?: number };

/** Freshness bands. Equity feeds stop updating outside US market hours, so "delayed" is expected on weekends. */
function freshness(age: number, isStock: boolean): { tone: "positive" | "warning" | "negative"; label: string } {
  if (age <= 3600) return { tone: "positive", label: "Fresh" };
  if (age <= (isStock ? 72 * 3600 : 26 * 3600)) return { tone: "warning", label: isStock ? "Market closed / delayed" : "Delayed" };
  return { tone: "negative", label: "Stale" };
}

const STOCKS = new Set(["TSLA", "NVDA", "AAPL", "SPY", "QQQ", "COIN", "MSTR", "SLV", "USO"]);

export function MarketsView() {
  const now = useNow();
  const feeds = useReadContracts({
    allowFailure: true,
    contracts: FEEDS.map((f) => ({ address: f.proxy, abi: aggregatorV3Abi, functionName: "latestRoundData" as const, chainId: activeChain.id })),
    query: { refetchInterval: 30_000 },
  });
  const credit = orreryAddress("OrreryCredit");
  const creditMarkets = useApi<CreditMarket[]>("/v1/credit/markets", { refetchInterval: 60_000 });

  const allFailed = feeds.data?.every((r) => r.status === "failure");

  return (
    <PageBody>
      <PageHeader eyebrow="Protocol analytics" title="Markets">
        Live Chainlink prices for every verified feed on {activeChain.name}, read in a single Multicall3 batch, alongside the collateral parameters the credit engine enforces.
      </PageHeader>

      <Card
        title="Oracle freshness monitor"
        action={
          <Button variant="ghost" onClick={() => void feeds.refetch()} aria-label="Refresh oracle prices" disabled={feeds.isFetching}>
            {feeds.isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        }
      >
        {feeds.isError || allFailed ? (
          <ErrorState message={`Could not reach Chainlink feeds on ${activeChain.name}.`} onRetry={() => void feeds.refetch()} />
        ) : (
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <caption className="sr-only">Chainlink price feeds</caption>
              <thead className="text-xs uppercase tracking-wider text-muted">
                <tr className="border-b border-border">
                  <th scope="col" className="px-5 py-2 font-medium">Asset</th>
                  <th scope="col" className="px-3 py-2 font-medium">Feed</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Price (USD)</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Updated</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-5 py-2 font-medium"><span className="sr-only">Explorer</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {FEEDS.map((f, i) => {
                  const r = feeds.data?.[i];
                  const ok = r?.status === "success";
                  const [, answer, , updatedAt] = ok ? (r.result as readonly [bigint, bigint, bigint, bigint, bigint]) : [];
                  const age = ok && now ? Math.max(0, now - Number(updatedAt)) : undefined;
                  const fr = age !== undefined ? freshness(age, STOCKS.has(f.asset)) : undefined;
                  return (
                    <tr key={f.proxy}>
                      <th scope="row" className="px-5 py-2.5 font-medium text-fg">
                        {f.asset}
                        {f.referenceOnly && <span className="ml-2 align-middle"><Badge>Reference</Badge></span>}
                      </th>
                      <td className="px-3 py-2.5 text-muted">{f.description}</td>
                      <td className="font-mono-num px-3 py-2.5 text-right text-fg">
                        {feeds.isPending ? <Skeleton className="ml-auto h-4 w-20" /> : ok && answer !== undefined ? formatFixed(answer, f.decimals, answer < 10n ** 10n ? 4 : 2) : <span className="text-negative">Read failed</span>}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right text-muted">
                        {feeds.isPending || (ok && !now) ? <Skeleton className="ml-auto h-4 w-14" /> : age !== undefined ? `${formatDuration(age)} ago` : "—"}
                      </td>
                      <td className="px-3 py-2.5">{fr ? <Badge tone={fr.tone}>{fr.label}</Badge> : feeds.isPending ? <Skeleton className="h-4 w-12" /> : <Badge tone="negative">Unavailable</Badge>}</td>
                      <td className="px-5 py-2.5 text-right">
                        <a href={explorerAddress(f.proxy)} target="_blank" rel="noreferrer noopener" aria-label={`${f.description} feed on Blockscout`} className="inline-flex h-9 w-9 items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-fg">
                          <IconExternal size={15} />
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-xs text-muted">
          Tokenized equity feeds stop updating outside US market hours. The credit oracle applies per-asset staleness bounds and rejects new borrows on stale prices; liquidations keep
          working through the dual-oracle fallback.
        </p>
      </Card>

      <Card title="Collateral supply caps" action={!credit ? <Badge>OrreryCredit not deployed</Badge> : undefined}>
        {creditMarkets.loading ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted">
                <tr className="border-b border-border">
                  <th scope="col" className="px-5 py-2 font-medium">Collateral</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Max LTV</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Liq. threshold</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Supply cap</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">Cap utilization</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {COLLATERAL_RISK.map((c) => {
                  const m = creditMarkets.data?.find((x) => x.symbol === c.symbol);
                  return (
                    <tr key={c.symbol}>
                      <th scope="row" className="px-5 py-2.5 font-medium text-fg">{c.symbol}</th>
                      <td className="font-mono-num px-3 py-2.5 text-right">{bpsPct(c.ltvBps)}</td>
                      <td className="font-mono-num px-3 py-2.5 text-right">{bpsPct(c.liqThresholdBps)}</td>
                      <td className="font-mono-num px-3 py-2.5 text-right text-muted">{c.supplyCap}</td>
                      <td className="font-mono-num px-5 py-2.5 text-right">
                        {m?.utilizationBps !== undefined ? bpsPct(m.utilizationBps) : <span className="text-muted">{credit ? "—" : "Not deployed"}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {creditMarkets.error && <p className="mt-3 text-xs text-warning">Indexer unavailable: utilization cannot be shown right now.</p>}
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Collateral TVL">
          <EmptyState
            title={credit ? "0.00 USDG deposited" : "0.00 USDG — OrreryCredit is not deployed yet"}
            body={credit ? "Per-asset TVL appears as collateral is deposited." : "Collateral TVL by asset will be read live from OrreryCredit once it is deployed."}
          />
        </Card>
        <Card title="Uniswap v4 liquidity">
          <EmptyState
            title="No Orrery pools tracked yet"
            body={`Approved LP-collateral pools and the ${BRAND.ticker}/USDG pool are listed here once they are created and enabled.`}
            action={
              <a href={explorerAddress(UNISWAP_V4.poolManager)} target="_blank" rel="noreferrer noopener" className="text-sm text-accent hover:underline">
                View PoolManager on Blockscout
              </a>
            }
          />
        </Card>
      </div>
    </PageBody>
  );
}
