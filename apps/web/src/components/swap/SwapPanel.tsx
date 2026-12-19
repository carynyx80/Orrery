"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { encodeAbiParameters, isAddress, zeroAddress } from "viem";
import { TOKENS, PARAMS, type RbhToken } from "@orrery/shared";
import { Button, Card, NetworkGate, NotDeployed, Skeleton, cx } from "@/components/ui";
import { AmountField, Row } from "@/components/trade/fields";
import { TokenSelect, TokenBadges } from "@/components/trade/TokenSelect";
import { TxStatus } from "@/components/trade/TxStatus";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { useRbhBalances, useChainlinkPrices } from "@/hooks/trade/useRbhReads";
import { useV4Quote } from "@/hooks/trade/useV4Quote";
import { orrerySwapRouterAbi } from "@orrery/shared";
import { v4HopTupleAbi } from "@/lib/abis";
import { orreryAddress } from "@/lib/contracts";
import { formatFixed, formatUnitsFixed, formatBps, parseUnitsSafe } from "@/lib/format/wad";
import { rawToWad, WAD } from "@/lib/rbh/math";
import type { Addr } from "@/lib/rbh/tokens";
import { ConnectButton } from "@rainbow-me/rainbowkit";

const SLIPPAGES = [10, 50, 100] as const;

function storedReferrer(): Addr {
  try {
    const r = localStorage.getItem("orrery_referrer");
    if (r && isAddress(r)) return r;
  } catch {
    /* storage unavailable */
  }
  return zeroAddress;
}

export function SwapPanel() {
  const { address } = useAccount();
  const router = orreryAddress("OrrerySwapRouter");
  const bal = useRbhBalances(address);
  const prices = useChainlinkPrices();
  const tx = useTxFlow();
  const [tokenIn, setTokenIn] = useState<RbhToken>(TOKENS.find((t) => t.symbol === "USDG")!);
  const [tokenOut, setTokenOut] = useState<RbhToken>(TOKENS.find((t) => t.symbol === "WETH")!);
  const [amount, setAmount] = useState("");
  const [slippageBps, setSlippageBps] = useState<number>(50);
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(amount), 350);
    return () => clearTimeout(t);
  }, [amount]);

  const amountIn = parseUnitsSafe(debounced || "0", tokenIn.decimals);
  const quote = useV4Quote(tokenIn.address, tokenOut.address, amountIn && amountIn > 0n ? amountIn : null);
  const q = quote.data;
  const feeOut = q ? (q.amountOut * BigInt(PARAMS.swapFeeBps) + 9_999n) / 10_000n : 0n;
  const netOut = q ? q.amountOut - feeOut : 0n;
  const minOut = (netOut * BigInt(10_000 - slippageBps)) / 10_000n;
  const inBal = bal.balances?.find((b) => b.token.address === tokenIn.address)?.raw;
  const typedRaw = parseUnitsSafe(amount || "0", tokenIn.decimals);

  // Oracle cross-check: execution rate vs Chainlink-implied rate (both tokens must have verified feeds).
  const pIn = prices.prices?.[tokenIn.symbol]?.priceWad;
  const pOut = prices.prices?.[tokenOut.symbol]?.priceWad;
  let oracleDevBps: number | null = null;
  if (q && pIn && pOut && amountIn && netOut > 0n) {
    const usdIn = (rawToWad(amountIn, tokenIn.decimals) * pIn) / WAD;
    const usdOut = (rawToWad(netOut, tokenOut.decimals) * pOut) / WAD;
    if (usdIn > 0n) oracleDevBps = Number(((usdOut - usdIn) * 10_000n) / usdIn);
  }

  let error: string | null = null;
  if (!typedRaw || typedRaw === 0n) error = "Enter an amount";
  else if (address && inBal !== undefined && typedRaw > inBal) error = `Insufficient ${tokenIn.symbol}`;
  else if (debounced !== amount || quote.isLoading) error = "Fetching quote…";
  else if (quote.isError) error = "Quote failed";
  else if (!q) error = "No pool found";

  async function swap() {
    if (!router || !address || !q || !amountIn) return;
    const v4Path = encodeAbiParameters(v4HopTupleAbi, [[{ intermediateCurrency: tokenOut.address, fee: q.poolKey.fee, tickSpacing: q.poolKey.tickSpacing, hooks: q.poolKey.hooks, hookData: "0x" }]]);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
    const ok = await tx.run(
      { address: router, abi: orrerySwapRouterAbi, functionName: "swapExactInput", args: [tokenIn.address, amountIn, tokenOut.address, minOut, address, deadline, storedReferrer(), v4Path], label: `Swap ${tokenIn.symbol} → ${tokenOut.symbol}` },
      [{ token: tokenIn.address, spender: router, amount: amountIn }],
    );
    if (ok) {
      setAmount("");
      void bal.refetch();
    }
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card title="Swap · Uniswap v4 on Robinhood Chain">
        <NetworkGate>
          <div className="space-y-2">
            <div className="rounded-md border border-border bg-bg p-3">
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <AmountField
                    label="You pay"
                    value={amount}
                    onChange={setAmount}
                    hint={inBal !== undefined ? `Balance ${formatUnitsFixed(inBal, tokenIn.decimals, 6)}` : undefined}
                    onMax={inBal !== undefined ? () => setAmount(formatUnitsFixed(inBal, tokenIn.decimals, tokenIn.decimals).replace(/,/g, "")) : undefined}
                  />
                </div>
                <TokenSelect label="Token to pay" value={tokenIn} onChange={(t) => (t.address === tokenOut.address ? (setTokenOut(tokenIn), setTokenIn(t)) : setTokenIn(t))} />
              </div>
              <div className="mt-2"><TokenBadges token={tokenIn} /></div>
            </div>
            <div className="flex justify-center">
              <button
                type="button"
                aria-label="Flip tokens"
                onClick={() => {
                  setTokenIn(tokenOut);
                  setTokenOut(tokenIn);
                  setAmount("");
                }}
                className="-my-4 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface-2 text-muted hover:border-accent hover:text-fg"
              >
                ↓↑
              </button>
            </div>
            <div className="rounded-md border border-border bg-bg p-3">
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">You receive (after 0.10% fee)</div>
              <div className="flex items-center gap-2">
                <div className="font-mono-num min-h-[44px] flex-1 truncate py-2 text-lg">
                  {quote.isLoading ? <Skeleton className="h-6 w-32" /> : q ? formatUnitsFixed(netOut, tokenOut.decimals, 6) : <span className="text-muted">0.00</span>}
                </div>
                <TokenSelect label="Token to receive" value={tokenOut} onChange={(t) => (t.address === tokenIn.address ? (setTokenIn(tokenOut), setTokenOut(t)) : setTokenOut(t))} />
              </div>
              <div className="mt-2"><TokenBadges token={tokenOut} /></div>
            </div>
          </div>

          {amountIn !== null && amountIn > 0n && !quote.isLoading && !q && !quote.isError && (
            <div role="status" className="mt-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-warning">
              No Uniswap v4 pool found for {tokenIn.symbol}/{tokenOut.symbol} in the default pool keys (0.01%, 0.05%, 0.30%, 1.00% fee tiers, no hooks), or the pool lacks liquidity for this size.
            </div>
          )}
          {quote.isError && (
            <div role="alert" className="mt-3 flex items-center justify-between rounded-md border border-negative/40 bg-negative/5 p-3 text-sm text-negative">
              Could not reach the V4Quoter.
              <Button variant="ghost" onClick={() => void quote.refetch()}>Retry</Button>
            </div>
          )}

          <div className="mt-4">
            {!address ? (
              <ConnectButton.Custom>{({ openConnectModal }) => <Button className="w-full" onClick={openConnectModal}>Connect wallet</Button>}</ConnectButton.Custom>
            ) : !router ? (
              <Button className="w-full" disabled>
                Swap router not deployed
              </Button>
            ) : (
              <Button className="w-full" disabled={!!error || tx.busy} onClick={() => void swap()}>
                {tx.busy ? "Working…" : error ?? `Swap ${tokenIn.symbol} for ${tokenOut.symbol}`}
              </Button>
            )}
            <TxStatus state={tx.state} onDismiss={tx.reset} />
            {!router && (
              <div className="mt-4">
                <NotDeployed contract="OrrerySwapRouter" />
              </div>
            )}
          </div>
        </NetworkGate>
      </Card>

      <div className="space-y-5">
        <Card title="Route & costs">
          {q ? (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Route">
                <span className="rounded border border-border px-2 py-1 font-semibold">{tokenIn.symbol}</span>
                <span aria-hidden className="text-muted">→</span>
                <span className="font-mono-num rounded border border-accent/40 px-2 py-1 text-xs text-accent">v4 · {(q.poolKey.fee / 10_000).toFixed(2)}% pool</span>
                <span aria-hidden className="text-muted">→</span>
                <span className="rounded border border-border px-2 py-1 font-semibold">{tokenOut.symbol}</span>
              </div>
              <Row label="Rate" value={amountIn ? `1 ${tokenIn.symbol} = ${formatFixed((rawToWad(netOut, tokenOut.decimals) * WAD) / rawToWad(amountIn, tokenIn.decimals), 18, 6)} ${tokenOut.symbol}` : "—"} />
              <Row label="Price impact" value={q.priceImpactBps === null ? "—" : `${formatBps(Math.max(0, q.priceImpactBps))}`} tone={q.priceImpactBps !== null && q.priceImpactBps > 300 ? "negative" : q.priceImpactBps !== null && q.priceImpactBps > 100 ? "warning" : undefined} />
              {oracleDevBps !== null && <Row label="vs Chainlink oracle" value={`${oracleDevBps >= 0 ? "+" : ""}${formatBps(oracleDevBps)}`} tone={oracleDevBps < -300 ? "negative" : undefined} />}
              <Row label={`Orrery fee (${formatBps(PARAMS.swapFeeBps)}, to FeeBurnRouter)`} value={`${formatUnitsFixed(feeOut, tokenOut.decimals, 6)} ${tokenOut.symbol}`} />
              <Row label={`Minimum received (${formatBps(slippageBps)} slippage)`} value={`${formatUnitsFixed(minOut, tokenOut.decimals, 6)} ${tokenOut.symbol}`} />
              <Row label="Quoter gas estimate" value={q.gasEstimate.toString()} tone="muted" />
            </>
          ) : (
            <p className="text-sm text-muted">Enter an amount to fetch a live V4Quoter quote.</p>
          )}
        </Card>
        <Card title="Slippage tolerance">
          <div role="radiogroup" aria-label="Slippage tolerance" className="grid grid-cols-3 gap-2">
            {SLIPPAGES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={slippageBps === s} onClick={() => setSlippageBps(s)} className={cx("font-mono-num min-h-[40px] rounded-md border text-sm", slippageBps === s ? "border-accent text-accent" : "border-border text-muted hover:text-fg")}>
                {formatBps(s, 1)}
              </button>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
