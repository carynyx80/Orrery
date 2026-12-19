"use client";

import { useState } from "react";
import { useAccount, useReadContract } from "wagmi";
import { USDG, PARAMS } from "@orrery/shared";
import { Button, Card, ErrorState, NetworkGate, NotDeployed, Skeleton, Stat } from "@/components/ui";
import { Segmented } from "@/components/trade/Tabs";
import { AmountField, ConnectPrompt, Row } from "@/components/trade/fields";
import { TxStatus } from "@/components/trade/TxStatus";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { useVaultStats } from "@/hooks/trade/useCredit";
import { useRbhBalances } from "@/hooks/trade/useRbhReads";
import { orreryVaultAbi } from "@/lib/abis";
import { activeChain } from "@/config/chains";
import { formatFixed, formatUnitsFixed, formatBps, parseUnitsSafe } from "@/lib/format/wad";
import { RateCurve, pctRay } from "./RateCurve";

export function EarnVault() {
  const { address } = useAccount();
  const v = useVaultStats(address);
  const bal = useRbhBalances(address);
  const tx = useTxFlow();
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("");
  const [max, setMax] = useState(false);
  const raw = parseUnitsSafe(amount || "0", USDG.decimals);
  const usdgBal = bal.balances?.find((b) => b.token.address === USDG.address)?.raw;
  const shares = useReadContract({
    address: v.vault,
    abi: orreryVaultAbi,
    functionName: "convertToShares",
    args: [raw ?? 0n],
    chainId: activeChain.id,
    query: { enabled: !!v.vault && mode === "withdraw" && !!raw && raw > 0n },
  });
  const s = v.stats;

  let error: string | null = null;
  if (!raw || raw === 0n) error = "Enter an amount";
  else if (mode === "deposit" && usdgBal !== undefined && raw > usdgBal) error = "Insufficient USDG";
  else if (mode === "withdraw" && s && raw > s.userAssets) error = "Exceeds withdrawable";
  else if (mode === "withdraw" && !max && shares.data === undefined) error = "Computing shares…";

  async function submit() {
    if (!v.vault || !address || !raw) return;
    const ok =
      mode === "deposit"
        ? await tx.run({ address: v.vault, abi: orreryVaultAbi, functionName: "deposit", args: [raw, address], label: "Deposit USDG" }, [{ token: USDG.address, spender: v.vault, amount: raw }])
        : await tx.run({ address: v.vault, abi: orreryVaultAbi, functionName: "redeem", args: [max && s ? s.userShares : (shares.data ?? 0n), address, address], label: "Withdraw USDG" });
    if (ok) {
      setAmount("");
      setMax(false);
      void v.refetch();
      void bal.refetch();
    }
  }

  const utilPct = s ? Number(s.utilizationWad / 10n ** 14n) / 100 : 0;
  const liqPct = s && s.totalAssets > 0n ? Number((s.availableLiquidity * 10_000n) / s.totalAssets) / 100 : 0;

  return (
    <div className="space-y-5">
      <Card title="orUSDG vault · live">
        {!v.deployed ? (
          <NotDeployed contract="OrreryVault" />
        ) : v.isError ? (
          <ErrorState message="Could not read OrreryVault." onRetry={() => void v.refetch()} />
        ) : !s ? (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-5">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
              <Stat label="Total deposits" value={`${formatUnitsFixed(s.totalAssets, 6, 2)}`} sub="USDG" />
              <Stat label="Borrowed" value={`${formatUnitsFixed(s.totalBorrows, 6, 2)}`} sub="USDG" />
              <Stat label="Utilization" value={`${formatFixed(s.utilizationWad * 100n, 18, 2)}%`} />
              <Stat label="Supply APR" value={pctRay(s.supplyRateRay)} />
              <Stat label="Borrow APR" value={pctRay(s.borrowRateRay)} />
            </div>
            <div className="mt-5">
              <div className="mb-1 flex justify-between text-xs text-muted">
                <span>Available liquidity</span>
                <span className="font-mono-num text-fg">
                  {formatUnitsFixed(s.availableLiquidity, 6, 2)} USDG ({liqPct.toFixed(2)}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded bg-surface-2" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={liqPct} aria-label="Available vault liquidity">
                <div className="h-full bg-positive" style={{ width: `${liqPct}%` }} />
              </div>
              <div className="mt-1 text-xs text-muted">Utilization {utilPct.toFixed(2)}% · withdrawals are never paused; they are limited only by idle liquidity.</div>
            </div>
          </>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <Card title="Kinked utilization rate model">
          <RateCurve currentUtilWad={s?.utilizationWad} />
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-md border border-border bg-bg p-3">
              <div className="text-xs uppercase tracking-wider text-muted">Borrow interest split</div>
              <div className="mt-2 flex h-3 overflow-hidden rounded" aria-hidden>
                <div className="bg-accent-2" style={{ width: `${100 - PARAMS.reserveFactorBps / 100}%` }} />
                <div className="bg-accent" style={{ width: `${PARAMS.reserveFactorBps / 100}%` }} />
              </div>
              <div className="mt-2 flex justify-between text-xs">
                <span className="text-accent-2">{formatBps(10_000 - PARAMS.reserveFactorBps, 0)} to orUSDG lenders</span>
                <span className="text-accent">{formatBps(PARAMS.reserveFactorBps, 0)} to $ORRY burn</span>
              </div>
            </div>
            <div className="rounded-md border border-border bg-bg p-3 text-xs text-muted">
              Base {pctRay(PARAMS.vault.baseRateRay, 0)} APR, +{pctRay(PARAMS.vault.slope1Ray, 0)} up to the {formatFixed(PARAMS.vault.kinkUtilizationWad * 100n, 18, 0)}% kink, then +{pctRay(PARAMS.vault.slope2Ray, 0)} to 100%. Interest compounds per second.
            </div>
          </div>
        </Card>

        <Card title="Deposit / withdraw">
          {!v.deployed ? (
            <NotDeployed contract="OrreryVault" />
          ) : !address ? (
            <ConnectPrompt body="Connect a wallet to supply USDG and earn the vault rate." />
          ) : (
            <NetworkGate>
              <div className="space-y-3">
                <Segmented label="Vault action" value={mode} onChange={(m) => { setMode(m); setAmount(""); setMax(false); tx.reset(); }} options={[{ id: "deposit", label: "Deposit" }, { id: "withdraw", label: "Withdraw" }]} />
                <AmountField
                  label={mode === "deposit" ? "Deposit USDG" : "Withdraw USDG"}
                  value={amount}
                  onChange={(x) => {
                    setAmount(x);
                    setMax(false);
                  }}
                  suffix="USDG"
                  hint={mode === "deposit" ? (usdgBal !== undefined ? `Wallet ${formatUnitsFixed(usdgBal, 6, 2)}` : undefined) : s ? `Withdrawable ${formatUnitsFixed(s.userAssets, 6, 2)}` : undefined}
                  onMax={() => {
                    const val = mode === "deposit" ? usdgBal : s?.userAssets;
                    if (val !== undefined) {
                      setAmount(formatUnitsFixed(val, 6, 6).replace(/,/g, ""));
                      setMax(mode === "withdraw");
                    }
                  }}
                />
                {s && (
                  <div className="rounded-md border border-border bg-bg px-3 py-2">
                    <Row label="Your orUSDG shares" value={formatUnitsFixed(s.userShares, 12, 4)} />
                    <Row label="Your position" value={`${formatUnitsFixed(s.userAssets, 6, 2)} USDG`} />
                    <Row label="Current supply APR" value={pctRay(s.supplyRateRay)} />
                  </div>
                )}
                <Button className="w-full" disabled={!!error || tx.busy} onClick={() => void submit()}>
                  {tx.busy ? "Working…" : error ?? (mode === "deposit" ? "Deposit USDG" : "Withdraw USDG")}
                </Button>
                <TxStatus state={tx.state} onDismiss={tx.reset} />
              </div>
            </NetworkGate>
          )}
        </Card>
      </div>
    </div>
  );
}
