"use client";

import { PARAMS } from "@orrery/shared";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useState } from "react";
import { zeroAddress } from "viem";
import { useAccount, useReadContracts, useSignMessage } from "wagmi";
import { orreryRewardsDistributorAbi } from "@orrery/shared";
import { TxStatus } from "@/components/trade/TxStatus";
import { useTxFlow } from "@/hooks/trade/useTxFlow";
import { formatFixed } from "@/lib/format/wad";
import { REFERRAL_CHAIN_ID, REFERRAL_CODE_RE, buildReferralMessage, generateReferralNonce, normalizeReferralCode } from "@/lib/referralMessage";
import { PageBody, PageHeader } from "@/components/info/PageHeader";
import { IconCheck, IconCopy } from "@/components/icons";
import { Badge, Button, Card, EmptyState, ErrorState, NetworkGate, Skeleton } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { activeChain } from "@/config/chains";
import { apiConfigured, apiFetch, useApi } from "@/hooks/useApi";
import { playConfirmationChime } from "@/lib/audio/orreryAudio";
import { orreryAddress } from "@/lib/contracts";
import { bpsPct } from "@/lib/rates";

/** Points per category as decimal strings (6 dp), exactly as GET /v1/rewards/user/:address serializes them. */
type EpochPoints = { perps: string; swap: string; credit: string; otc: string; referral: string; total: string };
/** Shape of GET /v1/rewards/user/:address (apps/api/src/routes/rewards.ts). */
type UserRewards = {
  address: string;
  currentEpoch: { epochId: number; startTime: string; endTime: string; provisional: boolean; computed: boolean; points: EpochPoints };
  referral: { code: string | null; tier: number | null; rebateBps: number | null; totalReferredVolUsdgRaw: string; referees: number; boundToCode: string | null };
  history: Array<{ epochId: number; points: EpochPoints; orryRewardRaw: string; merkleRoot: string | null }>;
  claimable: Array<{ epochId: number; amountRaw: string; proof: `0x${string}`[]; leaf: string; merkleRoot: string | null; claimed: boolean }>;
  distributorDeployed: boolean;
};

const POINTS = [
  { label: "Perps volume (routed with the builder fee)", rate: PARAMS.points.perpsPerTen, unit: "pt / $10" },
  { label: "Uniswap v4 swap & OTC block volume", rate: PARAMS.points.swapOtcPerTen, unit: "pts / $10" },
  { label: "Active credit borrows & orUSDG Earn TVL", rate: PARAMS.points.creditEarnPerTenPerDay, unit: "pts / $10 / day" },
  { label: "Active Uniswap v4 LP NFT collateral", rate: PARAMS.points.lpCreditPerTenPerDay, unit: "pts / $10 / day" },
];

export function RewardsView() {
  const { address } = useAccount();
  const user = useApi<UserRewards>(address ? `/v1/rewards/user/${address}` : null, { refetchInterval: 60_000 });
  const distributor = orreryAddress("OrreryRewardsDistributor");
  const hasCode = !!user.data?.referral.code;
  // USDG has 6 decimals; whole-dollar precision is enough for tier progress.
  const referredVolume = Number(BigInt(user.data?.referral.totalReferredVolUsdgRaw ?? "0") / 1_000_000n);
  const tier = user.data?.referral.tier ?? 1;
  const nextTier = PARAMS.referralTiers.find((t) => t.minVolumeUsd > referredVolume);
  const prevMin = PARAMS.referralTiers.filter((t) => t.minVolumeUsd <= referredVolume).at(-1)?.minVolumeUsd ?? 0;
  const tierProgress = nextTier ? Math.min(100, ((referredVolume - prevMin) / (nextTier.minVolumeUsd - prevMin)) * 100) : 100;

  return (
    <PageBody>
      <PageHeader eyebrow="Open access" title="Rewards">
        Referrals add fee rebates and points boosts. They never gate access: anyone can trade without a code.
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <ReferralCard existing={user.data?.referral.code ?? undefined} boundTo={user.data?.referral.boundToCode ?? null} onCreated={user.refetch} />

        <Card title="Referral tiers">
          <ol className="space-y-2">
            {PARAMS.referralTiers.map((t) => (
              <li
                key={t.tier}
                className={`flex items-center justify-between rounded-lg border px-4 py-3 ${t.tier === tier && hasCode ? "border-accent/60 bg-accent/5" : "border-border"}`}
              >
                <div>
                  <div className="text-sm font-medium text-fg">Tier {t.tier}</div>
                  <div className="text-xs text-muted">{t.minVolumeUsd === 0 ? "Default for every code" : `≥ $${t.minVolumeUsd.toLocaleString("en-US")} referred volume`}</div>
                </div>
                <span className="font-mono-num text-lg text-accent">{bpsPct(t.rebateBps)}</span>
              </li>
            ))}
          </ol>
          {hasCode && (
            <div className="mt-4">
              <div className="flex justify-between text-xs text-muted">
                <span>Referred volume ${referredVolume.toLocaleString("en-US")}</span>
                <span>{nextTier ? `Next: $${nextTier.minVolumeUsd.toLocaleString("en-US")}` : "Top tier"}</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Progress to next referral tier" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(tierProgress)}>
                <div className="h-full bg-accent" style={{ width: `${tierProgress}%` }} />
              </div>
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Weekly points formula">
          <ul className="divide-y divide-border">
            {POINTS.map((p) => (
              <li key={p.label} className="flex items-center justify-between gap-4 py-3">
                <span className="text-sm text-fg">{p.label}</span>
                <span className="font-mono-num shrink-0 text-sm text-accent">
                  {p.rate.toFixed(1)} <span className="text-muted">{p.unit}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">
            Epochs close every 7 days and points keep accruing for every wallet. Rewards distribution in {BRAND.ticker} will be announced after {BRAND.ticker} launches on Pons; no amounts
            are promised.
          </p>
        </Card>

        <Card title="Your current epoch">
          {!user.configured ? (
            <EmptyState title="Points indexer not connected" body="Your weekly points appear here once the Orrery API is configured for this deployment." />
          ) : !address ? (
            <EmptyState title="Connect a wallet to see your points" action={<ConnectButton />} />
          ) : user.loading ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : user.error ? (
            <ErrorState message="Could not load your rewards." onRetry={user.refetch} />
          ) : !user.data ? (
            <EmptyState title="0 points this epoch" body="Trade, swap, borrow, lend or fill OTC blocks to earn points." />
          ) : (
            <>
              {!user.data.currentEpoch.computed && <p className="mb-3 text-xs text-muted">The indexer has not computed live points for epoch {user.data.currentEpoch.epochId} yet.</p>}
              <dl className="grid grid-cols-2 gap-4">
                {(
                  [
                    ["Perps", user.data.currentEpoch.points.perps],
                    ["Swap", user.data.currentEpoch.points.swap],
                    ["Credit & Earn", user.data.currentEpoch.points.credit],
                    ["OTC", user.data.currentEpoch.points.otc],
                    ["Referral", user.data.currentEpoch.points.referral],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs uppercase tracking-wider text-muted">{k}</dt>
                    <dd className="font-mono-num mt-1 text-lg text-fg">{Number(v).toLocaleString("en-US", { maximumFractionDigits: 1 })}</dd>
                  </div>
                ))}
                <div className="col-span-2 border-t border-border pt-3">
                  <dt className="text-xs uppercase tracking-wider text-muted">Epoch {user.data.currentEpoch.epochId} total (provisional)</dt>
                  <dd className="font-mono-num mt-1 text-2xl text-fg">{Number(user.data.currentEpoch.points.total).toLocaleString("en-US", { maximumFractionDigits: 1 })}</dd>
                </div>
              </dl>
            </>
          )}
          <div className="mt-5 border-t border-border pt-4">
            <ClaimRewards distributor={distributor} claimable={user.data?.claimable ?? []} onClaimed={user.refetch} />
          </div>
        </Card>
      </div>
    </PageBody>
  );
}

/** Claims published epochs: OrreryRewardsDistributor.claim(epochId, amount, proof) with proofs from the API. */
function ClaimRewards({ distributor, claimable, onClaimed }: { distributor: `0x${string}` | undefined; claimable: UserRewards["claimable"]; onClaimed: () => void }) {
  const { address } = useAccount();
  const tx = useTxFlow();
  // The API's `claimed` flag comes from indexed events; confirm against the contract so a just-landed claim is hidden.
  const onchain = useReadContracts({
    contracts: claimable.map((c) => ({ address: distributor, abi: orreryRewardsDistributorAbi, functionName: "isClaimed" as const, args: [BigInt(c.epochId), address ?? zeroAddress] as const, chainId: activeChain.id })),
    query: { enabled: !!distributor && !!address && claimable.length > 0 },
  });
  const open = claimable.filter((c, i) => !c.claimed && !(onchain.data?.[i]?.status === "success" && onchain.data[i]!.result === true));

  if (!distributor) {
    return (
      <>
        <Button className="w-full" disabled aria-describedby="claim-reason">
          Claim {BRAND.ticker}
        </Button>
        <p id="claim-reason" className="mt-2 text-xs text-muted">
          Points keep accruing. Rewards distribution in {BRAND.ticker} will be announced after {BRAND.ticker} launches on Pons.
        </p>
      </>
    );
  }
  if (open.length === 0) {
    return (
      <>
        <Button className="w-full" disabled aria-describedby="claim-reason">
          Claim {BRAND.ticker}
        </Button>
        <p id="claim-reason" className="mt-2 text-xs text-muted">
          {address ? "No claimable epochs for this wallet yet." : "Connect a wallet to see claimable epochs."}
        </p>
      </>
    );
  }
  return (
    <div className="space-y-2">
      {open.map((c) => (
        <div key={c.epochId} className="flex items-center justify-between gap-3 rounded-md border border-border bg-bg px-3 py-2">
          <div className="text-sm">
            <div className="text-fg">Epoch {c.epochId}</div>
            <div className="font-mono-num text-xs text-muted">
              {formatFixed(BigInt(c.amountRaw), 18, 4)} {BRAND.tokenSymbol}
            </div>
          </div>
          <NetworkGate>
            <Button
              disabled={tx.busy}
              onClick={() =>
                void tx
                  .run({ address: distributor, abi: orreryRewardsDistributorAbi, functionName: "claim", args: [BigInt(c.epochId), BigInt(c.amountRaw), c.proof], label: `Claim epoch ${c.epochId}` })
                  .then((ok) => {
                    if (ok) {
                      void onchain.refetch();
                      onClaimed();
                    }
                  })
              }
            >
              Claim
            </Button>
          </NetworkGate>
        </div>
      ))}
      <TxStatus state={tx.state} onDismiss={tx.reset} />
    </div>
  );
}

function ReferralCard({ existing, boundTo, onCreated }: { existing?: string; boundTo: string | null; onCreated: () => void }) {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<"idle" | "signing" | "submitting" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const configured = apiConfigured;

  const active = created ?? existing;
  const link = active ? `${BRAND.url}/?ref=${active}` : null;
  const valid = REFERRAL_CODE_RE.test(normalizeReferralCode(code));

  async function submit() {
    if (!address || !valid) return;
    setError(null);
    try {
      setStatus("signing");
      // Byte-identical to the API verifier (apps/api/src/auth/referralMessage.ts); see src/lib/referralMessage.ts.
      const normalized = normalizeReferralCode(code);
      const nonce = generateReferralNonce();
      const issuedAt = new Date().toISOString();
      const message = buildReferralMessage({ action: "create", code: normalized, address, nonce, issuedAt, chainId: REFERRAL_CHAIN_ID });
      const signature = await signMessageAsync({ message });
      setStatus("submitting");
      await apiFetch("/v1/referrals/create", { method: "POST", body: JSON.stringify({ address: address.toLowerCase(), code: normalized, nonce, issuedAt, message, signature }) });
      setCreated(normalized);
      setStatus("done");
      playConfirmationChime();
      onCreated();
    } catch (e) {
      setStatus("error");
      setError(e instanceof Error ? e.message.split("\n")[0]! : "Something went wrong.");
    }
  }

  return (
    <Card title="Your referral link" action={<Badge tone="positive">No invite gate</Badge>}>
      {link ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2">
            <span className="font-mono-num min-w-0 flex-1 truncate text-sm text-fg">{link}</span>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(link).catch(() => undefined);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              }}
              className="inline-flex h-10 w-10 items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-fg"
              aria-label={copied ? "Copied" : "Copy referral link"}
            >
              {copied ? <IconCheck size={16} className="text-positive" /> : <IconCopy size={16} />}
            </button>
          </div>
          <p className="text-xs text-muted">Wallets that bind your code earn you a share of their fees as a rebate, according to your tier.</p>
          {boundTo && <ReferredBy code={boundTo} />}
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label htmlFor="ref-code" className="block text-sm text-muted">
            Choose a code (3–16 letters or numbers)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex min-h-[44px] flex-1 items-center rounded-md border border-border bg-bg px-3 focus-within:border-accent">
              <span className="font-mono-num shrink-0 text-sm text-muted">{BRAND.domain}/?ref=</span>
              <input
                id="ref-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 16))}
                className="font-mono-num min-w-0 flex-1 bg-transparent py-2 text-sm text-fg outline-none"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={code.length > 0 && !valid}
                disabled={!configured}
              />
            </div>
            {isConnected ? (
              <NetworkGate>
                <Button type="submit" disabled={!configured || !valid || status === "signing" || status === "submitting"}>
                  {status === "signing" ? "Sign in wallet…" : status === "submitting" ? "Creating…" : "Create link"}
                </Button>
              </NetworkGate>
            ) : (
              <ConnectButton label="Connect wallet" />
            )}
          </div>
          <p className="text-xs text-muted" role="status">
            {!configured
              ? "Referral creation needs the Orrery API, which is not configured for this deployment."
              : "You sign a gas-free text message (EIP-191) that the API verifies; no transaction is sent."}
          </p>
          {error && (
            <p className="text-xs text-negative" role="alert">
              {error}
            </p>
          )}
          {boundTo && <ReferredBy code={boundTo} />}
        </form>
      )}
    </Card>
  );
}

function ReferredBy({ code }: { code: string }) {
  return (
    <p className="text-xs text-muted">
      This wallet is referred by <span className="font-mono-num text-fg">{code}</span>.
    </p>
  );
}
