import { HARD_DENIED, PARAMS } from "@orrery/shared";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { IconArrowRight, IconChevronDown } from "@/components/icons";
import { OrreryIntro } from "@/components/intro/OrreryIntro";
import { Flow, HealthScale, RateCurve, RiskTable, TokenLaunchBlock, VestingCurve, REVENUE_STREAMS } from "@/components/marketing/diagrams";
import { MarketingFooter } from "@/components/marketing/MarketingFooter";
import { MarketingNav } from "@/components/marketing/MarketingNav";
import { MarketingFrame } from "@/components/marketing/Section";
import { BRAND } from "@/config/brand";
import { activeChain } from "@/config/chains";
import { FACTS } from "@/lib/facts";
import { bpsPct } from "@/lib/rates";

export const metadata: Metadata = {
  title: "How it works",
  description: `How ${BRAND.name} works: perps, swap, credit, earn, OTC and the permissionless buyback-and-burn on Robinhood Chain.`,
};

const STEPS = [
  { id: "connect", title: "Connect a wallet" },
  { id: "perps", title: "Perps" },
  { id: "swap", title: "Swap" },
  { id: "credit", title: "Credit" },
  { id: "earn", title: "Earn" },
  { id: "otc", title: "OTC Desk" },
  { id: "burn", title: "Buyback & burn" },
  { id: "token", title: `${BRAND.ticker} launch` },
  { id: "governance", title: "Governance & safety" },
  { id: "faq", title: "FAQ" },
] as const;

function Step({ n, id, title, lede, children, cta }: { n: number; id: string; title: string; lede: ReactNode; children?: ReactNode; cta?: { href: string; label: string } }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-24 border-t border-border py-14 first:border-t-0 first:pt-0 lg:py-20">
      <div className="flex items-baseline gap-4">
        <span className="font-mono-num text-sm text-accent">{String(n).padStart(2, "0")}</span>
        <h2 id={`${id}-h`} className="font-display text-4xl leading-tight tracking-tight text-fg sm:text-5xl">
          {title}
        </h2>
      </div>
      <div className="mt-5 max-w-2xl text-base leading-relaxed text-muted sm:text-[17px]">{lede}</div>
      {children && <div className="mt-8 space-y-6">{children}</div>}
      {cta && (
        <Link href={cta.href} className="mt-8 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-border px-5 text-sm font-medium text-fg hover:border-accent">
          {cta.label} <IconArrowRight size={15} />
        </Link>
      )}
    </section>
  );
}

function Points({ items }: { items: ReactNode[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {items.map((it, i) => (
        <li key={i} className="flex gap-3 rounded-lg border border-border bg-surface p-4 text-sm leading-relaxed text-muted">
          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
          <span>{it}</span>
        </li>
      ))}
    </ul>
  );
}

const M = ({ children }: { children: ReactNode }) => <span className="font-mono-num text-fg">{children}</span>;

const FAQ: Array<{ q: string; a: ReactNode }> = [
  {
    q: "Do I need an invite code?",
    a: <>No. Every screen is open the moment you connect a wallet. Referral codes only add fee rebates ({FACTS.tiers}) and points boosts.</>,
  },
  {
    q: `Can ${BRAND.name} move my Hyperliquid funds?`,
    a: "No. The agent key generated in your browser is approved for trading only; Hyperliquid itself prevents agent keys from withdrawing or transferring funds. Your margin never leaves your own account.",
  },
  {
    q: "What happens if an oracle stalls?",
    a: "Borrows and withdrawals need a fresh primary Chainlink price, so they pause safely. Liquidations do not: if the secondary source is stale they use the fresh primary, and if the primary is stale they can fall back to a fresh secondary where allowed.",
  },
  {
    q: "What if a tokenized stock's issuer pauses its oracle?",
    a: "New borrows against that stock are rejected while oraclePaused() is true. Repayments still work, so you can always reduce risk.",
  },
  {
    q: "Where do the fees go?",
    a: (
      <>
        All of them go to FeeBurnRouter: builder fee <M>{FACTS.builderFee}</M>, swap <M>{FACTS.swapFee}</M>, OTC <M>{FACTS.otcFee}</M> and the <M>{FACTS.reserveFactor}</M> credit interest cut. They
        are used to buy back and burn {BRAND.ticker}, minus the <M>{FACTS.bounty}</M> caller bounty.
      </>
    ),
  },
  {
    q: `Is ${BRAND.ticker} live?`,
    a: `Not yet. ${BRAND.ticker} is launching on ${FACTS.launchpad}, the token launchpad on Robinhood Chain, as a fair launch with a fixed ${FACTS.totalSupply} supply. Burns activate once ${BRAND.ticker} graduates on ${FACTS.launchpad} and the timelock points FeeBurnRouter at the graduated pool. Until then the burn ledger shows honest zero values and the top bar shows a launching badge.`,
  },
  {
    q: "Can governance pause my withdrawals?",
    a: "No. The pause guardian can only stop new deposits, borrows and OTC listings. Repayments, withdrawals, liquidations, OTC cancellations and vested claims are never pausable.",
  },
  {
    q: "Why are some tokens rejected?",
    a: `${HARD_DENIED.length} known impostor, empty-bridge and codeless addresses are on an immutable hard-deny list enforced in the contracts, the indexer and every token selector. Governance can never allow-list them.`,
  },
];

export default function HowItWorksPage() {
  return (
    <MarketingFrame>
      <MarketingNav />
      <main id="main">
        <header className="border-b border-border">
          <div className="mx-auto max-w-7xl px-5 pb-14 pt-12 sm:px-8 lg:pb-20 lg:pt-20">
            <div className="eyebrow">How it works</div>
            <h1 className="mt-4 max-w-4xl font-display text-5xl leading-[1.02] tracking-tight text-fg sm:text-6xl lg:text-7xl">
              Ten steps, <em className="text-accent">from wallet to burn.</em>
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted">
              Every mechanism, every fee and every limit, explained with the same parameters the contracts enforce. Nothing here is a projection.
            </p>
          </div>
        </header>

        <div className="mx-auto grid max-w-7xl gap-12 px-5 py-14 sm:px-8 lg:grid-cols-[220px_1fr] lg:py-20">
          <nav aria-label="On this page" className="hidden lg:block">
            <ol className="sticky top-24 space-y-0.5 border-l border-border">
              {STEPS.map((s, i) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="-ml-px flex min-h-[36px] items-center gap-3 border-l border-transparent pl-4 text-sm text-muted transition hover:border-accent hover:text-fg">
                    <span className="font-mono-num text-xs">{String(i + 1).padStart(2, "0")}</span>
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="min-w-0">
            <Step
              n={1}
              id="connect"
              title="Connect a wallet"
              lede={
                <>
                  Connect any EVM wallet on {activeChain.name} (chain <M>{activeChain.id}</M>). There is no invite wall, waitlist or KYC gate. If your wallet is on another network,
                  every panel offers a one-click switch.
                </>
              }
            >
              <Flow
                label="Onboarding flow"
                nodes={[
                  { title: "Your wallet", sub: "RainbowKit / WalletConnect" },
                  { title: activeChain.name, sub: `Chain ${activeChain.id}` },
                  { title: "Every screen unlocked", sub: "Perps, Swap, Credit, Earn, OTC", tone: "accent" },
                ]}
              />
            </Step>

            <Step
              n={2}
              id="perps"
              title="Perps"
              lede={
                <>
                  Trade Hyperliquid perpetuals from your own Hyperliquid account. {BRAND.name} never custodies margin: a one-time setup creates a trading-only agent key in your browser
                  and approves a <M>{FACTS.builderFee}</M> builder fee that is routed entirely to the buyback-and-burn.
                </>
              }
              cta={{ href: "/perps", label: "Open the perps terminal" }}
            >
              <Flow
                label="Perps signing flow"
                nodes={[
                  { title: "Your wallet signs once", sub: "ApproveAgent + ApproveBuilderFee (EIP-712)" },
                  { title: "Browser agent key", sub: "Encrypted locally · trade-only · cannot withdraw", tone: "accent" },
                  { title: "Hyperliquid L1", sub: "Orders carry the builder fee" },
                  { title: "Your HL account", sub: "Margin and PnL stay yours" },
                ]}
              />
              <Points
                items={[
                  "Market, limit, stop, reduce-only, post-only, IOC and GTC orders with TP/SL and a live liquidation-price preview.",
                  <>Fee preview shows Hyperliquid&apos;s base fee plus the <M>{FACTS.builderFee}</M> builder fee, separately.</>,
                  <>
                    <strong className="font-semibold text-fg">1-Click Spot Hedge:</strong> reads your cbBTC, WETH and stock balances on {activeChain.name} and pre-fills a 25%, 50% or 100%
                    delta-neutral short on the matching Hyperliquid market, only where that market really exists.
                  </>,
                  "Borrow-to-Perps: draw USDG against your stocks in one transaction, then follow a guided checklist to fund Hyperliquid margin.",
                ]}
              />
            </Step>

            <Step
              n={3}
              id="swap"
              title="Swap"
              lede={
                <>
                  Swaps route through the canonical Uniswap v4 deployment on {activeChain.name} with a transparent <M>{FACTS.swapFee}</M> fee (hard ceiling <M>{FACTS.swapFeeMax}</M>) sent
                  to FeeBurnRouter. Quotes come live from V4Quoter; approvals use Permit2.
                </>
              }
              cta={{ href: "/swap", label: "Open swap" }}
            >
              <Flow
                label="Swap routing"
                nodes={[
                  { title: "Token in", sub: "Verified token list" },
                  { title: "Hard-deny check", sub: `${HARD_DENIED.length} impostor addresses rejected`, tone: "danger" },
                  { title: "OrrerySwapRouter", sub: `${FACTS.swapFee} fee → FeeBurnRouter`, tone: "accent" },
                  { title: "Uniswap v4 PoolManager", sub: "Live pool liquidity" },
                  { title: "Token out", sub: "Min-out enforced" },
                ]}
              />
              <p className="text-sm leading-relaxed text-muted">
                Pasting a hard-denied address, such as the fake 18-decimal WBTC or the empty gateway cbBTC, shows a red banner explaining exactly why it is blocked. The same list is enforced
                on-chain, so no interface can route around it.
              </p>
            </Step>

            <Step
              n={4}
              id="credit"
              title="Credit"
              lede={
                <>
                  Deposit tokenized stocks, cbBTC or WETH into one cross-collateral account and borrow USDG from the {BRAND.name} vault. Each asset has its own limits; your health factor
                  is the liquidation-threshold-weighted value of your collateral divided by your debt.
                </>
              }
              cta={{ href: "/credit", label: "Open credit" }}
            >
              <div className="rounded-xl border border-border bg-surface p-5 font-mono-num text-sm text-fg">
                Health factor = Σ (collateral value × liquidation threshold) ÷ debt
              </div>
              <RiskTable />
              <HealthScale />
              <Points
                items={[
                  <>
                    <strong className="font-semibold text-fg">Partial liquidations.</strong> Between HF <M>{FACTS.partialHfFloor}</M> and <M>1.00</M> a liquidator can repay at most{" "}
                    <M>{FACTS.partialClose}</M> of the debt, receiving collateral plus the asset&apos;s liquidation bonus. Healthy equity is preserved.
                  </>,
                  <>
                    <strong className="font-semibold text-fg">Dual oracle.</strong> Borrows need a fresh Chainlink price that agrees with a TWAP or reference feed. Liquidations use the
                    more conservative of the two, and keep working if the secondary stalls.
                  </>,
                  <>
                    <strong className="font-semibold text-fg">LP NFT collateral.</strong> Lock a Uniswap v4 position at <M>{FACTS.lpLtv}</M> LTV (<M>{FACTS.lpLiqThreshold}</M> liquidation
                    threshold) and keep claiming its fees. Value comes from oracle prices, never the pool&apos;s spot price.
                  </>,
                  <>
                    <strong className="font-semibold text-fg">Fixed-rate P2P.</strong> Lenders and borrowers agree a fixed APR (<M>{FACTS.fixedAprRange}</M>) for <M>{FACTS.fixedDurationRange}</M>.
                    Interest is deterministic; <M>{FACTS.fixedCreditCut}</M> of it goes to the burn.
                  </>,
                ]}
              />
            </Step>

            <Step
              n={5}
              id="earn"
              title="Earn"
              lede={
                <>
                  Deposit USDG into the orUSDG vault (ERC-4626) to fund borrowers. Rates follow a kinked utilization curve: <M>{FACTS.baseRate}</M> base, rising to <M>{FACTS.rateAtKink}</M>{" "}
                  at <M>{FACTS.kink}</M> utilization, then steeply to <M>{FACTS.rateAtMax}</M> at 100% to pull liquidity back in.
                </>
              }
              cta={{ href: "/earn", label: "Open earn" }}
            >
              <RateCurve />
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border bg-surface p-4">
                  <div className="font-mono-num text-2xl text-fg">{FACTS.lenderShare}</div>
                  <div className="mt-1 text-sm text-muted">of borrow interest goes to orUSDG depositors</div>
                </div>
                <div className="rounded-lg border border-accent/50 bg-accent/5 p-4">
                  <div className="font-mono-num text-2xl text-fg">{FACTS.reserveFactor}</div>
                  <div className="mt-1 text-sm text-muted">goes to FeeBurnRouter (hard cap {FACTS.reserveFactorMax})</div>
                </div>
              </div>
              <p className="text-sm text-muted">
                Withdrawals and redemptions can never be paused. Virtual shares (decimals offset <M>{PARAMS.vault.decimalsOffset}</M>) defeat first-depositor inflation attacks.
              </p>
            </Step>

            <Step
              n={6}
              id="otc"
              title="OTC Desk"
              lede={
                <>
                  Sell or buy size without touching the chart. Makers escrow tokens in OrreryOTC at a fixed price; takers fill all or part of it. A <M>{FACTS.otcFee}</M> fee (ceiling{" "}
                  <M>{FACTS.otcFeeMax}</M>) goes to the burn.
                </>
              }
              cta={{ href: "/otc", label: "Open the OTC desk" }}
            >
              <Points
                items={[
                  <>
                    <strong className="font-semibold text-fg">Partial fills.</strong> A minimum fill size lets several buyers take pieces of one block.
                  </>,
                  <>
                    <strong className="font-semibold text-fg">Private links.</strong> Restrict a deal to one counterparty address and share its /otc/[dealId] URL. Private deals never appear on
                    the public board.
                  </>,
                  <>
                    <strong className="font-semibold text-fg">Cliff + linear vesting.</strong> Discounted blocks can vest on-chain: nothing unlocks before the cliff, then tokens release
                    linearly and are claimed from the contract.
                  </>,
                  <>
                    <strong className="font-semibold text-fg">Always cancellable.</strong> Makers can cancel unfilled remainders at any time, even while new listings are paused.
                  </>,
                ]}
              />
              <VestingCurve />
            </Step>

            <Step
              n={7}
              id="burn"
              title="Buyback & burn"
              lede={
                <>
                  Every revenue stream lands in FeeBurnRouter. When pending USDG reaches <M>{FACTS.burnThreshold}</M> and the <M>{FACTS.burnCooldown}</M> cooldown has passed, anyone can
                  call executeBuybackAndBurn() and earn a <M>{FACTS.bounty}</M> bounty.
                </>
              }
              cta={{ href: "/burns", label: "Open the burn ledger" }}
            >
              <Flow
                label="Buyback and burn"
                nodes={[
                  { title: "Fee sources", sub: REVENUE_STREAMS.map((s) => `${s.name.split(" ")[0]} ${s.rate}`).join(" · ") },
                  { title: "FeeBurnRouter", sub: `Accrues USDG · threshold ${FACTS.burnThreshold}`, tone: "accent" },
                  { title: "Anyone executes", sub: `${FACTS.bounty} bounty to caller` },
                  { title: `USDG → ${BRAND.ticker}`, sub: `Graduated ${FACTS.launchpad} pool · min-out floor` },
                  { title: "burn()", sub: "totalSupply decreases", tone: "accent" },
                ]}
              />
              <dl className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ["Burn threshold", FACTS.burnThreshold, `Bounded ${FACTS.burnThresholdRange}`],
                  ["Cooldown", FACTS.burnCooldown, `Bounded ${FACTS.burnCooldownRange}`],
                  ["Max per call", FACTS.maxBurnPerCall, "Large balances burn in chunks"],
                  ["Caller bounty", FACTS.bounty, `Hard cap ${FACTS.bountyMax}`],
                ].map(([k, v, s]) => (
                  <div key={k} className="bg-surface p-4">
                    <dt className="text-xs uppercase tracking-wider text-muted">{k}</dt>
                    <dd className="mt-1 font-mono-num text-lg text-fg">{v}</dd>
                    <dd className="mt-0.5 text-xs text-muted">{s}</dd>
                  </div>
                ))}
              </dl>
            </Step>

            <Step
              n={8}
              id="token"
              title={`${BRAND.ticker} launch`}
              lede={
                <>
                  A {FACTS.launchpad} fair launch with a fixed supply of <M>{FACTS.totalSupply}</M> {BRAND.tokenSymbol}. No team allocation is minted by the protocol. Supply only ever goes
                  down, through burns.
                </>
              }
            >
              <TokenLaunchBlock />
            </Step>

            <Step
              n={9}
              id="governance"
              title="Governance & safety"
              lede={
                <>
                  Core contracts are non-upgradeable. Parameter changes stay inside immutable bounds and wait <M>{FACTS.timelock}</M> in an OwnerTimelock controlled by a 3-of-5 Safe
                  multisig.
                </>
              }
              cta={{ href: "/docs/trust", label: "Read the trust model" }}
            >
              <div className="grid gap-4 md:grid-cols-3">
                <div className="rounded-xl border border-border bg-surface p-5">
                  <h3 className="text-sm font-semibold text-fg">Governance can</h3>
                  <ul className="mt-3 space-y-2 text-sm text-muted">
                    <li>Adjust LTVs, caps and fees within hard ceilings</li>
                    <li>Approve new collateral and LP pools</li>
                    <li>Act only after the timelock delay ({FACTS.timelock})</li>
                  </ul>
                </div>
                <div className="rounded-xl border border-warning/40 bg-warning/5 p-5">
                  <h3 className="text-sm font-semibold text-fg">Pause guardian can</h3>
                  <ul className="mt-3 space-y-2 text-sm text-muted">
                    <li>Pause new deposits, borrows and OTC listings</li>
                    <li>Nothing else: unpausing needs the timelock</li>
                  </ul>
                </div>
                <div className="rounded-xl border border-negative/40 bg-negative/5 p-5">
                  <h3 className="text-sm font-semibold text-fg">Nobody can ever</h3>
                  <ul className="mt-3 space-y-2 text-sm text-muted">
                    <li>Seize collateral or block repayments and withdrawals</li>
                    <li>Pause liquidations, OTC cancellations or vested claims</li>
                    <li>Allow-list hard-denied tokens or mint more {BRAND.ticker}</li>
                  </ul>
                </div>
              </div>
            </Step>

            <Step n={10} id="faq" title="FAQ" lede="Short answers to the questions people ask first.">
              <div className="divide-y divide-border rounded-xl border border-border bg-surface">
                {FAQ.map((f) => (
                  <details key={f.q} className="group">
                    <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 px-5 text-left text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">
                      {f.q}
                      <IconChevronDown size={18} className="shrink-0 text-muted transition group-open:rotate-180" />
                    </summary>
                    <div className="px-5 pb-5 text-sm leading-relaxed text-muted">{f.a}</div>
                  </details>
                ))}
              </div>
              <p className="text-sm text-muted">
                Referral tiers: {PARAMS.referralTiers.map((t) => `${bpsPct(t.rebateBps)} from $${t.minVolumeUsd.toLocaleString("en-US")}`).join(" · ")} referred volume.
              </p>
            </Step>
          </div>
        </div>
      </main>
      <MarketingFooter />
      <OrreryIntro />
    </MarketingFrame>
  );
}
