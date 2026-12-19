"use client";

import { DEPLOYMENTS, FEEDS, HARD_DENIED, TOKENS, UNISWAP_V4, type OrreryContractName } from "@orrery/shared";
import { useId, useState, type KeyboardEvent } from "react";
import { IconCheck, IconCopy, IconExternal } from "@/components/icons";
import { Badge, cx } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { ACTIVE_CHAIN_ID, activeChain, explorerAddress } from "@/config/chains";
import { orreryAddress } from "@/lib/contracts";
import { shortAddress } from "@/lib/format/address";

const ORRERY_CONTRACTS: OrreryContractName[] = [
  "OwnerTimelock",
  "OrreryAssetRegistry",
  "OrreryPriceOracle",
  "FeeBurnRouter",
  "OrreryVault",
  "OrreryCredit",
  "OrreryLPCredit",
  "OrreryFixedCredit",
  "OrrerySwapRouter",
  "OrreryOTC",
];

/**
 * Listed only once an address exists. $ORRY launches on Pons rather than through our deploy
 * scripts, and the vesting / rewards / LP-locker contracts are not part of that launch.
 */
const OPTIONAL_CONTRACTS: OrreryContractName[] = ["OrreryToken", "OrreryRewardsDistributor", "OrreryVesting", "OrreryLpLocker"];

const UNI_LABELS: Record<keyof typeof UNISWAP_V4, string> = {
  poolManager: "PoolManager",
  positionManager: "PositionManager",
  v4Quoter: "V4Quoter",
  stateView: "StateView",
  universalRouterModified: "UniversalRouter (modified)",
  universalRouterOfficial: "UniversalRouter (official)",
  permit2: "Permit2",
  positionDescriptor: "PositionDescriptor",
};

type Row = { name: string; detail?: string; address?: string; badge?: { tone: "neutral" | "positive" | "warning" | "negative" | "accent"; label: string } };

function AddressCell({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard denied */
    }
  };
  return (
    <div className="flex items-center gap-1">
      <span className="font-mono-num text-[13px] text-fg" title={address}>
        <span className="hidden md:inline">{shortAddress(address, 8)}</span>
        <span className="md:hidden">{shortAddress(address, 4)}</span>
      </span>
      <button
        type="button"
        onClick={copy}
        className="inline-flex h-9 w-9 items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-fg"
        aria-label={copied ? "Copied" : `Copy address ${address}`}
      >
        {copied ? <IconCheck size={15} className="text-positive" /> : <IconCopy size={15} />}
      </button>
      <a
        href={explorerAddress(address)}
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex h-9 w-9 items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-fg"
        aria-label={`Open ${address} on Blockscout`}
      >
        <IconExternal size={15} />
      </a>
    </div>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={`${r.name}-${r.address ?? "none"}`} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium text-fg">{r.name}</span>
            {r.detail && <span className="hidden truncate text-xs text-muted lg:inline">{r.detail}</span>}
            {r.badge && <Badge tone={r.badge.tone}>{r.badge.label}</Badge>}
          </div>
          {r.address ? <AddressCell address={r.address} /> : <span className="font-mono-num text-[13px] text-muted">Not deployed yet</span>}
        </li>
      ))}
    </ul>
  );
}

/** Verified Robinhood Chain address directory, straight from @orrery/shared + deployments JSON. */
export function ContractDirectory() {
  const deployment = DEPLOYMENTS[ACTIVE_CHAIN_ID];
  const orreryRows: Row[] = [
    ...ORRERY_CONTRACTS.map((n): Row => {
      const a = deployment?.contracts[n];
      return { name: n, address: a, badge: a ? { tone: "positive", label: "Deployed" } : { tone: "neutral", label: "Pending" } };
    }),
    ...OPTIONAL_CONTRACTS.flatMap((n): Row[] => {
      // orreryAddress also resolves OrreryToken from NEXT_PUBLIC_ORRY_TOKEN_ADDRESS.
      const a = orreryAddress(n);
      if (!a) return [];
      return n === "OrreryToken"
        ? [{ name: BRAND.ticker, detail: "Launched on Pons", address: a, badge: { tone: "positive", label: "Live" } }]
        : [{ name: n, address: a, badge: { tone: "positive", label: "Deployed" } }];
    }),
  ];
  const tabs: Array<{ key: string; label: string; count: number; rows: Row[]; note: string }> = [
    {
      key: "tokens",
      label: "Tokens",
      count: TOKENS.length,
      note: `Verified live on ${activeChain.name}. Stock tokens are Robinhood-issued.`,
      rows: TOKENS.map((t) => ({
        name: t.symbol,
        detail: `${t.name} · ${t.decimals} dp`,
        address: t.address,
        badge: t.lowLiquidity ? { tone: "warning", label: "OTC only" } : t.creditCollateral ? { tone: "accent", label: "Collateral" } : undefined,
      })),
    },
    {
      key: "feeds",
      label: "Chainlink feeds",
      count: FEEDS.length,
      note: "Chainlink proxies, 8 decimals. Reference feeds are secondary sanity sources, not collateral.",
      rows: FEEDS.map((f) => ({ name: f.description, detail: f.asset, address: f.proxy, badge: f.referenceOnly ? { tone: "neutral", label: "Reference" } : undefined })),
    },
    {
      key: "uniswap",
      label: "Uniswap v4",
      count: Object.keys(UNISWAP_V4).length,
      note: "Canonical Uniswap v4 deployment used by the swap router and LP credit.",
      rows: (Object.keys(UNISWAP_V4) as Array<keyof typeof UNISWAP_V4>).map((k) => ({ name: UNI_LABELS[k], address: UNISWAP_V4[k] })),
    },
    {
      key: "orrery",
      label: "Orrery",
      count: orreryRows.length,
      note: deployment?.deployedAt
        ? `Written by the Foundry deploy script on ${deployment.deployedAt}.`
        : `Addresses appear here automatically once the Foundry deploy script broadcasts. Nothing is deployed yet. ${BRAND.ticker} launches on Pons and is listed here once its address is set.`,
      rows: orreryRows,
    },
    {
      key: "denied",
      label: "Hard-denied",
      count: HARD_DENIED.length,
      note: "Immutable blocklist enforced in contracts, indexer and token selectors. Governance can never allow-list these.",
      rows: HARD_DENIED.map((d) => ({ name: d.identity, detail: d.reason, address: d.address, badge: { tone: "negative", label: "Denied" } })),
    },
  ];
  const [active, setActive] = useState(0);
  const base = useId();
  const tab = tabs[active]!;

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = (active + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
    setActive(next);
    document.getElementById(`${base}-tab-${next}`)?.focus();
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div role="tablist" aria-label="Contract directory" className="flex overflow-x-auto border-b border-border">
        {tabs.map((t, i) => (
          <button
            key={t.key}
            id={`${base}-tab-${i}`}
            role="tab"
            type="button"
            aria-selected={i === active}
            aria-controls={`${base}-panel`}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
            onKeyDown={onKey}
            className={cx(
              "relative flex min-h-[48px] shrink-0 items-center gap-2 px-4 text-sm transition sm:px-5",
              i === active ? "text-fg" : "text-muted hover:text-fg",
            )}
          >
            {t.label}
            <span className="font-mono-num text-xs text-muted">{t.count}</span>
            {i === active && <span aria-hidden className="absolute inset-x-3 bottom-0 h-[2px] bg-accent" />}
          </button>
        ))}
      </div>
      <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-tab-${active}`}>
        <p className="border-b border-border px-4 py-3 text-xs text-muted sm:px-5">{tab.note}</p>
        <div className="max-h-[460px] overflow-y-auto">
          <Rows rows={tab.rows} />
        </div>
      </div>
    </div>
  );
}
