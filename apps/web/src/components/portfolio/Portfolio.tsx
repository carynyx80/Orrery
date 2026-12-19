"use client";

import Link from "next/link";
import { useAccount } from "wagmi";
import { tokenByAddress } from "@orrery/shared";
import { Badge, Card, EmptyState, ErrorState, NetworkGate, NotDeployed, Skeleton, Stat, cx } from "@/components/ui";
import { ConnectPrompt, HealthValue, PageHeader } from "@/components/trade/fields";
import { TokenBadges } from "@/components/trade/TokenSelect";
import { SpotHedgePanel } from "@/components/perps/SpotHedgePanel";
import { AccountSummary } from "@/components/perps/AccountDrawer";
import { VestingClaims } from "@/components/otc/VestingClaims";
import { useChainlinkPrices, useRbhBalances } from "@/hooks/trade/useRbhReads";
import { useCreditPosition, useVaultStats } from "@/hooks/trade/useCredit";
import { useHlUser } from "@/hooks/trade/useHyperliquid";
import { effectiveWad, usdValueWad, WAD } from "@/lib/rbh/math";
import { formatFixed, formatUnitsFixed } from "@/lib/format/wad";
import { dec, fmt } from "@/lib/hyperliquid/decimal";
import { pctRay } from "@/components/earn/RateCurve";

function SpotBalances() {
  const { address } = useAccount();
  const bal = useRbhBalances(address);
  const prices = useChainlinkPrices();
  if (bal.isLoading) return <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>;
  if (bal.isError) return <ErrorState message="Could not read Robinhood Chain balances." onRetry={() => void bal.refetch()} />;
  const held = (bal.balances ?? []).filter((b) => b.raw > 0n);
  if (held.length === 0) return <EmptyState title="0.00 — no verified tokens in this wallet" body="Balances of every verified Robinhood Chain token appear here." action={<Link href="/swap" className="text-sm font-semibold text-accent hover:underline">Go to Swap</Link>} />;
  let total = 0n;
  const rows = held.map((b) => {
    const p = prices.prices?.[b.token.symbol]?.priceWad;
    const usd = p ? usdValueWad(b.raw, b.token.decimals, p, b.token.isStock ? b.multWad : WAD) : null;
    if (usd) total += usd;
    return { b, p, usd };
  });
  return (
    <>
      <div className="mb-4">
        <Stat label="Priced spot value (Chainlink)" value={`$${formatFixed(total, 18, 2)}`} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
            <tr>
              <th className="py-2 font-medium">Token</th>
              <th className="py-2 text-right font-medium">Balance</th>
              <th className="py-2 text-right font-medium">Effective units</th>
              <th className="py-2 text-right font-medium">Price</th>
              <th className="py-2 text-right font-medium">Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ b, p, usd }) => (
              <tr key={b.token.address} className="border-t border-border">
                <td className="py-2">
                  <div className="flex items-center gap-2 font-semibold">
                    {b.token.symbol} <TokenBadges token={b.token} />
                    {b.token.isStock && b.oraclePaused && <Badge tone="negative">Oracle paused</Badge>}
                  </div>
                </td>
                <td className="font-mono-num text-right">{formatUnitsFixed(b.raw, b.token.decimals, 6)}</td>
                <td className="font-mono-num text-right">{b.token.isStock ? formatUnitsFixed(effectiveWad(b.raw, b.token.decimals, b.multWad), 18, 6) : "—"}</td>
                <td className="font-mono-num text-right">{p ? `$${formatFixed(p, 18, 2)}` : <span className="text-muted">No feed</span>}</td>
                <td className="font-mono-num text-right">{usd !== null ? `$${formatFixed(usd, 18, 2)}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CreditSummary() {
  const { address } = useAccount();
  const pos = useCreditPosition(address);
  if (!pos.deployed) return <NotDeployed contract="OrreryCredit" />;
  if (pos.isLoading) return <Skeleton className="h-20 w-full" />;
  if (pos.isError) return <ErrorState message="Could not read your credit account." onRetry={() => void pos.refetch()} />;
  const p = pos.position;
  if (!p || (p.tokens.length === 0 && p.debtUsdg === 0n)) return <EmptyState title="No credit position" action={<Link href="/credit" className="text-sm font-semibold text-accent hover:underline">Open Credit</Link>} />;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-4">
        <Stat label="Debt" value={`${formatUnitsFixed(p.debtUsdg, 6, 2)}`} sub="USDG" />
        <Stat label="Borrow power" value={`$${formatFixed(p.borrowPowerUsdWad, 18, 2)}`} />
        <Stat label="Health" value={<HealthValue hfWad={p.totalDebtUsdWad === 0n ? null : p.healthFactorWad} />} />
      </div>
      <ul className="space-y-1 text-sm">
        {p.tokens.map((t, i) => {
          const tk = tokenByAddress(t);
          return (
            <li key={t} className="flex justify-between">
              <span>{tk?.symbol ?? t}</span>
              <span className="font-mono-num">{formatUnitsFixed(p.amountsRaw[i] ?? 0n, tk?.decimals ?? 18, 6)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function VaultSummary() {
  const { address } = useAccount();
  const v = useVaultStats(address);
  if (!v.deployed) return <NotDeployed contract="OrreryVault" />;
  if (v.isLoading) return <Skeleton className="h-20 w-full" />;
  if (v.isError || !v.stats) return <ErrorState message="Could not read OrreryVault." onRetry={() => void v.refetch()} />;
  if (v.stats.userShares === 0n) return <EmptyState title="0.00 USDG supplied" action={<Link href="/earn" className="text-sm font-semibold text-accent hover:underline">Supply USDG</Link>} />;
  return (
    <div className="grid grid-cols-3 gap-4">
      <Stat label="Position" value={formatUnitsFixed(v.stats.userAssets, 6, 2)} sub="USDG" />
      <Stat label="orUSDG shares" value={formatUnitsFixed(v.stats.userShares, 12, 4)} />
      <Stat label="Supply APR" value={pctRay(v.stats.supplyRateRay)} />
    </div>
  );
}

function HlPositions() {
  const { address } = useAccount();
  const hl = useHlUser(address);
  if (hl.isLoading) return <Skeleton className="h-24 w-full" />;
  if (hl.isError) return <ErrorState message="Hyperliquid API unreachable." onRetry={hl.refetch} />;
  const positions = hl.data?.clearinghouseState?.assetPositions.map((a) => a.position).filter((p) => dec(p.szi) !== 0n) ?? [];
  return (
    <div className="space-y-4">
      <AccountSummary user={hl.data} />
      {positions.length === 0 ? (
        <EmptyState title="No Hyperliquid perp positions" action={<Link href="/perps" className="text-sm font-semibold text-accent hover:underline">Open Perps</Link>} />
      ) : (
        <ul className="divide-y divide-border text-sm">
          {positions.map((p) => {
            const pnl = dec(p.unrealizedPnl) ?? 0n;
            return (
              <li key={p.coin} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/perps?coin=${encodeURIComponent(p.coin)}`} className="font-semibold hover:text-accent">
                  {p.coin}
                </Link>
                <span className={cx("font-mono-num", (dec(p.szi) ?? 0n) > 0n ? "text-positive" : "text-negative")}>{p.szi}</span>
                <span className="font-mono-num">entry {p.entryPx ?? "—"}</span>
                <span className={cx("font-mono-num", pnl >= 0n ? "text-positive" : "text-negative")}>${fmt(pnl, 2)}</span>
                <span className="font-mono-num text-warning">liq {p.liquidationPx ?? "—"}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function Portfolio() {
  const { address } = useAccount();
  return (
    <div>
      <PageHeader eyebrow="Unified account" title="Portfolio" />
      {!address ? (
        <ConnectPrompt body="Connect a wallet to see Robinhood Chain balances, credit, vault, OTC vesting and Hyperliquid positions in one place." />
      ) : (
        <NetworkGate>
          <div className="space-y-5">
            <Card title="Robinhood Chain spot balances">
              <SpotBalances />
            </Card>
            <SpotHedgePanel defaultOpen />
            <div className="grid gap-5 lg:grid-cols-2">
              <Card title="Credit">
                <CreditSummary />
              </Card>
              <Card title="orUSDG vault">
                <VaultSummary />
              </Card>
            </div>
            <Card title="Hyperliquid perps">
              <HlPositions />
            </Card>
            <Card title="OTC vesting claims">
              <VestingClaims />
            </Card>
          </div>
        </NetworkGate>
      )}
    </div>
  );
}
