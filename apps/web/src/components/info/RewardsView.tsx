"use client";

import { PARAMS } from "@orrery/shared";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useState } from "react";
import { createSiweMessage, generateSiweNonce } from "viem/siwe";
import { useAccount, useSignMessage } from "wagmi";
import { PageBody, PageHeader } from "@/components/info/PageHeader";
import { IconCheck, IconCopy } from "@/components/icons";
import { Badge, Button, Card, EmptyState, ErrorState, NetworkGate, Skeleton } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { activeChain } from "@/config/chains";
import { apiConfigured, apiFetch, useApi } from "@/hooks/useApi";
import { playConfirmationChime } from "@/lib/audio/orreryAudio";
import { orreryAddress } from "@/lib/contracts";
import { bpsPct } from "@/lib/rates";

type UserRewards = {
  referral?: { code: string; tier: number; referredVolumeUsd: number | string } | null;
  currentEpoch?: { epochId: number; perps: number; swapOtc: number; creditEarn: number; lpCredit: number; total: number } | null;
};

const CODE_RE = /^[A-Za-z0-9]{3,16}$/;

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
  const referredVolume = Number(user.data?.referral?.referredVolumeUsd ?? 0);
  const tier = user.data?.referral?.tier ?? 1;
  const nextTier = PARAMS.referralTiers.find((t) => t.minVolumeUsd > referredVolume);
  const prevMin = PARAMS.referralTiers.filter((t) => t.minVolumeUsd <= referredVolume).at(-1)?.minVolumeUsd ?? 0;
  const tierProgress = nextTier ? Math.min(100, ((referredVolume - prevMin) / (nextTier.minVolumeUsd - prevMin)) * 100) : 100;

  return (
    <PageBody>
      <PageHeader eyebrow="Open access" title="Rewards">
        Referrals add fee rebates and points boosts. They never gate access: anyone can trade without a code.
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <ReferralCard existing={user.data?.referral?.code} onCreated={user.refetch} />

        <Card title="Referral tiers">
          <ol className="space-y-2">
            {PARAMS.referralTiers.map((t) => (
              <li
                key={t.tier}
                className={`flex items-center justify-between rounded-lg border px-4 py-3 ${t.tier === tier && user.data?.referral ? "border-accent/60 bg-accent/5" : "border-border"}`}
              >
                <div>
                  <div className="text-sm font-medium text-fg">Tier {t.tier}</div>
                  <div className="text-xs text-muted">{t.minVolumeUsd === 0 ? "Default for every code" : `≥ $${t.minVolumeUsd.toLocaleString("en-US")} referred volume`}</div>
                </div>
                <span className="font-mono-num text-lg text-accent">{bpsPct(t.rebateBps)}</span>
              </li>
            ))}
          </ol>
          {user.data?.referral && (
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
            Epochs close every 7 days. A Merkle root of every wallet&apos;s points is published on-chain and each wallet claims its own allocation with a proof.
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
          ) : !user.data?.currentEpoch ? (
            <EmptyState title="0 points this epoch" body="Trade, swap, borrow, lend or fill OTC blocks to earn points." />
          ) : (
            <dl className="grid grid-cols-2 gap-4">
              {[
                ["Perps", user.data.currentEpoch.perps],
                ["Swap & OTC", user.data.currentEpoch.swapOtc],
                ["Credit & Earn", user.data.currentEpoch.creditEarn],
                ["LP credit", user.data.currentEpoch.lpCredit],
              ].map(([k, v]) => (
                <div key={k as string}>
                  <dt className="text-xs uppercase tracking-wider text-muted">{k}</dt>
                  <dd className="font-mono-num mt-1 text-lg text-fg">{Number(v).toLocaleString("en-US", { maximumFractionDigits: 1 })}</dd>
                </div>
              ))}
              <div className="col-span-2 border-t border-border pt-3">
                <dt className="text-xs uppercase tracking-wider text-muted">Epoch {user.data.currentEpoch.epochId} total</dt>
                <dd className="font-mono-num mt-1 text-2xl text-fg">{user.data.currentEpoch.total.toLocaleString("en-US", { maximumFractionDigits: 1 })}</dd>
              </div>
            </dl>
          )}
          <div className="mt-5 border-t border-border pt-4">
            <Button className="w-full" disabled aria-describedby="claim-reason">
              Claim {BRAND.ticker}
            </Button>
            <p id="claim-reason" className="mt-2 text-xs text-muted">
              {distributor ? "No claimable epochs for this wallet yet." : `${BRAND.ticker} rewards claims open in Stage 3 when OrreryRewardsDistributor is deployed.`}
            </p>
          </div>
        </Card>
      </div>
    </PageBody>
  );
}

function ReferralCard({ existing, onCreated }: { existing?: string; onCreated: () => void }) {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<"idle" | "signing" | "submitting" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const configured = apiConfigured;

  const active = created ?? existing;
  const link = active ? `https://${BRAND.domain}/?ref=${active}` : null;
  const valid = CODE_RE.test(code);

  async function submit() {
    if (!address || !valid) return;
    setError(null);
    try {
      setStatus("signing");
      const message = createSiweMessage({
        domain: typeof window !== "undefined" ? window.location.host : BRAND.domain,
        uri: typeof window !== "undefined" ? window.location.origin : `https://${BRAND.domain}`,
        address,
        chainId: activeChain.id,
        nonce: generateSiweNonce(),
        version: "1",
        statement: `Create ${BRAND.name} referral code ${code}`,
        issuedAt: new Date(),
      });
      const signature = await signMessageAsync({ message });
      setStatus("submitting");
      await apiFetch("/v1/referrals/create", { method: "POST", body: JSON.stringify({ address, code, message, signature }) });
      setCreated(code);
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
              : "You sign a gas-free Sign-In with Ethereum message; no transaction is sent."}
          </p>
          {error && (
            <p className="text-xs text-negative" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </Card>
  );
}
