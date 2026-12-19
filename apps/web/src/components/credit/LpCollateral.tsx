"use client";

import { useCallback, useState } from "react";
import { useAccount, usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { maxUint256, parseAbiItem, zeroAddress } from "viem";
import { UNISWAP_V4, PARAMS, TOKENS, tokenByAddress, USDG } from "@orrery/shared";
import { Badge, Button, Card, EmptyState, ErrorState, NetworkGate, NotDeployed, Skeleton } from "@/components/ui";
import { AmountField, ConnectPrompt, Row } from "@/components/trade/fields";
import { TxStatus } from "@/components/trade/TxStatus";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { orreryLPCreditAbi } from "@orrery/shared";
import { positionManagerAbi } from "@/lib/abis";
import { orreryAddress } from "@/lib/contracts";
import { activeChain } from "@/config/chains";
import { shortAddress } from "@/lib/format/address";
import { formatBps, formatFixed, formatUnitsFixed, parseUnitsSafe } from "@/lib/format/wad";
import type { Addr } from "@/lib/rbh/tokens";

const PM = UNISWAP_V4.positionManager as Addr;
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 indexed id)");
const CHUNK = 10_000_000n;

interface Found {
  tokenId: bigint;
  locked: boolean;
}

/** Discovers v4 LP NFTs via PositionManager Transfer logs filtered by recipient, in bounded 10M-block ranges. */
function useLpScan() {
  const { address } = useAccount();
  const client = usePublicClient({ chainId: activeChain.id });
  const lpCredit = orreryAddress("OrreryLPCredit");
  const [state, setState] = useState<{ phase: "idle" | "scanning" | "done" | "error"; progress: number; found: Found[]; error?: string }>({ phase: "idle", progress: 0, found: [] });

  const scan = useCallback(async () => {
    if (!client || !address) return;
    setState({ phase: "scanning", progress: 0, found: [] });
    try {
      const head = await client.getBlockNumber();
      const ids = new Set<bigint>();
      for (let to = head; to > 0n; to -= CHUNK) {
        const from = to > CHUNK ? to - CHUNK + 1n : 0n;
        const logs = await client.getLogs({ address: PM, event: TRANSFER, args: { to: address }, fromBlock: from, toBlock: to });
        logs.forEach((l) => l.args.id !== undefined && ids.add(l.args.id));
        setState((s) => ({ ...s, progress: Number(((head - from) * 100n) / (head === 0n ? 1n : head)) }));
      }
      const list = [...ids];
      const owners = await Promise.all(list.map((id) => client.readContract({ address: PM, abi: positionManagerAbi, functionName: "ownerOf", args: [id] }).catch(() => null)));
      const found: Found[] = [];
      list.forEach((id, i) => {
        const o = owners[i]?.toLowerCase();
        if (o === address.toLowerCase()) found.push({ tokenId: id, locked: false });
        else if (lpCredit && o === lpCredit.toLowerCase()) found.push({ tokenId: id, locked: true });
      });
      setState({ phase: "done", progress: 100, found: found.sort((a, b) => (a.tokenId > b.tokenId ? -1 : 1)) });
    } catch (e) {
      setState((s) => ({ ...s, phase: "error", error: e instanceof Error ? e.message.split("\n")[0] : String(e) }));
    }
  }, [client, address, lpCredit]);

  return { ...state, scan, setFound: (f: Found[]) => setState((s) => ({ ...s, found: f })) };
}

function formatHf(hf: bigint | undefined): string {
  if (hf === undefined) return "—";
  if (hf === maxUint256) return "∞ (no debt)";
  return formatFixed(hf, 18, 2);
}

function PositionCard({ item, onChanged }: { item: Found; onChanged: () => void }) {
  const { address } = useAccount();
  const lpCredit = orreryAddress("OrreryLPCredit");
  const vault = orreryAddress("OrreryVault");
  const tx = useTxFlow();
  const [borrow, setBorrow] = useState("");
  const [repay, setRepay] = useState("");
  const q = useReadContracts({
    contracts: [
      { address: PM, abi: positionManagerAbi, functionName: "getPoolAndPositionInfo", args: [item.tokenId], chainId: activeChain.id },
      { address: PM, abi: positionManagerAbi, functionName: "getPositionLiquidity", args: [item.tokenId], chainId: activeChain.id },
    ],
  });
  const lpBase = { address: lpCredit, abi: orreryLPCreditAbi, chainId: activeChain.id } as const;
  // lpValueUsdWad / availableToBorrow revert for pools governance has not allowed, so each read may fail independently.
  const lq = useReadContracts({
    contracts: [
      { ...lpBase, functionName: "lpValueUsdWad", args: [item.tokenId] },
      { ...lpBase, functionName: "debtOf", args: [item.tokenId] },
      { ...lpBase, functionName: "healthFactorWad", args: [item.tokenId] },
      { ...lpBase, functionName: "availableToBorrow", args: [item.tokenId] },
    ],
    query: { enabled: !!lpCredit, refetchInterval: 20_000 },
  });
  const info = q.data?.[0]?.status === "success" ? q.data[0].result : undefined;
  const liq = q.data?.[1]?.status === "success" ? q.data[1].result : undefined;
  const value = lq.data?.[0]?.status === "success" ? lq.data[0].result : undefined;
  const debt = lq.data?.[1]?.status === "success" ? lq.data[1].result : undefined;
  const hf = lq.data?.[2]?.status === "success" ? lq.data[2].result : undefined;
  const available = lq.data?.[3]?.status === "success" ? lq.data[3].result : undefined;
  const key = info?.[0];
  const sym = (a?: Addr) => (a ? (tokenByAddress(a)?.symbol ?? (a === zeroAddress ? "ETH" : shortAddress(a))) : "…");
  const borrowRaw = parseUnitsSafe(borrow || "0", USDG.decimals) ?? 0n;
  const repayRaw = parseUnitsSafe(repay || "0", USDG.decimals) ?? 0n;
  // Debt accrues every block; approve a 0.1% buffer so a full repay is not left with dust. Repay is capped on-chain at the debt.
  const fullRepay = debt && debt > 0n ? debt + debt / 1000n + 1n : 0n;
  const refresh = () => {
    void lq.refetch();
    onChanged();
  };

  return (
    <div className="rounded-md border border-border bg-bg p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="font-semibold">
          #{item.tokenId.toString()} · {sym(key?.currency0)}/{sym(key?.currency1)}
        </div>
        {item.locked ? <Badge tone="accent">Locked in Orrery</Badge> : <Badge>In wallet</Badge>}
      </div>
      {q.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <>
          <Row label="Fee tier" value={key ? `${(key.fee / 10_000).toFixed(2)}%` : "—"} />
          <Row label="Liquidity (L)" value={liq !== undefined ? liq.toString() : "—"} />
          <Row label="Oracle-anchored value" value={value !== undefined ? `$${formatFixed(value, 18, 2)}` : lpCredit ? "Pool not approved" : "Requires OrreryLPCredit"} />
          {item.locked && debt !== undefined && <Row label="Debt" value={`${formatUnitsFixed(debt, USDG.decimals, 2)} USDG`} />}
          {item.locked && <Row label="Health factor" value={formatHf(hf)} />}
          {available !== undefined && <Row label="Available to borrow" value={`${formatUnitsFixed(available, USDG.decimals, 2)} USDG`} />}
        </>
      )}
      {!lpCredit ? null : item.locked ? (
        <div className="mt-3 space-y-2">
          <AmountField label="Borrow more USDG" value={borrow} onChange={setBorrow} suffix="USDG" onMax={available ? () => setBorrow(formatUnitsFixed(available, USDG.decimals, USDG.decimals).replace(/,/g, "")) : undefined} />
          <Button
            variant="secondary"
            className="w-full"
            disabled={tx.busy || borrowRaw === 0n || !address || (available !== undefined && borrowRaw > available)}
            onClick={() => void tx.run({ address: lpCredit, abi: orreryLPCreditAbi, functionName: "borrowMore", args: [item.tokenId, borrowRaw, address!], label: "Borrow against LP" }).then((ok) => ok && refresh())}
          >
            {available !== undefined && borrowRaw > available ? "Exceeds available" : "Borrow more"}
          </Button>
          {debt !== undefined && debt > 0n && (
            <>
              <AmountField label="Repay USDG" value={repay} onChange={setRepay} suffix="USDG" hint="USDG is approved to the OrreryVault, which pulls repayments" onMax={() => setRepay(formatUnitsFixed(debt, USDG.decimals, USDG.decimals).replace(/,/g, ""))} />
              <Button
                variant="secondary"
                className="w-full"
                disabled={tx.busy || repayRaw === 0n || !vault}
                onClick={() => void tx.run({ address: lpCredit, abi: orreryLPCreditAbi, functionName: "repayLP", args: [item.tokenId, repayRaw], label: "Repay LP loan" }, [{ token: USDG.address, spender: vault!, amount: repayRaw }]).then((ok) => ok && refresh())}
              >
                Repay
              </Button>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={tx.busy || !address} onClick={() => void tx.run({ address: lpCredit, abi: orreryLPCreditAbi, functionName: "claimLPFees", args: [item.tokenId, address!], label: "Claim LP fees" }).then((ok) => ok && refresh())}>
              Claim LP fees
            </Button>
            <Button
              disabled={tx.busy || !vault || debt === undefined}
              onClick={() =>
                void tx
                  .run({ address: lpCredit, abi: orreryLPCreditAbi, functionName: "repayAndUnlockLP", args: [item.tokenId, fullRepay], label: "Repay & unlock" }, [{ token: USDG.address, spender: vault!, amount: fullRepay }])
                  .then((ok) => ok && refresh())
              }
            >
              {debt && debt > 0n ? "Repay all & unlock" : "Unlock NFT"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <AmountField label="Borrow USDG" value={borrow} onChange={setBorrow} suffix="USDG" hint={available !== undefined ? `Max ${formatUnitsFixed(available, USDG.decimals, 2)} @ ${formatBps(PARAMS.lpCredit.ltvBps, 0)} LTV` : undefined} />
          <Button
            className="w-full"
            disabled={tx.busy || !address || (available !== undefined && borrowRaw > available)}
            onClick={() =>
              void tx
                .run({ address: lpCredit, abi: orreryLPCreditAbi, functionName: "lockLPAndBorrow", args: [item.tokenId, borrowRaw, address!], label: borrowRaw > 0n ? "Lock LP & borrow" : "Lock LP" }, [], { nft: PM, spender: lpCredit, tokenId: item.tokenId })
                .then((ok) => ok && refresh())
            }
          >
            {borrowRaw > 0n ? "Approve NFT, lock LP & borrow USDG" : "Approve NFT & lock LP"}
          </Button>
        </div>
      )}
      <TxStatus state={tx.state} onDismiss={tx.reset} />
    </div>
  );
}

/** Fees credited to the owner when a locked position was liquidated; withdrawn per token. */
function CreditedFees({ tokens }: { tokens: Addr[] }) {
  const { address } = useAccount();
  const lpCredit = orreryAddress("OrreryLPCredit");
  const tx = useTxFlow();
  const q = useReadContracts({
    contracts: tokens.map((t) => ({ address: lpCredit, abi: orreryLPCreditAbi, functionName: "claimableFees" as const, args: [address ?? zeroAddress, t] as const, chainId: activeChain.id })),
    query: { enabled: !!lpCredit && !!address && tokens.length > 0 },
  });
  const rows = tokens.flatMap((t, i) => {
    const r = q.data?.[i];
    const amount = r?.status === "success" ? (r.result as bigint) : 0n;
    return amount > 0n ? [{ token: t, amount }] : [];
  });
  if (!lpCredit || !address || rows.length === 0) return null;
  return (
    <Card title="LP fees credited after liquidation">
      <div className="space-y-2">
        {rows.map((r) => {
          const t = tokenByAddress(r.token);
          return (
            <div key={r.token} className="flex items-center justify-between gap-2 text-sm">
              <span className="font-mono-num">
                {formatUnitsFixed(r.amount, t?.decimals ?? 18, 6)} {t?.symbol ?? shortAddress(r.token)}
              </span>
              <Button variant="secondary" disabled={tx.busy} onClick={() => void tx.run({ address: lpCredit, abi: orreryLPCreditAbi, functionName: "withdrawFees", args: [r.token, address], label: "Withdraw credited fees" }).then((ok) => ok && void q.refetch())}>
                Withdraw
              </Button>
            </div>
          );
        })}
      </div>
      <TxStatus state={tx.state} onDismiss={tx.reset} />
    </Card>
  );
}

export function LpCollateral() {
  const { address } = useAccount();
  const lpCredit = orreryAddress("OrreryLPCredit");
  const scan = useLpScan();
  const [manual, setManual] = useState("");
  // Positions already locked in OrreryLPCredit are enumerable on-chain; wallet-held NFTs need the log scan.
  const locked = useReadContract({ address: lpCredit, abi: orreryLPCreditAbi, functionName: "tokenIdsOf", args: address ? [address] : undefined, chainId: activeChain.id, query: { enabled: !!lpCredit && !!address, refetchInterval: 30_000 } });
  const lockedFound: Found[] = (locked.data ?? []).map((id) => ({ tokenId: id, locked: true }));
  const positions = [...lockedFound, ...scan.found.filter((f) => !lockedFound.some((l) => l.tokenId === f.tokenId))];
  const feeTokens = [...new Set(TOKENS.map((t) => t.address))] as Addr[];
  const onChanged = () => {
    void locked.refetch();
    if (scan.phase === "done") void scan.scan();
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card
        title="Your Uniswap v4 LP positions"
        action={
          address && (
            <Button variant="secondary" onClick={() => void scan.scan()} disabled={scan.phase === "scanning"}>
              {scan.phase === "scanning" ? `Scanning… ${scan.progress}%` : scan.phase === "done" ? "Rescan" : "Detect LP NFTs"}
            </Button>
          )
        }
      >
        <NetworkGate>
          {!address ? (
            <ConnectPrompt body="Connect a wallet to detect your Uniswap v4 LP NFTs on Robinhood Chain." />
          ) : scan.phase === "error" ? (
            <ErrorState message={`LP scan failed: ${scan.error}`} onRetry={() => void scan.scan()} />
          ) : scan.phase === "scanning" ? (
            <div className="space-y-2" aria-busy="true">
              <div className="h-1.5 w-full overflow-hidden rounded bg-surface-2">
                <div className="h-full bg-accent transition-all" style={{ width: `${scan.progress}%` }} />
              </div>
              <Skeleton className="h-24 w-full" />
            </div>
          ) : positions.length === 0 ? (
            <EmptyState
              title={scan.phase === "done" ? "No v4 LP NFTs found for this wallet" : "Detect your LP NFTs"}
              body={scan.phase === "done" ? "No PositionManager NFT transferred to this address is still held by it. Enter a tokenId below if you hold one elsewhere." : "Scans PositionManager Transfer events to your address across Robinhood Chain history, then verifies ownerOf."}
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {positions.map((f) => (
                <PositionCard key={f.tokenId.toString()} item={f} onChanged={onChanged} />
              ))}
            </div>
          )}
          {address && (
            <form
              className="mt-4 flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!/^\d+$/.test(manual)) return;
                const id = BigInt(manual);
                if (!scan.found.some((f) => f.tokenId === id)) scan.setFound([{ tokenId: id, locked: false }, ...scan.found]);
                setManual("");
              }}
            >
              <div className="flex-1">
                <label htmlFor="lp-id" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-muted">
                  Or enter a PositionManager tokenId
                </label>
                <input id="lp-id" inputMode="numeric" value={manual} onChange={(e) => setManual(e.target.value.replace(/\D/g, ""))} className="font-mono-num min-h-[44px] w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-accent" />
              </div>
              <Button type="submit" variant="secondary" disabled={!manual}>
                Add
              </Button>
            </form>
          )}
        </NetworkGate>
      </Card>
      <Card title="LP credit parameters">
        <Row label="Max LTV" value={formatBps(PARAMS.lpCredit.ltvBps, 0)} />
        <Row label="Liquidation threshold" value={formatBps(PARAMS.lpCredit.liqThresholdBps, 0)} />
        <Row label="Liquidation bonus" value={formatBps(PARAMS.lpCredit.liqBonusBps, 1)} />
        <p className="mt-3 text-xs text-muted">LP value is derived from Orrery&apos;s Chainlink-anchored oracle price, never from the pool&apos;s spot slot0, so flash-loan price manipulation cannot inflate borrowing power.</p>
        {!lpCredit && (
          <div className="mt-4">
            <NotDeployed contract="OrreryLPCredit" />
          </div>
        )}
      </Card>
      <div className="lg:col-span-2">
        <CreditedFees tokens={feeTokens} />
      </div>
    </div>
  );
}
