"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { isAddress, zeroAddress } from "viem";
import { TOKENS, PARAMS, type RbhToken } from "@orrery/shared";
import { Modal } from "@/components/trade/Modal";
import { AmountField, Row } from "@/components/trade/fields";
import { TokenSelect } from "@/components/trade/TokenSelect";
import { TxStatus } from "@/components/trade/TxStatus";
import { Badge, Button, NotDeployed, cx } from "@/components/ui";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { useRbhBalances } from "@/hooks/trade/useRbhReads";
import { orreryOTCAbi as orreryOtcAbi } from "@orrery/shared";
import { orreryAddress } from "@/lib/contracts";
import { formatFixed, formatUnitsFixed, parseUnitsSafe } from "@/lib/format/wad";
import { rawToWad, WAD } from "@/lib/rbh/math";
import { PremiumTag, ReleaseCurve, premiumBps, useOracleRate } from "./otcShared";
import type { Addr } from "@/lib/rbh/tokens";

const STEPS = ["Asset & size", "Price & fills", "Delivery & access", "Review"] as const;

export function CreateDealWizard({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const otc = orreryAddress("OrreryOTC");
  const { address } = useAccount();
  const bal = useRbhBalances(address);
  const oracle = useOracleRate();
  const tx = useTxFlow();
  const [step, setStep] = useState(0);
  const [sell, setSell] = useState<RbhToken>(TOKENS.find((t) => t.symbol === "TSLA")!);
  const [buy, setBuy] = useState<RbhToken>(TOKENS.find((t) => t.symbol === "USDG")!);
  const [size, setSize] = useState("");
  const [price, setPrice] = useState("");
  const [minFill, setMinFill] = useState("");
  const [expiryDays, setExpiryDays] = useState("7");
  const [cliffDays, setCliffDays] = useState("0");
  const [vestDays, setVestDays] = useState("0");
  const [taker, setTaker] = useState("");
  const [createdId, setCreatedId] = useState<bigint | null>(null);

  const sizeRaw = parseUnitsSafe(size || "0", sell.decimals) ?? 0n;
  const priceWadIn = parseUnitsSafe(price || "0", 18) ?? 0n;
  const totalBuy = (((rawToWad(sizeRaw, sell.decimals) * priceWadIn) / WAD) * 10n ** BigInt(buy.decimals)) / WAD;
  const minRaw = parseUnitsSafe(minFill || "0", sell.decimals) ?? 0n;
  const oracleRate = oracle(sell, buy);
  const prem = priceWadIn > 0n ? premiumBps(priceWadIn, oracleRate) : null;
  const cliffSec = Math.round(Number(cliffDays || "0") * 86400);
  const vestSec = Math.round(Number(vestDays || "0") * 86400);
  const sellBal = bal.balances?.find((b) => b.token.address === sell.address)?.raw;
  const takerValid = taker === "" || isAddress(taker);

  const stepError = [
    sizeRaw === 0n ? "Enter a size" : sell.address === buy.address ? "Sell and buy tokens must differ" : sellBal !== undefined && sizeRaw > sellBal ? `Insufficient ${sell.symbol}` : null,
    priceWadIn === 0n ? "Enter a price" : totalBuy === 0n ? "Price too small" : minRaw === 0n || minRaw > sizeRaw ? "Min fill must be > 0 and ≤ size" : !(Number(expiryDays) > 0) ? "Set an expiry" : null,
    !takerValid ? "Invalid taker address" : address && taker.toLowerCase() === address.toLowerCase() ? "Taker cannot be your own address" : null,
    null,
  ][step];

  async function create() {
    if (!otc) return;
    const expiry = BigInt(Math.floor(Date.now() / 1000) + Math.round(Number(expiryDays) * 86400));
    const res = await tx.run(
      {
        address: otc,
        abi: orreryOtcAbi,
        functionName: "createDeal",
        // OrreryOTC.createDeal(allowedTaker, sellToken, totalSellAmount, minFillAmount, buyToken, totalBuyAmount, expiry, cliffDuration, vestingDuration)
        args: [(taker || zeroAddress) as Addr, sell.address, sizeRaw, minRaw, buy.address, totalBuy, expiry, BigInt(cliffSec), BigInt(vestSec)],
        label: "Create OTC deal",
      },
      [{ token: sell.address, spender: otc, amount: sizeRaw }],
    );
    if (res) {
      setCreatedId(typeof res.result === "bigint" ? res.result : null);
      onCreated();
    }
  }

  const shareUrl = createdId !== null && typeof window !== "undefined" ? `${window.location.origin}/otc/${createdId.toString()}` : null;

  return (
    <Modal open={open} onClose={onClose} title="Create OTC block deal" wide>
      <>
          <ol className="mb-5 grid grid-cols-4 gap-2" aria-label="Wizard steps">
            {STEPS.map((s, i) => (
              <li key={s} aria-current={i === step ? "step" : undefined} className={cx("border-t-2 pt-2 text-xs", i <= step ? "border-accent text-fg" : "border-border text-muted")}>
                {i + 1}. {s}
              </li>
            ))}
          </ol>

          {step === 0 && (
            <div className="space-y-4">
              <div className="flex items-end gap-2">
                <TokenSelect label="Token to sell" value={sell} onChange={setSell} />
                <div className="flex-1">
                  <AmountField label="Total size" value={size} onChange={setSize} hint={sellBal !== undefined ? `Wallet ${formatUnitsFixed(sellBal, sell.decimals, 4)}` : undefined} onMax={sellBal !== undefined ? () => setSize(formatUnitsFixed(sellBal, sell.decimals, sell.decimals).replace(/,/g, "")) : undefined} />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm text-muted">Settle in</span>
                <TokenSelect label="Token you receive" value={buy} onChange={setBuy} exclude={sell.address} />
              </div>
              {sell.lowLiquidity && <Badge tone="warning">Low-liquidity asset: OTC only</Badge>}
              <p className="text-xs text-muted">Pasting any hard-denied address in the selector is blocked; only verified Robinhood Chain tokens can be escrowed.</p>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <AmountField label={`Price per ${sell.symbol} (in ${buy.symbol})`} value={price} onChange={setPrice} hint={oracleRate ? `Oracle ${formatFixed(oracleRate, 18, 4)}` : "No oracle pair"} onMax={oracleRate ? () => setPrice(formatFixed(oracleRate, 18, 6).replace(/,/g, "")) : undefined} />
              <div className="flex items-center justify-between rounded-md border border-border bg-bg px-3 py-2 text-sm">
                <span className="text-muted">vs live Chainlink</span>
                <PremiumTag bps={prem} />
              </div>
              {oracleRate && (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Set price relative to oracle">
                  {[-10, -5, -2, 0, 2, 5].map((p) => (
                    <button key={p} type="button" onClick={() => setPrice(formatFixed((oracleRate * BigInt(10_000 + p * 100)) / 10_000n, 18, 6).replace(/,/g, ""))} className="font-mono-num min-h-[32px] rounded border border-border px-2 text-xs text-muted hover:border-accent hover:text-fg">
                      {p > 0 ? "+" : ""}
                      {p}%
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <AmountField label={`Minimum fill (${sell.symbol})`} value={minFill} onChange={setMinFill} onMax={() => setMinFill(size)} />
                <AmountField label="Expires in (days)" value={expiryDays} onChange={setExpiryDays} />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <AmountField label="Cliff (days)" value={cliffDays} onChange={setCliffDays} />
                <AmountField label="Linear vesting (days)" value={vestDays} onChange={setVestDays} />
              </div>
              <div className="rounded-md border border-border bg-bg p-3">
                <ReleaseCurve cliffSec={cliffSec} vestSec={vestSec} />
              </div>
              <div>
                <label htmlFor="taker" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-muted">
                  Private counterparty (optional)
                </label>
                <input id="taker" value={taker} onChange={(e) => setTaker(e.target.value.trim())} placeholder="0x… leave empty for the public board" aria-invalid={!takerValid || undefined} className="font-mono-num min-h-[44px] w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-accent" />
                <p className="mt-1 text-xs text-muted">A private deal is hidden from the public board and fillable only by this address via its shareable /otc link.</p>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <div className="rounded-md border border-border bg-bg px-3 py-2">
                <Row label="You escrow" value={`${size} ${sell.symbol}`} />
                <Row label="You receive at full fill (before fee)" value={`${formatUnitsFixed(totalBuy, buy.decimals, 6)} ${buy.symbol}`} />
                <Row label={`Protocol fee (${(PARAMS.otcFeeBps / 100).toFixed(2)}% of proceeds, to burn)`} value={`${formatUnitsFixed((totalBuy * BigInt(PARAMS.otcFeeBps) + 9_999n) / 10_000n, buy.decimals, 6)} ${buy.symbol}`} />
                <Row label="Price vs oracle" value={<PremiumTag bps={prem} />} />
                <Row label="Minimum fill" value={`${minFill} ${sell.symbol}`} />
                <Row label="Delivery" value={cliffSec === 0 && vestSec === 0 ? "Instant" : `${cliffDays}d cliff + ${vestDays}d linear`} />
                <Row label="Access" value={taker ? "Private link" : "Public board"} />
              </div>
              {shareUrl ? (
                <div role="status" className="rounded-md border border-positive/40 bg-positive/5 p-3 text-sm">
                  <div className="mb-1 font-semibold text-positive">Deal #{createdId!.toString()} created</div>
                  <div className="font-mono-num break-all text-xs">{shareUrl}</div>
                  <div className="mt-2 flex gap-2">
                    <Button variant="secondary" className="min-h-[32px] px-3 text-xs" onClick={() => void navigator.clipboard.writeText(shareUrl)}>
                      Copy link
                    </Button>
                    <Link href={`/otc/${createdId!.toString()}`} className="inline-flex min-h-[32px] items-center rounded-md border border-border px-3 text-xs font-semibold">
                      Open deal
                    </Link>
                  </div>
                </div>
              ) : !otc ? (
                <NotDeployed contract="OrreryOTC" />
              ) : (
                <Button className="w-full" disabled={tx.busy || !address} onClick={() => void create()}>
                  {!address ? "Connect a wallet" : tx.busy ? "Working…" : `Approve & escrow ${sell.symbol}`}
                </Button>
              )}
              <TxStatus state={tx.state} onDismiss={tx.reset} />
            </div>
          )}

          <div className="mt-6 flex justify-between">
            <Button variant="ghost" onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>
              {step === 0 ? "Cancel" : "Back"}
            </Button>
            {step < 3 && (
              <Button onClick={() => setStep(step + 1)} disabled={!!stepError}>
                {stepError ?? "Continue"}
              </Button>
            )}
          </div>
      </>
    </Modal>
  );
}
