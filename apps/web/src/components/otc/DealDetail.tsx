"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount, useReadContract } from "wagmi";
import { zeroAddress, isAddress } from "viem";
import { Badge, Button, Card, EmptyState, ErrorState, NetworkGate, NotDeployed, Skeleton } from "@/components/ui";
import { AmountField, ConnectPrompt, PageHeader, Row } from "@/components/trade/fields";
import { TxStatus } from "@/components/trade/TxStatus";
import { useOtcDeal, otcSource } from "@/hooks/trade/useOtc";
import { useRbhBalances } from "@/hooks/trade/useRbhReads";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { orreryOTCAbi as orreryOtcAbi } from "@orrery/shared";
import { orreryAddress } from "@/lib/contracts";
import { activeChain, explorerAddress } from "@/config/chains";
import { formatFixed, formatUnitsFixed, parseUnitsSafe } from "@/lib/format/wad";
import { formatDate, formatDuration } from "@/lib/format/time";
import { shortAddress } from "@/lib/format/address";
import type { Addr } from "@/lib/rbh/tokens";
import { PremiumTag, ReleaseCurve, dealPriceWad, dealStatus, premiumBps, tokenMeta, useOracleRate, vestingLabel } from "./otcShared";

function referrer(): Addr {
  try {
    const r = localStorage.getItem("orrery_referrer");
    if (r && isAddress(r)) return r;
  } catch {
    /* storage unavailable */
  }
  return zeroAddress;
}

export function DealDetail({ dealIdParam }: { dealIdParam: string }) {
  const valid = /^\d+$/.test(dealIdParam);
  const dealId = valid ? BigInt(dealIdParam) : null;
  const otc = orreryAddress("OrreryOTC");
  const { address } = useAccount();
  const q = useOtcDeal(dealId);
  const bal = useRbhBalances(address);
  const oracle = useOracleRate();
  const tx = useTxFlow();
  const [fill, setFill] = useState("");
  const [copied, setCopied] = useState(false);
  const fillRawEarly = q.data ? (parseUnitsSafe(fill || "0", tokenMeta(q.data.sellToken)?.decimals ?? 18) ?? 0n) : 0n;
  // The taker approves buyToken to OrreryOTC for exactly quoteFill(...).buyAmountDue (incl. the protocol fee).
  const quote = useReadContract({
    address: otc,
    abi: orreryOtcAbi,
    functionName: "quoteFill",
    args: dealId !== null ? [dealId, fillRawEarly] : undefined,
    chainId: activeChain.id,
    query: { enabled: !!otc && dealId !== null && fillRawEarly > 0n && !!q.data },
  });

  const header = <PageHeader eyebrow="OTC block deal" title={valid ? `Deal #${dealIdParam}` : "Deal"}><Link href="/otc" className="text-sm text-muted hover:text-fg">← Back to OTC Desk</Link></PageHeader>;
  if (!valid) return <>{header}<EmptyState title="Invalid deal id" /></>;
  if (otcSource() === "none") return <>{header}<NotDeployed contract="OrreryOTC" /></>;
  if (q.isLoading) return <>{header}<Skeleton className="h-64 w-full" /></>;
  if (q.isError) return <>{header}<ErrorState message="Could not load this deal." onRetry={() => void q.refetch()} /></>;
  const d = q.data;
  if (!d) return <>{header}<EmptyState title={`Deal #${dealIdParam} does not exist`} /></>;

  const st = tokenMeta(d.sellToken);
  const bt = tokenMeta(d.buyToken);
  const sDec = st?.decimals ?? 18;
  const bDec = bt?.decimals ?? 18;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const status = dealStatus(d, now);
  const price = dealPriceWad(d.totalSellAmount, sDec, d.totalBuyAmount, bDec);
  const isPrivate = d.allowedTaker.toLowerCase() !== zeroAddress;
  const isMaker = !!address && d.maker.toLowerCase() === address.toLowerCase();
  const allowed = !isPrivate || (!!address && d.allowedTaker.toLowerCase() === address.toLowerCase());
  const fillRaw = parseUnitsSafe(fill || "0", sDec) ?? 0n;
  const quoted = fillRaw > 0n && quote.data ? quote.data : undefined;
  const due = quoted?.[0] ?? 0n;
  const fee = quoted?.[1] ?? 0n;
  const buyBal = bal.balances?.find((b) => b.token.address.toLowerCase() === d.buyToken.toLowerCase())?.raw;

  let error: string | null = null;
  if (status !== "open") error = `Deal ${status}`;
  else if (!allowed) error = "Private deal: not your invite";
  else if (isMaker) error = "You are the maker";
  else if (fillRaw === 0n) error = "Enter a fill amount";
  else if (fillRaw > d.remainingSellAmount) error = "Exceeds remaining size";
  else if (fillRaw < d.minFillAmount && fillRaw !== d.remainingSellAmount) error = "Below minimum fill";
  else if (quote.isError) error = "Could not quote this fill";
  else if (!quoted) error = "Quoting…";
  else if (buyBal !== undefined && due > buyBal) error = `Insufficient ${bt?.symbol ?? "balance"}`;

  return (
    <>
      {header}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          <Card title="Terms" action={<div className="flex gap-2">{isPrivate && <Badge tone="accent">Private invite</Badge>}<Badge tone={status === "open" ? "positive" : "neutral"}>{status}</Badge></div>}>
            <div className="grid gap-x-8 md:grid-cols-2">
              <div>
                <Row label="Selling" value={`${formatUnitsFixed(d.totalSellAmount, sDec, 6)} ${st?.symbol ?? shortAddress(d.sellToken)}`} />
                <Row label="Remaining" value={`${formatUnitsFixed(d.remainingSellAmount, sDec, 6)}`} />
                <Row label="Minimum fill" value={`${formatUnitsFixed(d.minFillAmount, sDec, 6)}`} />
                <Row label="Price" value={`${formatFixed(price, 18, 6)} ${bt?.symbol ?? ""}`} />
                <Row label="vs live Chainlink" value={<PremiumTag bps={premiumBps(price, oracle(st, bt))} />} />
              </div>
              <div>
                <Row label="Maker" value={<a className="underline underline-offset-2" href={explorerAddress(d.maker)} target="_blank" rel="noreferrer">{shortAddress(d.maker)}</a>} />
                <Row label="Counterparty" value={isPrivate ? shortAddress(d.allowedTaker) : "Anyone"} />
                <Row label="Expires" value={`${formatDate(Number(d.expiry))}${status === "open" ? ` (${formatDuration(Number(d.expiry - now))})` : ""}`} />
                <Row label="Delivery" value={vestingLabel(d.cliffDuration, d.vestingDuration)} />
              </div>
            </div>
            <div className="mt-4 h-2 overflow-hidden rounded bg-surface-2" role="meter" aria-label="Filled share of deal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={d.totalSellAmount === 0n ? 0 : Number(((d.totalSellAmount - d.remainingSellAmount) * 100n) / d.totalSellAmount)}>
              <div className="h-full bg-accent" style={{ width: `${d.totalSellAmount === 0n ? 0 : Number(((d.totalSellAmount - d.remainingSellAmount) * 10_000n) / d.totalSellAmount) / 100}%` }} />
            </div>
          </Card>
          {(d.cliffDuration > 0n || d.vestingDuration > 0n) && (
            <Card title="Release curve for fills">
              <ReleaseCurve cliffSec={Number(d.cliffDuration)} vestSec={Number(d.vestingDuration)} />
            </Card>
          )}
        </div>
        <Card title="Fill this deal">
          <NetworkGate>
            {!otc ? (
              <NotDeployed contract="OrreryOTC" />
            ) : !address ? (
              <ConnectPrompt body="Connect a wallet to fill this deal." />
            ) : (
              <div className="space-y-3">
                <AmountField label={`Fill amount (${st?.symbol ?? "tokens"})`} value={fill} onChange={setFill} onMax={() => setFill(formatUnitsFixed(d.remainingSellAmount, sDec, sDec).replace(/,/g, ""))} hint={`Remaining ${formatUnitsFixed(d.remainingSellAmount, sDec, 4)}`} />
                <div className="rounded-md border border-border bg-bg px-3 py-2">
                  <Row label="You pay" value={`${formatUnitsFixed(due, bDec, 6)} ${bt?.symbol ?? ""}`} />
                  <Row label="of which protocol fee (to burn)" value={`${formatUnitsFixed(fee, bDec, 6)}`} tone="muted" />
                  <Row label="You receive" value={d.cliffDuration === 0n && d.vestingDuration === 0n ? `${fill || "0"} ${st?.symbol ?? ""} now` : `${fill || "0"} ${st?.symbol ?? ""} vesting`} />
                </div>
                <Button
                  className="w-full"
                  disabled={!!error || tx.busy}
                  onClick={() =>
                    void tx
                      .run({ address: otc, abi: orreryOtcAbi, functionName: "fillDeal", args: [d.dealId, fillRaw, referrer()], label: `Fill deal #${d.dealId}` }, [{ token: d.buyToken, spender: otc, amount: due }])
                      .then((ok) => {
                        if (ok) {
                          setFill("");
                          void q.refetch();
                          void bal.refetch();
                        }
                      })
                  }
                >
                  {tx.busy ? "Working…" : error ?? "Fill deal"}
                </Button>
                {isMaker && status === "open" && (
                  <Button variant="danger" className="w-full" disabled={tx.busy} onClick={() => void tx.run({ address: otc, abi: orreryOtcAbi, functionName: "cancelDeal", args: [d.dealId], label: "Cancel deal" }).then((ok) => ok && void q.refetch())}>
                    Cancel & refund remaining
                  </Button>
                )}
                <TxStatus state={tx.state} onDismiss={tx.reset} />
              </div>
            )}
          </NetworkGate>
          <Button
            variant="secondary"
            className="mt-4 w-full"
            onClick={() => {
              void navigator.clipboard.writeText(window.location.href).then(() => setCopied(true));
            }}
          >
            {copied ? "Link copied" : "Copy shareable link"}
          </Button>
        </Card>
      </div>
    </>
  );
}
