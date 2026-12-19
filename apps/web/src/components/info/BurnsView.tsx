"use client";

import { FeeSource, PARAMS } from "@orrery/shared";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect } from "react";
import { useAccount, usePublicClient, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { zeroAddress } from "viem";
import { PageBody, PageHeader } from "@/components/info/PageHeader";
import { Badge, Button, Card, EmptyState, ErrorState, NetworkGate, Skeleton, Stat, cx } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { activeChain, explorerAddress, explorerTx } from "@/config/chains";
import { useApi } from "@/hooks/useApi";
import { useNow } from "@/hooks/useNow";
import { feeBurnRouterAbi } from "@/lib/abi/feeBurnRouter";
import { playConfirmationChime, playMechanicalTick } from "@/lib/audio/orreryAudio";
import { orreryAddress } from "@/lib/contracts";
import { FACTS } from "@/lib/facts";
import { shortAddress } from "@/lib/format/address";
import { formatDate, formatDuration } from "@/lib/format/time";
import { formatFixed } from "@/lib/format/wad";

const SOURCES: Array<{ id: FeeSource; label: string; rate: string }> = [
  { id: FeeSource.PERPS_BUILDER, label: "Perps builder", rate: FACTS.builderFee },
  { id: FeeSource.SWAP, label: "Swap", rate: FACTS.swapFee },
  { id: FeeSource.CREDIT, label: "Credit", rate: FACTS.reserveFactor },
  { id: FeeSource.FIXED_CREDIT, label: "Fixed credit", rate: FACTS.fixedCreditCut },
  { id: FeeSource.OTC, label: "OTC", rate: FACTS.otcFee },
];

type BurnRow = { txHash: string; caller: string; usdgSpentRaw: string; orryBurnedRaw: string; bountyUsdgRaw: string; timestamp: number };
type LedgerResponse = { items?: BurnRow[]; burns?: BurnRow[]; nextCursor?: string | null };

const usdg = (v: bigint | undefined, frac = 2) => (v === undefined ? "—" : `${formatFixed(v, 6, frac)} USDG`);
const orry = (v: bigint | undefined) => (v === undefined ? "—" : `${formatFixed(v, 18, 2)} ${BRAND.tokenSymbol}`);

function useRouterState(router: `0x${string}` | undefined) {
  const r = { address: router ?? zeroAddress, abi: feeBurnRouterAbi, chainId: activeChain.id } as const;
  const scalars = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...r, functionName: "burnEnabled" },
      { ...r, functionName: "pendingUsdgForBurn" },
      { ...r, functionName: "minBurnThresholdUsdg" },
      { ...r, functionName: "minBurnCooldown" },
      { ...r, functionName: "lastBurnTimestamp" },
      { ...r, functionName: "maxBurnPerCallUsdg" },
      { ...r, functionName: "callerBountyBps" },
      { ...r, functionName: "cumulativeUsdgBurned" },
      { ...r, functionName: "cumulativeOrryBurned" },
      { ...r, functionName: "cumulativeBountiesPaidUsdg" },
    ],
    query: { enabled: !!router, refetchInterval: 15_000 },
  });
  const revenue = useReadContracts({
    allowFailure: false,
    contracts: SOURCES.map((s) => ({ ...r, functionName: "revenueBySource" as const, args: [s.id] as const })),
    query: { enabled: !!router, refetchInterval: 30_000 },
  });
  return {
    data: scalars.data,
    revenue: revenue.data as bigint[] | undefined,
    isPending: scalars.isPending,
    isError: scalars.isError || revenue.isError,
    refetch: async () => {
      await Promise.all([scalars.refetch(), revenue.refetch()]);
    },
  };
}

export function BurnsView() {
  const router = orreryAddress("FeeBurnRouter");
  const state = useRouterState(router);
  const now = useNow();
  const ledger = useApi<LedgerResponse>("/v1/burns/ledger?limit=50", { refetchInterval: 30_000 });
  const client = usePublicClient({ chainId: activeChain.id });

  // Without the indexer, fall back to reading recent BuybackAndBurnExecuted events directly.
  const events = useQuery({
    queryKey: ["burn-events", router],
    enabled: !!router && !!client && !ledger.configured,
    queryFn: async (): Promise<BurnRow[]> => {
      const latest = await client!.getBlockNumber();
      const logs = await client!.getContractEvents({
        address: router!,
        abi: feeBurnRouterAbi,
        eventName: "BuybackAndBurnExecuted",
        fromBlock: latest > 200_000n ? latest - 200_000n : 0n,
        toBlock: latest,
      });
      return logs
        .map((l) => ({
          txHash: l.transactionHash,
          caller: l.args.caller ?? zeroAddress,
          usdgSpentRaw: (l.args.usdgSpent ?? 0n).toString(),
          orryBurnedRaw: (l.args.orryBurned ?? 0n).toString(),
          bountyUsdgRaw: (l.args.bountyUsdg ?? 0n).toString(),
          timestamp: Number(l.args.timestamp ?? 0n),
        }))
        .reverse();
    },
  });

  const d = state.data;
  const [burnEnabled, pending, threshold, cooldown, lastBurn, maxPerCall, bountyBps, cumUsdg, cumOrry, cumBounty] = d ?? [];
  const revenue = state.revenue;

  const deployed = !!router;
  const loading = deployed && state.isPending;
  const thresholdV = threshold ?? PARAMS.burn.minBurnThresholdUsdg;
  const pendingV = deployed ? pending : 0n;
  const toProcess = pendingV !== undefined ? (pendingV < (maxPerCall ?? PARAMS.burn.maxBurnPerCallUsdg) ? pendingV : (maxPerCall ?? PARAMS.burn.maxBurnPerCallUsdg)) : 0n;
  const bounty = (toProcess * (bountyBps ?? BigInt(PARAMS.burn.callerBountyBps))) / 10_000n;
  const cooldownEnds = lastBurn !== undefined && cooldown !== undefined ? Number(lastBurn + cooldown) : 0;
  const cooldownLeft = now && cooldownEnds > now ? cooldownEnds - now : 0;
  const progress = thresholdV > 0n && pendingV !== undefined ? Number(((pendingV > thresholdV ? thresholdV : pendingV) * 10_000n) / thresholdV) / 100 : 0;
  const supplyBurnedPct = cumOrry !== undefined ? Number((cumOrry * 1_000_000n) / PARAMS.token.totalSupply) / 10_000 : 0;

  const rows: BurnRow[] | undefined = ledger.configured ? (ledger.data?.items ?? ledger.data?.burns) : events.data;
  const rowsLoading = ledger.configured ? ledger.loading : deployed && events.isPending;
  const rowsError = ledger.configured ? ledger.error : events.error;

  return (
    <PageBody>
      <PageHeader eyebrow="Permissionless buyback-and-burn" title="Burns" aside={router ? <ContractLink address={router} /> : <Badge tone="accent">Stage 3 pre-launch</Badge>}>
        Every protocol fee accrues in FeeBurnRouter. Once the balance clears the threshold, any wallet can execute the buyback, burn {BRAND.ticker} permanently and collect a{" "}
        {FACTS.bounty} bounty in USDG.
      </PageHeader>

      {deployed && state.isError ? (
        <ErrorState message={`Could not read FeeBurnRouter on ${activeChain.name}.`} onRetry={() => void state.refetch()} />
      ) : (
        <>
          <section aria-label="Cumulative burn statistics" className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: `Cumulative ${BRAND.ticker} burned`, value: deployed ? orry(cumOrry) : `0.00 ${BRAND.tokenSymbol}` },
              { label: "Share of supply burned", value: deployed ? `${supplyBurnedPct.toFixed(4)}%` : "0.0000%", sub: `of ${FACTS.totalSupply} ${BRAND.tokenSymbol}` },
              { label: "USDG spent on buybacks", value: deployed ? usdg(cumUsdg) : "0.00 USDG" },
              { label: "Bounties paid", value: deployed ? usdg(cumBounty) : "0.00 USDG" },
            ].map((s) => (
              <div key={s.label} className="bg-surface p-5">
                {loading ? <Skeleton className="h-12 w-40" /> : <Stat label={s.label} value={s.value} sub={s.sub} />}
              </div>
            ))}
          </section>
          {!deployed && (
            <p className="font-mono-num -mt-4 text-sm text-muted" role="status">
              0.00 USDG — No buyback-and-burns executed yet.
            </p>
          )}

          <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
            <Card title="Caller bounty" action={deployed && burnEnabled === false ? <Badge tone="warning">Burn not enabled</Badge> : undefined}>
              {loading ? (
                <div className="space-y-3">
                  <Skeleton className="h-6 w-48" />
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-11 w-full" />
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="flex items-end justify-between gap-4">
                    <div>
                      <div className="text-xs uppercase tracking-wider text-muted">Pending for burn</div>
                      <div className="font-mono-num mt-1 text-2xl text-fg">{usdg(pendingV)}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs uppercase tracking-wider text-muted">Threshold</div>
                      <div className="font-mono-num mt-1 text-sm text-fg">{usdg(thresholdV)}</div>
                    </div>
                  </div>
                  <div
                    className="h-2.5 w-full overflow-hidden rounded-full bg-surface-2"
                    role="progressbar"
                    aria-label="Pending USDG versus burn threshold"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress)}
                  >
                    <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress}%` }} />
                  </div>
                  <dl className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <dt className="text-xs text-muted">Your bounty if executed now</dt>
                      <dd className="font-mono-num mt-0.5 text-fg">{usdg(bounty, 4)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Cooldown</dt>
                      <dd className="font-mono-num mt-0.5 text-fg">{deployed ? (cooldownLeft > 0 ? formatDuration(cooldownLeft) : "Ready") : FACTS.burnCooldown}</dd>
                    </div>
                  </dl>
                  <ExecuteButton
                    router={router}
                    reason={
                      !deployed
                        ? "FeeBurnRouter is not deployed yet. Burns activate in Stage 3 once the USDG pool is seeded."
                        : burnEnabled === false
                          ? "Burns are not enabled yet: the Uniswap v4 pool has not been seeded."
                          : pendingV !== undefined && pendingV < thresholdV
                            ? `Pending balance is below the ${usdg(thresholdV)} threshold.`
                            : cooldownLeft > 0
                              ? `Cooldown active for ${formatDuration(cooldownLeft)}.`
                              : null
                    }
                    onDone={() => void state.refetch()}
                  />
                </div>
              )}
            </Card>

            <Card title="Revenue by source">
              <ul className="divide-y divide-border">
                {SOURCES.map((s, i) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-fg">{s.label}</span>
                      <span className="font-mono-num text-xs text-muted">{s.rate}</span>
                    </div>
                    {loading ? <Skeleton className="h-4 w-24" /> : <span className="font-mono-num text-sm text-fg">{deployed ? usdg(revenue?.[i]) : "0.00 USDG"}</span>}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted">
                Credit includes the vault reserve factor; fixed credit is the {FACTS.fixedCreditCut} P2P interest cut. Non-USDG fee tokens are converted permissionlessly before burning.
              </p>
            </Card>
          </div>
        </>
      )}

      <Card title="Burn history">
        {rowsLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : rowsError ? (
          <ErrorState message="Could not load the burn ledger." onRetry={() => (ledger.configured ? ledger.refetch() : void events.refetch())} />
        ) : !rows || rows.length === 0 ? (
          <EmptyState
            title="0.00 USDG — No buyback-and-burns executed yet"
            body={
              deployed || ledger.configured
                ? "The first executed buyback will appear here with its Blockscout transaction."
                : "FeeBurnRouter is not deployed yet. Every future burn will be listed here with its transaction hash."
            }
            action={
              <Link href="/docs/fees-and-burns" className="text-sm text-accent hover:underline">
                How burns work
              </Link>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th scope="col" className="py-2 pr-4 font-medium">Time</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Caller</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">USDG spent</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">{BRAND.tokenSymbol} burned</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Bounty</th>
                  <th scope="col" className="py-2 font-medium">Tx</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.txHash}>
                    <td className="font-mono-num py-2.5 pr-4 text-muted">{r.timestamp ? formatDate(r.timestamp) : "—"}</td>
                    <td className="font-mono-num py-2.5 pr-4">
                      <a href={explorerAddress(r.caller)} target="_blank" rel="noreferrer noopener" className="hover:text-accent">
                        {shortAddress(r.caller)}
                      </a>
                    </td>
                    <td className="font-mono-num py-2.5 pr-4 text-right">{formatFixed(BigInt(r.usdgSpentRaw), 6, 2)}</td>
                    <td className="font-mono-num py-2.5 pr-4 text-right">{formatFixed(BigInt(r.orryBurnedRaw), 18, 2)}</td>
                    <td className="font-mono-num py-2.5 pr-4 text-right">{formatFixed(BigInt(r.bountyUsdgRaw), 6, 2)}</td>
                    <td className="font-mono-num py-2.5">
                      <a href={explorerTx(r.txHash)} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">
                        {shortAddress(r.txHash, 6)}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </PageBody>
  );
}

function ContractLink({ address }: { address: string }) {
  return (
    <a href={explorerAddress(address)} target="_blank" rel="noreferrer noopener" className="font-mono-num text-xs text-muted hover:text-accent">
      FeeBurnRouter {shortAddress(address)}
    </a>
  );
}

function ExecuteButton({ router, reason, onDone }: { router: `0x${string}` | undefined; reason: string | null; onDone: () => void }) {
  const { isConnected } = useAccount();
  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash, chainId: activeChain.id });

  useEffect(() => {
    if (receipt.isSuccess) {
      playConfirmationChime();
      onDone();
    }
  }, [receipt.isSuccess, onDone]);

  const blocked = reason ?? (!isConnected ? "Connect a wallet to execute and receive the bounty." : null);
  const busy = isPending || receipt.isLoading;

  return (
    <div className="space-y-2">
      <NetworkGate>
        <Button
          className="w-full"
          disabled={!!blocked || busy || !router}
          aria-describedby="burn-exec-reason"
          onClick={() => {
            if (!router) return;
            reset();
            playMechanicalTick();
            // minOrryOut = 0: the contract enforces the 30-minute TWAP floor on-chain regardless.
            writeContract({ address: router, abi: feeBurnRouterAbi, functionName: "executeBuybackAndBurn", args: [0n], chainId: activeChain.id });
          }}
        >
          {isPending ? "Confirm in wallet…" : receipt.isLoading ? "Executing…" : "Execute Buyback & Burn"}
        </Button>
      </NetworkGate>
      <p id="burn-exec-reason" className={cx("text-xs", blocked ? "text-muted" : "text-positive")} role="status">
        {blocked ?? "Threshold met. Anyone can execute now."}
      </p>
      {error && <p className="text-xs text-negative" role="alert">{error.message.split("\n")[0]}</p>}
      {receipt.isSuccess && hash && (
        <a href={explorerTx(hash)} target="_blank" rel="noreferrer noopener" className="text-xs text-positive hover:underline">
          Burn executed · view transaction
        </a>
      )}
    </div>
  );
}
