"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { TOKENS, COLLATERAL_RISK, USDG } from "@orrery/shared";
import { Card, Skeleton } from "@/components/ui";
import { AmountField, HealthValue, Row } from "@/components/trade/fields";
import { useChainlinkPrices, useRbhBalances, useStockStatus } from "@/hooks/trade/useRbhReads";
import { useCreditPosition } from "@/hooks/trade/useCredit";
import { simulateHealth, rawToWad, WAD, type SimPosition } from "@/lib/rbh/math";
import { formatFixed, formatUnitsFixed, parseUnitsSafe } from "@/lib/format/wad";

const COLLATERAL = TOKENS.filter((t) => COLLATERAL_RISK.some((r) => r.symbol === t.symbol) && t.creditCollateral);

interface SimRow {
  id: number;
  symbol: string;
  amount: string;
}

/** Interactive Health Factor & liquidation-price simulator (pure bigint client math; works before deployment). */
export function HealthSimulator() {
  const { address } = useAccount();
  const prices = useChainlinkPrices();
  const stocks = useStockStatus();
  const bal = useRbhBalances(address);
  const credit = useCreditPosition(address);
  const [rows, setRows] = useState<SimRow[]>([{ id: 1, symbol: "WETH", amount: "" }]);
  const [debt, setDebt] = useState("");
  const [shock, setShock] = useState(0);
  const seeded = useRef(false);

  useEffect(() => {
    if (seeded.current) return;
    if (credit.position && credit.position.tokens.length > 0) {
      seeded.current = true;
      setRows(
        credit.position.tokens.flatMap((addr, i) => {
          const t = COLLATERAL.find((x) => x.address.toLowerCase() === addr.toLowerCase());
          return t ? [{ id: i + 1, symbol: t.symbol, amount: formatUnitsFixed(credit.position!.amountsRaw[i] ?? 0n, t.decimals, 6).replace(/,/g, "") }] : [];
        }),
      );
      setDebt(formatUnitsFixed(credit.position.debtUsdg, USDG.decimals, 2).replace(/,/g, ""));
      return;
    }
    if (bal.balances) {
      const held = bal.balances.filter((b) => b.raw > 0n && COLLATERAL.some((c) => c.address === b.token.address));
      if (held.length > 0) {
        seeded.current = true;
        setRows(held.map((b, i) => ({ id: i + 1, symbol: b.token.symbol, amount: formatUnitsFixed(b.raw, b.token.decimals, 6).replace(/,/g, "") })));
      }
    }
  }, [credit.position, bal.balances]);

  const sim = useMemo(() => {
    const positions: SimPosition[] = [];
    for (const r of rows) {
      const t = COLLATERAL.find((x) => x.symbol === r.symbol);
      const risk = COLLATERAL_RISK.find((x) => x.symbol === r.symbol);
      const price = prices.prices?.[r.symbol]?.priceWad;
      const raw = parseUnitsSafe(r.amount || "0", t?.decimals ?? 18);
      if (!t || !risk || !price || raw === null) continue;
      const mult = t.isStock ? (stocks.statuses?.find((s) => s.token.address === t.address)?.multWad ?? WAD) : WAD;
      positions.push({ symbol: r.symbol, decimals: t.decimals, raw, priceWad: (price * BigInt(100 + shock)) / 100n, multWad: mult, ltvBps: risk.ltvBps, liqThresholdBps: risk.liqThresholdBps });
    }
    const debtRaw = parseUnitsSafe(debt || "0", USDG.decimals) ?? 0n;
    return simulateHealth(positions, rawToWad(debtRaw, USDG.decimals));
  }, [rows, debt, shock, prices.prices, stocks.statuses]);

  const debtWad = rawToWad(parseUnitsSafe(debt || "0", USDG.decimals) ?? 0n, USDG.decimals);
  const headroom = sim.borrowPowerUsdWad - debtWad;

  return (
    <Card title="Health factor & liquidation simulator">
      {prices.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-3">
            {rows.map((r, idx) => (
              <div key={r.id} className="flex items-end gap-2">
                <div className="w-32">
                  <label htmlFor={`sim-asset-${r.id}`} className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-muted">
                    Collateral {idx + 1}
                  </label>
                  <select
                    id={`sim-asset-${r.id}`}
                    value={r.symbol}
                    onChange={(e) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, symbol: e.target.value } : x)))}
                    className="min-h-[46px] w-full rounded-md border border-border bg-bg px-2 text-sm outline-none focus:border-accent"
                  >
                    {COLLATERAL.map((t) => (
                      <option key={t.symbol} value={t.symbol}>
                        {t.symbol}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex-1">
                  <AmountField
                    label="Amount"
                    value={r.amount}
                    onChange={(v) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, amount: v } : x)))}
                    hint={prices.prices?.[r.symbol] ? `$${formatFixed(prices.prices[r.symbol]!.priceWad, 18, 2)} · liq @ ${sim.liquidationPriceWad[r.symbol] != null ? `$${formatFixed(sim.liquidationPriceWad[r.symbol]!, 18, 2)}` : "—"}` : "no feed"}
                  />
                </div>
                {rows.length > 1 && (
                  <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} aria-label={`Remove collateral ${idx + 1}`} className="min-h-[46px] rounded-md px-3 text-muted hover:bg-surface-2 hover:text-fg">
                    ✕
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => setRows((rs) => [...rs, { id: Math.max(0, ...rs.map((x) => x.id)) + 1, symbol: COLLATERAL.find((c) => !rs.some((x) => x.symbol === c.symbol))?.symbol ?? "WETH", amount: "" }])}
              className="text-sm font-medium text-accent hover:underline"
            >
              + Add collateral
            </button>
            <AmountField label="USDG debt" value={debt} onChange={setDebt} suffix="USDG" />
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <label htmlFor="shock" className="font-medium uppercase tracking-wider text-muted">
                  Price shock (all collateral)
                </label>
                <span className={`font-mono-num ${shock < 0 ? "text-negative" : shock > 0 ? "text-positive" : "text-fg"}`}>
                  {shock > 0 ? "+" : ""}
                  {shock}%
                </span>
              </div>
              <input id="shock" type="range" min={-60} max={40} value={shock} onChange={(e) => setShock(Number(e.target.value))} className="w-full accent-[var(--orrery-accent)]" />
            </div>
          </div>
          <div className="rounded-md border border-border bg-bg p-4">
            <div className="text-xs uppercase tracking-wider text-muted">Health factor</div>
            <div className="mb-3 text-4xl">
              <HealthValue hfWad={sim.healthFactorWad} />
            </div>
            <Row label="Collateral value" value={`$${formatFixed(sim.collateralUsdWad, 18, 2)}`} />
            <Row label="Borrow power (LTV)" value={`$${formatFixed(sim.borrowPowerUsdWad, 18, 2)}`} />
            <Row label="Liquidation capacity" value={`$${formatFixed(sim.liqCapacityUsdWad, 18, 2)}`} />
            <Row label="Remaining borrow headroom" value={`$${formatFixed(headroom, 18, 2)}`} tone={headroom < 0n ? "negative" : undefined} />
            <p className="mt-3 text-xs text-muted">HF = Σ(value × liq. threshold) ÷ debt. Liquidation below 1.00. Uses live Chainlink prices and stock uiMultipliers.</p>
          </div>
        </div>
      )}
    </Card>
  );
}
