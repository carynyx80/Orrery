"use client";

import Link from "next/link";
import { Badge } from "@/components/ui";
import { formatFixed, formatUnitsFixed } from "@/lib/format/wad";
import { formatDuration } from "@/lib/format/time";
import { shortAddress } from "@/lib/format/address";
import type { OtcDeal } from "@/hooks/trade/useOtc";
import { PremiumTag, dealPriceWad, dealStatus, premiumBps, tokenMeta, useOracleRate, vestingLabel } from "./otcShared";

export function DealTable({ deals, showStatus }: { deals: OtcDeal[]; showStatus?: boolean }) {
  const oracle = useOracleRate();
  const now = BigInt(Math.floor(Date.now() / 1000));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
          <tr>
            {["Deal", "Selling", "Remaining", "Price", "vs oracle", "Min fill", "Delivery", showStatus ? "Status" : "Expires", ""].map((h) => (
              <th key={h} className="py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {deals.map((d) => {
            const st = tokenMeta(d.sellToken);
            const bt = tokenMeta(d.buyToken);
            const sDec = st?.decimals ?? 18;
            const bDec = bt?.decimals ?? 18;
            const price = dealPriceWad(d.totalSellAmount, sDec, d.totalBuyAmount, bDec);
            const status = dealStatus(d, now);
            return (
              <tr key={d.dealId.toString()} className="border-t border-border">
                <td className="font-mono-num py-2.5">
                  #{d.dealId.toString()}
                  <div className="text-[11px] text-muted">{shortAddress(d.maker)}</div>
                </td>
                <td className="font-semibold">
                  {st?.symbol ?? shortAddress(d.sellToken)} {st?.lowLiquidity && <Badge tone="warning">Low liq.</Badge>}
                </td>
                <td className="font-mono-num">
                  {formatUnitsFixed(d.remainingSellAmount, sDec, 4)} / {formatUnitsFixed(d.totalSellAmount, sDec, 4)}
                </td>
                <td className="font-mono-num">
                  {formatFixed(price, 18, 4)} {bt?.symbol ?? shortAddress(d.buyToken)}
                </td>
                <td>
                  <PremiumTag bps={premiumBps(price, oracle(st, bt))} />
                </td>
                <td className="font-mono-num">{formatUnitsFixed(d.minFillAmount, sDec, 4)}</td>
                <td className="text-xs">{vestingLabel(d.cliffDuration, d.vestingDuration)}</td>
                <td className="font-mono-num text-xs">
                  {showStatus ? <Badge tone={status === "open" ? "positive" : status === "filled" ? "accent" : "neutral"}>{status}</Badge> : status === "open" ? formatDuration(Number(d.expiry - now)) : status}
                </td>
                <td className="text-right">
                  <Link href={`/otc/${d.dealId.toString()}`} className="inline-flex min-h-[32px] items-center rounded-md border border-border px-3 text-xs font-semibold hover:border-accent">
                    {status === "open" ? "View & fill" : "View"}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
