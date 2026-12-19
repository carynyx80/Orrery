"use client";

import { FeeSource, PARAMS, UNISWAP_V4 } from "@orrery/shared";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAccount, usePublicClient, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { parseUnits, zeroAddress } from "viem";
import { v4QuoterAbi } from "@/lib/abis";
import { PageBody, PageHeader } from "@/components/info/PageHeader";
import { Badge, Button, Card, EmptyState, ErrorState, NetworkGate, Skeleton, Stat, cx } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { activeChain, explorerAddress, explorerTx } from "@/config/chains";
import { useApi } from "@/hooks/useApi";
import { useNow } from "@/hooks/useNow";
import { feeBurnRouterAbi } from "@orrery/shared";
import { playConfirmationChime, playMechanicalTick } from "@/lib/audio/orreryAudio";
import { orreryAddress, orryTokenAddress } from "@/lib/contracts";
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
      { ...r, functionName: "cumulativeUsdgBurned" },
      { ...r, functionName: "cumulativeOrryBurned" },
      { ...r, functionName: "cumulativeBountiesPaidUsdg" },
      { ...r, functionName: "previewBounty" },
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

type BurnRoute = "pool" | "adapter";

interface BurnQuote {
  route: BurnRoute;
  usdgToSwap: bigint;
  slippageBps: bigint;
  hasPriceReference: boolean;
  /** Pool route only: the V4Quoter quote for usdgToSwap through burnPoolKey. */
  quotedOrryOut: bigint | null;
  /** Pool route: quote minus maxBurnSlippageBps. Adapter route: null (the caller or the price reference sets the floor). */
  minOrryOut: bigint | null;
  /**
   * Pool route: requiredOrryOut(usdgToSwap, minOrryOut), the floor the contract will enforce (max of ours and its TWAP floor).
   * Adapter route: requiredOrryOut(usdgToSwap, 0), the reference floor alone, or null when no price reference is configured.
   */
  enforcedFloor: bigint | null;
}

/** buybackAdapter() and orry() decide which buyback route the router takes and whether $ORRY is bound yet. */
function useRouterRoute(router: `0x${string}` | undefined) {
  const r = { address: router ?? zeroAddress, abi: feeBurnRouterAbi, chainId: activeChain.id } as const;
  const q = useReadContracts({
    allowFailure: true,
    contracts: [
      { ...r, functionName: "buybackAdapter" },
      { ...r, functionName: "orry" },
    ],
    query: { enabled: !!router, refetchInterval: 60_000 },
  });
  const adapter = q.data?.[0]?.status === "success" ? (q.data[0].result as `0x${string}`) : undefined;
  const orryBound = q.data?.[1]?.status === "success" ? (q.data[1].result as `0x${string}`) !== zeroAddress : undefined;
  return { route: (adapter && adapter !== zeroAddress ? "adapter" : "pool") as BurnRoute, adapter, orryBound };
}

/**
 * executeBuybackAndBurn(minOrryOut) reverts with MinOrryOutRequired when no $ORRY price reference is configured,
 * so the caller must bring its own floor.
 *
 * Pool route (no buyback adapter): we quote the exact USDG amount the next burn will swap
 * (previewBounty: usdgToProcess - bounty) through the router's ORRY/USDG burn pool (burnPoolKey) on the Uniswap
 * V4Quoter, then subtract the router's own maxBurnSlippageBps.
 *
 * Adapter route (buybackAdapter() set, e.g. for the graduated Pons pool): there is no burnPoolKey to quote, so we
 * read the reference floor via requiredOrryOut when a price reference exists, and otherwise the caller enters a
 * minimum $ORRY out by hand.
 */
function useBurnQuote(router: `0x${string}` | undefined, route: BurnRoute, ready: boolean) {
  const client = usePublicClient({ chainId: activeChain.id });
  return useQuery({
    queryKey: ["burn-quote", router, route],
    enabled: !!router && !!client && ready,
    refetchInterval: 15_000,
    retry: 1,
    queryFn: async (): Promise<BurnQuote> => {
      const r = { address: router!, abi: feeBurnRouterAbi } as const;
      const [preview, slippageBps, ref] = await client!.multicall({
        allowFailure: false,
        contracts: [
          { ...r, functionName: "previewBounty" },
          { ...r, functionName: "maxBurnSlippageBps" },
          { ...r, functionName: "orryPriceReference" },
        ],
      });
      const [usdgToProcess, bountyUsdg] = preview;
      const usdgToSwap = usdgToProcess - bountyUsdg;
      if (usdgToSwap === 0n) throw new Error("Nothing to swap yet.");
      const hasPriceReference = ref !== zeroAddress;

      if (route === "adapter") {
        const enforcedFloor = hasPriceReference ? await client!.readContract({ ...r, functionName: "requiredOrryOut", args: [usdgToSwap, 0n] }) : null;
        return { route, usdgToSwap, slippageBps, hasPriceReference, quotedOrryOut: null, minOrryOut: null, enforcedFloor };
      }

      const [pool, usdgAddr] = await client!.multicall({
        allowFailure: false,
        contracts: [
          { ...r, functionName: "burnPoolKey" },
          { ...r, functionName: "usdg" },
        ],
      });
      const [key, exists] = pool;
      if (!exists) throw new Error("The ORRY/USDG burn pool is not configured on FeeBurnRouter.");
      const zeroForOne = key.currency0.toLowerCase() === usdgAddr.toLowerCase();
      const { result } = await client!.simulateContract({
        address: UNISWAP_V4.v4Quoter,
        abi: v4QuoterAbi,
        functionName: "quoteExactInputSingle",
        args: [{ poolKey: key, zeroForOne, exactAmount: usdgToSwap, hookData: "0x" }],
      });
      const quotedOrryOut = result[0];
      const minOrryOut = (quotedOrryOut * (10_000n - slippageBps)) / 10_000n;
      if (minOrryOut === 0n) throw new Error("The burn pool quote is zero: the pool has no usable liquidity.");
      let enforcedFloor: bigint | null = null;
      try {
        enforcedFloor = await client!.readContract({ ...r, functionName: "requiredOrryOut", args: [usdgToSwap, minOrryOut] });
      } catch {
        enforcedFloor = null;
      }
      return { route, usdgToSwap, slippageBps, hasPriceReference, quotedOrryOut, minOrryOut, enforcedFloor };
    },
  });
}

/** Parses a user-entered ORRY amount (18 decimals); undefined when empty or invalid. */
function parseOrry(input: string): bigint | undefined {
  const v = input.trim();
  if (!/^\d+(\.\d{0,18})?$/.test(v)) return undefined;
  try {
    return parseUnits(v, 18);
  } catch {
    return undefined;
  }
}

export function BurnsView() {
  const router = orreryAddress("FeeBurnRouter");
  const orryToken = orryTokenAddress();
  const state = useRouterState(router);
  const { route, orryBound } = useRouterRoute(router);
  const [manualMin, setManualMin] = useState("");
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
  const [burnEnabled, pending, threshold, cooldown, lastBurn, cumUsdg, cumOrry, cumBounty, previewBounty] = d ?? [];
  const revenue = state.revenue;

  const deployed = !!router;
  const loading = deployed && state.isPending;
  const thresholdV = threshold ?? PARAMS.burn.minBurnThresholdUsdg;
  const pendingV = deployed ? pending : 0n;
  const bounty = deployed ? previewBounty?.[1] : 0n;
  const cooldownEnds = lastBurn !== undefined && cooldown !== undefined ? Number(lastBurn + cooldown) : 0;
  const cooldownLeft = now && cooldownEnds > now ? cooldownEnds - now : 0;
  const progress = thresholdV > 0n && pendingV !== undefined ? Number(((pendingV > thresholdV ? thresholdV : pendingV) * 10_000n) / thresholdV) / 100 : 0;
  const preconditionsMet = deployed && burnEnabled === true && pendingV !== undefined && pendingV >= thresholdV && cooldownLeft === 0;
  const burnQuote = useBurnQuote(router, route, preconditionsMet);
  const supplyBurnedPct = cumOrry !== undefined ? Number((cumOrry * 1_000_000n) / PARAMS.token.totalSupply) / 10_000 : 0;
  const manualMinOut = parseOrry(manualMin);
  const quote = burnQuote.data;
  // Pool route: the quoted floor. Adapter route: the caller's entry, else the on-chain reference floor when one exists.
  const minOrryOut =
    quote?.route === "pool" ? (quote.minOrryOut ?? undefined) : manualMinOut && manualMinOut > 0n ? manualMinOut : (quote?.enforcedFloor ?? undefined);
  const notActiveReason = !deployed
    ? "FeeBurnRouter not deployed."
    : orryBound === false || burnEnabled === false
      ? `Burns activate once ${BRAND.ticker} launches on Pons and the buyback route is set by the timelock.`
      : null;

  const rows: BurnRow[] | undefined = ledger.configured ? (ledger.data?.items ?? ledger.data?.burns) : events.data;
  const rowsLoading = ledger.configured ? ledger.loading : deployed && events.isPending;
  const rowsError = ledger.configured ? ledger.error : events.error;

  return (
    <PageBody>
      <PageHeader eyebrow="Permissionless buyback-and-burn" title="Burns" aside={router ? <ContractLink address={router} /> : orryToken ? undefined : <Badge tone="accent">{BRAND.ticker} · launching on Pons</Badge>}>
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
            <Card
              title="Caller bounty"
              action={
                deployed && burnEnabled === false ? (
                  <Badge tone="warning">Burn not enabled</Badge>
                ) : deployed && burnEnabled === true ? (
                  <Badge tone="neutral">{route === "adapter" ? "Route: buyback adapter" : "Route: Uniswap v4 pool"}</Badge>
                ) : undefined
              }
            >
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
                  <BurnFloor
                    route={route}
                    quote={quote}
                    loading={burnQuote.isLoading}
                    error={burnQuote.error}
                    active={preconditionsMet}
                    manualMin={manualMin}
                    onManualMinChange={setManualMin}
                    manualMinOut={manualMinOut}
                  />
                  <ExecuteButton
                    router={router}
                    minOrryOut={minOrryOut}
                    reason={
                      notActiveReason
                        ? notActiveReason
                        : pendingV !== undefined && pendingV < thresholdV
                          ? `Pending balance is below the ${usdg(thresholdV)} threshold.`
                          : cooldownLeft > 0
                            ? `Cooldown active for ${formatDuration(cooldownLeft)}.`
                            : burnQuote.isLoading
                              ? route === "adapter"
                                ? "Reading the buyback route…"
                                : "Quoting the ORRY/USDG burn pool…"
                              : !quote
                                ? `Cannot set a safe minimum ${BRAND.tokenSymbol} out: ${burnQuote.error instanceof Error ? burnQuote.error.message.split("\n")[0] : "burn quote unavailable"}`
                                : quote.route === "adapter" && manualMin.trim() !== "" && !manualMinOut
                                  ? `Enter a valid minimum ${BRAND.tokenSymbol} out.`
                                  : !minOrryOut
                                    ? `Enter a minimum ${BRAND.tokenSymbol} out: the buyback adapter has no on-chain price reference to set one.`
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
                : `FeeBurnRouter not deployed. Burns activate once ${BRAND.ticker} launches on Pons; every burn will be listed here with its transaction hash.`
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

function BurnFloor({
  route,
  quote,
  loading,
  error,
  active,
  manualMin,
  onManualMinChange,
  manualMinOut,
}: {
  route: BurnRoute;
  quote: BurnQuote | undefined;
  loading: boolean;
  error: Error | null;
  active: boolean;
  manualMin: string;
  onManualMinChange: (v: string) => void;
  manualMinOut: bigint | undefined;
}) {
  const adapter = route === "adapter";
  return (
    <div className="rounded-md border border-border bg-bg p-3 text-xs text-muted">
      <div className="mb-1 font-semibold uppercase tracking-wider">Slippage floor (minOrryOut)</div>
      {!active ? (
        adapter ? (
          <p>
            Buybacks run through FeeBurnRouter&apos;s buyback adapter, so there is no Uniswap v4 burn pool to quote. When the burn is executable, this page reads the
            router&apos;s on-chain price floor (requiredOrryOut) if a price reference is configured; otherwise you enter the minimum {BRAND.tokenSymbol} you accept.
          </p>
        ) : (
          <p>When the burn is executable, this page quotes the exact USDG the burn will swap through FeeBurnRouter&apos;s ORRY/USDG pool on the Uniswap V4 quoter and subtracts the router&apos;s max burn slippage to set minOrryOut.</p>
        )
      ) : loading ? (
        <Skeleton className="h-10 w-full" />
      ) : quote?.route === "adapter" ? (
        <div className="space-y-2">
          <dl className="font-mono-num grid grid-cols-2 gap-x-4 gap-y-1">
            <dt>USDG to swap</dt>
            <dd className="text-right text-fg">{usdg(quote.usdgToSwap, 4)}</dd>
            <dt>Reference floor on-chain</dt>
            <dd className="text-right text-fg">{quote.enforcedFloor !== null ? orry(quote.enforcedFloor) : "None configured"}</dd>
          </dl>
          <label className="block">
            <span className="mb-1 block">
              Minimum {BRAND.tokenSymbol} out{quote.hasPriceReference ? " (optional, raises the floor)" : " (required)"}
            </span>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              value={manualMin}
              onChange={(e) => onManualMinChange(e.target.value)}
              placeholder={quote.enforcedFloor !== null ? formatFixed(quote.enforcedFloor, 18, 2) : "0.00"}
              aria-invalid={manualMin.trim() !== "" && !manualMinOut}
              className="font-mono-num h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-fg outline-none focus:border-accent"
            />
          </label>
        </div>
      ) : quote ? (
        <dl className="font-mono-num grid grid-cols-2 gap-x-4 gap-y-1">
          <dt>USDG to swap</dt>
          <dd className="text-right text-fg">{usdg(quote.usdgToSwap, 4)}</dd>
          <dt>Pool quote</dt>
          <dd className="text-right text-fg">{orry(quote.quotedOrryOut ?? undefined)}</dd>
          <dt>Minus max slippage</dt>
          <dd className="text-right text-fg">{(Number(quote.slippageBps) / 100).toFixed(2)}%</dd>
          <dt>minOrryOut sent</dt>
          <dd className="text-right text-fg">{orry(quote.minOrryOut ?? undefined)}</dd>
          {quote.enforcedFloor !== null && (
            <>
              <dt>Floor enforced on-chain</dt>
              <dd className="text-right text-fg">{orry(quote.enforcedFloor)}</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="text-negative">{error instanceof Error ? error.message.split("\n")[0] : "Burn quote unavailable."}</p>
      )}
      {active && quote && (
        <p className="mt-2">
          {quote.route === "adapter"
            ? quote.hasPriceReference
              ? `The router enforces the higher of your minimum and its time-weighted reference floor. If the buyback returns less, the transaction reverts and nothing is spent.`
              : `No ${BRAND.tokenSymbol} price reference is configured, so the router requires a non-zero minimum from the caller. Check the current ${BRAND.tokenSymbol} price for this USDG amount and allow for slippage; if the buyback returns less, the transaction reverts and nothing is spent.`
            : quote.hasPriceReference
              ? `The router also enforces its own time-weighted floor; the higher of the two applies.`
              : `No ${BRAND.tokenSymbol} price reference is configured, so the router requires a non-zero minOrryOut from the caller. If the pool moves past this floor before your transaction lands, it reverts and nothing is spent.`}
        </p>
      )}
    </div>
  );
}

function ExecuteButton({ router, minOrryOut, reason, onDone }: { router: `0x${string}` | undefined; minOrryOut: bigint | undefined; reason: string | null; onDone: () => void }) {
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
          disabled={!!blocked || busy || !router || !minOrryOut}
          aria-describedby="burn-exec-reason"
          onClick={() => {
            if (!router || !minOrryOut) return;
            reset();
            playMechanicalTick();
            // Pool route: V4Quoter quote minus maxBurnSlippageBps. Adapter route: caller entry or reference floor (see BurnFloor).
            writeContract({ address: router, abi: feeBurnRouterAbi, functionName: "executeBuybackAndBurn", args: [minOrryOut], chainId: activeChain.id });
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
