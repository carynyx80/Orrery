"use client";

import { useState } from "react";
import { useAccount } from "wagmi";
import { maxUint256 } from "viem";
import { TOKENS, USDG, PARAMS, type RbhToken } from "@orrery/shared";
import { Button, NetworkGate, NotDeployed } from "@/components/ui";
import { Segmented } from "@/components/trade/Tabs";
import { AmountField, ConnectPrompt, HealthValue, Row } from "@/components/trade/fields";
import { TxStatus } from "@/components/trade/TxStatus";
import { TokenSelect } from "@/components/trade/TokenSelect";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { useCreditPosition } from "@/hooks/trade/useCredit";
import { useRbhBalances } from "@/hooks/trade/useRbhReads";
import { useV4Quote } from "@/hooks/trade/useV4Quote";
import { orreryCreditAbi } from "@orrery/shared";
import { orreryAddress } from "@/lib/contracts";
import { formatFixed, formatUnitsFixed, parseUnitsSafe } from "@/lib/format/wad";
import type { Addr } from "@/lib/rbh/tokens";

export type CreditMode = "depositBorrow" | "deposit" | "borrow" | "repay" | "withdraw" | "borrowSwap";

const COLLATERAL = TOKENS.filter((t) => t.creditCollateral);

/** Debt accrues every block: approve a 0.1% buffer for a full repay (the contract only pulls the actual debt). */
function fullRepayApproval(debt: bigint): bigint {
  return debt + debt / 1000n + 1n;
}

export function DepositBorrowForm({ modes = ["depositBorrow", "deposit", "borrow", "repay", "withdraw", "borrowSwap"], onSuccess }: { modes?: CreditMode[]; onSuccess?: () => void }) {
  const { address } = useAccount();
  const credit = orreryAddress("OrreryCredit");
  const vault = orreryAddress("OrreryVault");
  const pos = useCreditPosition(address);
  const bal = useRbhBalances(address);
  const tx = useTxFlow();
  const [mode, setMode] = useState<CreditMode>(modes[0] ?? "depositBorrow");
  const [token, setToken] = useState<RbhToken>(COLLATERAL[0]!);
  const [tokenOut, setTokenOut] = useState<RbhToken>(TOKENS.find((t) => t.symbol === "WETH")!);
  const [amount, setAmount] = useState("");
  const [usdg, setUsdg] = useState("");
  const [repayAll, setRepayAll] = useState(false);

  const needsToken = mode === "depositBorrow" || mode === "deposit" || mode === "withdraw";
  const needsUsdg = mode !== "deposit" && mode !== "withdraw";
  const raw = parseUnitsSafe(amount || "0", token.decimals);
  const usdgRaw = parseUnitsSafe(usdg || "0", USDG.decimals);
  const tokenBal = bal.balances?.find((b) => b.token.address === token.address);
  const usdgBal = bal.balances?.find((b) => b.token.address === USDG.address);
  const posIdx = pos.position?.tokens.findIndex((t) => t.toLowerCase() === token.address.toLowerCase()) ?? -1;
  const deposited = posIdx >= 0 ? (pos.position?.amountsRaw[posIdx] ?? 0n) : 0n;
  const quote = useV4Quote(mode === "borrowSwap" ? USDG.address : undefined, tokenOut.address, mode === "borrowSwap" ? usdgRaw : null);
  const swapFee = quote.data ? (quote.data.amountOut * BigInt(PARAMS.swapFeeBps)) / 10_000n : 0n;
  const minOut = quote.data ? ((quote.data.amountOut - swapFee) * 9_950n) / 10_000n : 0n;
  const paused = token.isStock && tokenBal?.oraclePaused;

  if (!credit) return <NotDeployed contract="OrreryCredit" />;
  if (!address) return <ConnectPrompt body="Connect a wallet to deposit collateral and borrow USDG." />;

  let error: string | null = null;
  if (needsToken && (raw === null || raw === 0n)) error = "Enter a collateral amount";
  else if ((mode === "depositBorrow" || mode === "deposit") && raw !== null && tokenBal && raw > tokenBal.raw) error = `Insufficient ${token.symbol}`;
  else if (mode === "withdraw" && raw !== null && raw > deposited) error = "Exceeds deposited collateral";
  else if (needsUsdg && mode !== "depositBorrow" && !(mode === "repay" && repayAll) && (usdgRaw === null || usdgRaw === 0n)) error = "Enter a USDG amount";
  else if (mode === "repay" && pos.position && pos.position.debtUsdg === 0n) error = "No debt to repay";
  else if (mode === "repay" && repayAll && usdgBal && pos.position && fullRepayApproval(pos.position.debtUsdg) > usdgBal.raw) error = "Insufficient USDG for full repay";
  else if ((mode === "borrow" || mode === "borrowSwap") && usdgRaw !== null && pos.position?.maxBorrowUsdg !== undefined && usdgRaw > pos.position.maxBorrowUsdg) error = "Exceeds max borrow";
  else if (mode === "repay" && usdgRaw !== null && usdgBal && usdgRaw > usdgBal.raw) error = "Insufficient USDG";
  else if (mode === "repay" && !vault) error = "OrreryVault not deployed";
  else if (mode === "borrowSwap" && !quote.data && !quote.isLoading) error = "No Uniswap v4 pool found for this pair";
  else if (paused && (mode === "withdraw" || mode === "depositBorrow")) error = `${token.symbol} issuer oracle paused: borrows/withdrawals blocked`;

  async function submit() {
    if (!credit || !address) return;
    const c = credit as Addr;
    let ok: Awaited<ReturnType<typeof tx.run>> = false;
    if (mode === "depositBorrow")
      ok = await tx.run({ address: c, abi: orreryCreditAbi, functionName: "depositAndBorrow", args: [token.address, raw!, usdgRaw ?? 0n, address], label: "Deposit & borrow" }, [{ token: token.address, spender: c, amount: raw! }]);
    else if (mode === "deposit") ok = await tx.run({ address: c, abi: orreryCreditAbi, functionName: "depositCollateral", args: [token.address, raw!], label: "Deposit collateral" }, [{ token: token.address, spender: c, amount: raw! }]);
    else if (mode === "borrow") ok = await tx.run({ address: c, abi: orreryCreditAbi, functionName: "borrow", args: [usdgRaw!, address], label: "Borrow USDG" });
    else if (mode === "repay") {
      // OrreryCredit.repay(borrower, amount): type(uint256).max repays the full accrued debt. USDG is pulled by the VAULT.
      const amount = repayAll ? maxUint256 : usdgRaw!;
      const approval = repayAll ? fullRepayApproval(pos.position?.debtUsdg ?? 0n) : usdgRaw!;
      ok = await tx.run({ address: c, abi: orreryCreditAbi, functionName: "repay", args: [address, amount], label: repayAll ? "Repay full debt" : "Repay USDG" }, [{ token: USDG.address, spender: vault as Addr, amount: approval }]);
    }
    else if (mode === "withdraw") ok = await tx.run({ address: c, abi: orreryCreditAbi, functionName: "withdrawCollateral", args: [token.address, raw!, address], label: "Withdraw collateral" });
    else ok = await tx.run({ address: c, abi: orreryCreditAbi, functionName: "borrowAndSwap", args: [usdgRaw!, tokenOut.address, minOut, "0x"], label: "Borrow & swap" });
    if (ok) {
      setAmount("");
      setUsdg("");
      setRepayAll(false);
      void pos.refetch();
      void bal.refetch();
      onSuccess?.();
    }
  }

  const labels: Record<CreditMode, string> = { depositBorrow: "Deposit & Borrow", deposit: "Deposit", borrow: "Borrow", repay: "Repay", withdraw: "Withdraw", borrowSwap: "Borrow-to-Swap" };

  return (
    <NetworkGate>
      <div className="space-y-4">
        {modes.length > 1 && <Segmented label="Credit action" size="sm" value={mode} onChange={(m) => { setMode(m); tx.reset(); }} options={modes.map((m) => ({ id: m, label: labels[m] }))} />}
        {needsToken && (
          <div className="flex items-end gap-2">
            <TokenSelect label="Collateral token" value={token} onChange={setToken} filter={(t) => t.creditCollateral} />
            <div className="flex-1">
              <AmountField
                label={mode === "withdraw" ? "Withdraw amount" : "Collateral amount"}
                value={amount}
                onChange={setAmount}
                hint={mode === "withdraw" ? `Deposited ${formatUnitsFixed(deposited, token.decimals, 6)}` : tokenBal ? `Wallet ${formatUnitsFixed(tokenBal.raw, token.decimals, 6)}` : undefined}
                onMax={() => {
                  const v = mode === "withdraw" ? deposited : tokenBal?.raw;
                  if (v !== undefined) setAmount(formatUnitsFixed(v, token.decimals, token.decimals).replace(/,/g, ""));
                }}
              />
            </div>
          </div>
        )}
        {needsUsdg && (
          <AmountField
            label={mode === "repay" ? "Repay USDG" : "Borrow USDG"}
            value={usdg}
            onChange={setUsdg}
            suffix="USDG"
            hint={
              mode === "repay" && pos.position
                ? `Debt ${formatUnitsFixed(pos.position.debtUsdg, 6, 2)}`
                : (mode === "borrow" || mode === "borrowSwap") && pos.position?.maxBorrowUsdg !== undefined
                  ? `Max ${formatUnitsFixed(pos.position.maxBorrowUsdg, 6, 2)}`
                  : usdgBal
                    ? `Wallet ${formatUnitsFixed(usdgBal.raw, 6, 2)}`
                    : undefined
            }
            onMax={mode === "repay" && pos.position && usdgBal ? () => setUsdg(formatUnitsFixed(pos.position!.debtUsdg < usdgBal.raw ? pos.position!.debtUsdg : usdgBal.raw, 6, 6).replace(/,/g, "")) : undefined}
          />
        )}
        {mode === "repay" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={repayAll} onChange={(e) => setRepayAll(e.target.checked)} className="h-4 w-4 accent-[var(--color-accent)]" />
            Repay entire debt (including interest accrued until the block it lands in)
          </label>
        )}
        {mode === "borrowSwap" && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-bg px-3 py-2">
            <span className="text-sm text-muted">Receive</span>
            <TokenSelect label="Swap borrowed USDG into" value={tokenOut} onChange={setTokenOut} exclude={USDG.address} filter={(t) => !t.lowLiquidity} />
            <span className="font-mono-num text-sm">{quote.data ? `≥ ${formatUnitsFixed(minOut, tokenOut.decimals, 6)}` : quote.isLoading ? "Quoting…" : "—"}</span>
          </div>
        )}
        {pos.position && (
          <div className="rounded-md border border-border bg-bg px-3 py-2">
            <Row label="Current debt" value={`${formatUnitsFixed(pos.position.debtUsdg, 6, 2)} USDG`} />
            <Row label="Borrow power" value={`$${formatFixed(pos.position.borrowPowerUsdWad, 18, 2)}`} />
            <Row label="Health factor" value={<HealthValue hfWad={pos.position.debtUsdg === 0n ? null : pos.position.healthFactorWad} />} />
          </div>
        )}
        {mode === "repay" && <p className="text-xs text-muted">Repayment pulls USDG through OrreryVault, so the approval goes to the vault. Repayments are never paused.</p>}
        <Button className="w-full" disabled={!!error || tx.busy} onClick={() => void submit()}>
          {tx.busy ? "Working…" : error ?? labels[mode]}
        </Button>
        <TxStatus state={tx.state} onDismiss={tx.reset} />
      </div>
    </NetworkGate>
  );
}
