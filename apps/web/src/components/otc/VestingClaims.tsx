"use client";

import { useAccount } from "wagmi";
import { Button, EmptyState, ErrorState, NotDeployed, Skeleton } from "@/components/ui";
import { ConnectPrompt } from "@/components/trade/fields";
import { TxStatus } from "@/components/trade/TxStatus";
import { useMyVesting, type OtcVesting } from "@/hooks/trade/useOtc";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { orreryOTCAbi as orreryOtcAbi } from "@orrery/shared";
import { orreryAddress } from "@/lib/contracts";
import { formatUnitsFixed } from "@/lib/format/wad";
import { formatDuration } from "@/lib/format/time";
import { vestedAt } from "@/lib/rbh/math";
import { tokenMeta } from "./otcShared";

function VestingRow({ v, onClaimed }: { v: OtcVesting; onClaimed: () => void }) {
  const otc = orreryAddress("OrreryOTC")!;
  const tx = useTxFlow();
  const t = tokenMeta(v.sellToken);
  const dec = t?.decimals ?? 18;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const vested = vestedAt(v.totalAmount, now, v.cliffEnd, v.endTime);
  const pct = (x: bigint) => (v.totalAmount === 0n ? 0 : Number((x * 10_000n) / v.totalAmount) / 100);
  const claimedPct = pct(v.claimedAmount);
  const unlockedPct = pct(vested) - claimedPct;
  return (
    <div className="rounded-md border border-border bg-bg p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold">
          {formatUnitsFixed(v.totalAmount, dec, 4)} {t?.symbol} · deal #{v.dealId.toString()}
        </div>
        <div className="font-mono-num text-xs text-muted">
          {now < v.cliffEnd ? `Cliff ends in ${formatDuration(Number(v.cliffEnd - now))}` : now < v.endTime ? `Fully vested in ${formatDuration(Number(v.endTime - now))}` : "Fully vested"}
        </div>
      </div>
      <div className="flex h-3 overflow-hidden rounded bg-surface-2" role="img" aria-label={`${claimedPct.toFixed(1)}% claimed, ${unlockedPct.toFixed(1)}% unlocked and claimable, remainder locked`}>
        <div className="bg-muted/60" style={{ width: `${claimedPct}%` }} />
        <div className="bg-positive" style={{ width: `${Math.max(0, unlockedPct)}%` }} />
      </div>
      <div className="font-mono-num mt-2 flex flex-wrap justify-between gap-2 text-xs text-muted">
        <span>Claimed {formatUnitsFixed(v.claimedAmount, dec, 4)}</span>
        <span className="text-positive">Claimable {formatUnitsFixed(v.claimable, dec, 4)}</span>
        <span>Locked {formatUnitsFixed(v.totalAmount - vested, dec, 4)}</span>
      </div>
      <Button className="mt-3 w-full" disabled={v.claimable === 0n || tx.busy} onClick={() => void tx.run({ address: otc, abi: orreryOtcAbi, functionName: "claimVested", args: [v.vestingId], label: "Claim vested tokens" }).then((ok) => ok && onClaimed())}>
        {tx.busy ? "Claiming…" : v.claimable === 0n ? "Nothing claimable yet" : "Claim Vested Tokens"}
      </Button>
      <TxStatus state={tx.state} onDismiss={tx.reset} />
    </div>
  );
}

export function VestingClaims() {
  const { address } = useAccount();
  const otc = orreryAddress("OrreryOTC");
  const q = useMyVesting(address);
  if (!otc) return <NotDeployed contract="OrreryOTC" />;
  if (!address) return <ConnectPrompt body="Connect a wallet to see OTC vesting positions you have filled." />;
  if (q.isLoading) return <Skeleton className="h-28 w-full" />;
  if (q.isError) return <ErrorState message="Could not read your vesting positions." onRetry={() => void q.refetch()} />;
  if (!q.data || q.data.length === 0) return <EmptyState title="No vesting claims" body="Fills on cliff or vested deals create a claim here." />;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {q.data.map((v) => (
        <VestingRow key={v.vestingId.toString()} v={v} onClaimed={() => void q.refetch()} />
      ))}
    </div>
  );
}
