import Link from "next/link";
import { BlockHeartbeat } from "@/components/shell/Controls";
import { IconArrowRight, IconBurns, IconCredit, IconOtc, IconPerps, IconShield } from "@/components/icons";
import { OrreryIntro } from "@/components/intro/OrreryIntro";
import { ContractDirectory } from "@/components/marketing/ContractDirectory";
import { FeeBurnFlow, HeroOrrery } from "@/components/marketing/diagrams";
import { MarketingFooter } from "@/components/marketing/MarketingFooter";
import { MarketingNav } from "@/components/marketing/MarketingNav";
import { MarketingFrame, Section } from "@/components/marketing/Section";
import { TelemetryStats } from "@/components/marketing/TelemetryStats";
import { BRAND } from "@/config/brand";
import { activeChain } from "@/config/chains";
import { TRUST_MODEL, UPGRADES } from "@/lib/content";
import { FACTS } from "@/lib/facts";

function Headline() {
  const parts = BRAND.tagline.split(", ");
  if (parts.length < 3) return <>{BRAND.tagline}</>;
  return (
    <>
      {parts[0]},<br />
      <em className="text-accent">{parts[1]},</em>
      <br />
      {parts.slice(2).join(", ")}
    </>
  );
}

const PILLARS = [
  {
    href: "/perps",
    icon: IconPerps,
    title: "Perps",
    body: "Trade Hyperliquid order books from your own account with a browser agent key that cannot withdraw. 1-Click Spot Hedge for your Robinhood Chain holdings.",
    facts: [["Builder fee", FACTS.builderFee], ["Custody", "Your HL account"]],
  },
  {
    href: "/credit",
    icon: IconCredit,
    title: "Credit",
    body: "Borrow USDG against tokenized stocks, cbBTC, WETH or Uniswap v4 LP NFTs. Partial liquidations and a dual oracle keep positions fair.",
    facts: [["Max LTV", `${FACTS.ltvMin}–${FACTS.ltvMax}`], ["Partial close", FACTS.partialClose]],
  },
  {
    href: "/otc",
    icon: IconOtc,
    title: "OTC Desk",
    body: "List blocks with partial fills, private counterparty links and on-chain cliff + linear vesting. Escrow sits in a non-upgradeable contract.",
    facts: [["Deal fee", FACTS.otcFee], ["Vesting", "Cliff + linear"]],
  },
  {
    href: "/burns",
    icon: IconBurns,
    title: "Burns",
    body: `Every fee flows to FeeBurnRouter. Anyone can execute the buyback-and-burn once the threshold is met and keep the bounty. Watch every burn on the live ledger.`,
    facts: [["Caller bounty", FACTS.bounty], ["Threshold", FACTS.burnThreshold]],
  },
] as const;

export default function HomePage() {
  return (
    <MarketingFrame>
      <MarketingNav />
      <main id="main">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border">
          <div className="orrery-grid pointer-events-none absolute inset-0 opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" aria-hidden />
          <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[1.15fr_1fr] lg:pb-24 lg:pt-16">
            <div>
              <div className="inline-flex items-center gap-3 rounded-full border border-border bg-surface/80 py-1.5 pl-3 pr-4">
                <BlockHeartbeat compact />
                <span className="h-3 w-px bg-border" aria-hidden />
                <span className="eyebrow !tracking-[0.12em]">
                  {activeChain.name} · {activeChain.id}
                </span>
              </div>
              <h1 className="mt-7 font-display text-[2.75rem] leading-[1.02] tracking-tight text-fg sm:text-6xl lg:text-[4.6rem]">
                <Headline />
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-muted sm:text-lg">{BRAND.description}</p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/perps"
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-accent px-6 text-sm font-semibold text-accent-fg transition hover:brightness-110"
                >
                  Launch app <IconArrowRight size={16} />
                </Link>
                <Link
                  href="/how-it-works"
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-full border border-border px-6 text-sm font-semibold text-fg transition hover:border-accent"
                >
                  How it works
                </Link>
              </div>
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
                {["Open access, no invite codes", "Non-custodial", "Non-upgradeable core contracts"].map((t) => (
                  <li key={t} className="inline-flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="mx-auto w-full max-w-[520px]">
              <HeroOrrery className="h-auto w-full" />
            </div>
          </div>
          <div className="relative mx-auto max-w-7xl px-5 pb-14 sm:px-8">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 className="eyebrow">Live protocol telemetry</h2>
              <Link href="/markets" className="text-xs text-muted hover:text-fg">
                Markets →
              </Link>
            </div>
            <TelemetryStats />
          </div>
        </section>

        {/* Pillars */}
        <Section
          id="pillars"
          eyebrow="One hub, four instruments"
          title={<>Everything settles on {activeChain.name}.</>}
          intro="Connect a wallet and use any of it immediately. Referral codes add rebates and points; they never gate access."
        >
          <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {PILLARS.map((p) => {
              const Icon = p.icon;
              return (
                <Link key={p.href} href={p.href} className="group flex flex-col bg-surface p-6 transition hover:bg-surface-2 focus-visible:z-10">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border text-accent">
                      <Icon size={19} />
                    </span>
                    <IconArrowRight size={18} className="text-muted transition group-hover:translate-x-0.5 group-hover:text-accent" />
                  </div>
                  <h3 className="mt-8 font-display text-3xl text-fg">{p.title}</h3>
                  <p className="mt-3 flex-1 text-sm leading-relaxed text-muted">{p.body}</p>
                  <dl className="mt-6 grid grid-cols-2 gap-3 border-t border-border pt-4">
                    {p.facts.map(([k, v]) => (
                      <div key={k}>
                        <dt className="text-[11px] uppercase tracking-wider text-muted">{k}</dt>
                        <dd className="font-mono-num mt-0.5 text-sm text-fg">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </Link>
              );
            })}
          </div>
        </Section>

        {/* Six upgrades */}
        <div className="border-y border-border bg-surface">
          <Section
            id="upgrades"
            eyebrow="What's different"
            title="Six upgrades over the unified-hub model."
            intro="The Perps + Swap + Credit + OTC + burn thesis, rebuilt around what Robinhood Chain actually has on day one: tokenized equities, Chainlink feeds and Uniswap v4."
          >
            <ol className="grid gap-x-10 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
              {UPGRADES.map((u, i) => (
                <li key={u.title} className="border-t border-border pt-6">
                  <div className="font-display text-5xl leading-none text-accent">{String(i + 1).padStart(2, "0")}</div>
                  <h3 className="mt-5 text-lg font-semibold text-fg">{u.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{u.body}</p>
                </li>
              ))}
            </ol>
          </Section>
        </div>

        {/* Fee & burn */}
        <Section
          id="burn"
          eyebrow={`Fee & burn flow`}
          title={<>Revenue in, {BRAND.ticker} out.</>}
          intro={
            <>
              Four revenue streams settle into one contract. When the balance crosses the threshold, any wallet can execute the buyback-and-burn and keep a{" "}
              <span className="font-mono-num text-fg">{FACTS.bounty}</span> bounty. No keeper, no discretion.
            </>
          }
        >
          <FeeBurnFlow />
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/burns" className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-border px-5 text-sm font-medium text-fg hover:border-accent">
              Open the burn ledger <IconArrowRight size={15} />
            </Link>
            <Link href="/docs/fees-and-burns" className="inline-flex min-h-[44px] items-center px-3 text-sm text-muted hover:text-fg">
              Read the fee spec
            </Link>
          </div>
        </Section>

        {/* Trust */}
        <div className="border-y border-border bg-surface">
          <Section
            id="trust"
            eyebrow="Trust model"
            title="Exactly who holds what."
            intro={`${BRAND.name} is software, not a custodian. These are the full answers, not a summary of them.`}
          >
            <div className="grid gap-10 lg:grid-cols-[1fr_2fr]">
              <div className="flex flex-col gap-5">
                <div className="flex items-start gap-3 rounded-xl border border-border bg-bg p-5">
                  <IconShield size={22} className="mt-0.5 shrink-0 text-accent" />
                  <p className="text-sm leading-relaxed text-muted">
                    Parameter changes wait {FACTS.timelock} in the OwnerTimelock. The pause guardian can only stop <em>new</em> activity: repayments, withdrawals,
                    liquidations, OTC cancellations and vested claims always work.
                  </p>
                </div>
                <Link
                  href="/docs/trust"
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 self-start rounded-full bg-accent px-6 text-sm font-semibold text-accent-fg hover:brightness-110"
                >
                  Read the trust model <IconArrowRight size={16} />
                </Link>
              </div>
              <dl className="divide-y divide-border border-y border-border">
                {TRUST_MODEL.slice(0, 5).map((t) => (
                  <div key={t.q} className="grid gap-2 py-5 sm:grid-cols-[minmax(0,15rem)_1fr] sm:gap-6">
                    <dt className="text-sm font-semibold text-fg">{t.q}</dt>
                    <dd className="text-sm leading-relaxed text-muted">{t.a}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Section>
        </div>

        {/* Directory */}
        <Section
          id="contracts"
          eyebrow="Verified contract directory"
          title="Every address, checked against the chain."
          intro={`Tokens, Chainlink feeds and Uniswap v4 contracts verified on ${activeChain.name}, plus ${BRAND.name}'s own contracts as they are deployed. Click through to Blockscout for any of them.`}
        >
          <ContractDirectory />
        </Section>

        {/* CTA */}
        <section className="border-t border-border">
          <div className="mx-auto flex max-w-7xl flex-col items-start gap-6 px-5 py-20 sm:px-8 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="max-w-2xl font-display text-4xl leading-tight text-fg sm:text-5xl">
              Connect a wallet. <em className="text-accent">That&apos;s the whole onboarding.</em>
            </h2>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/perps"
                className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-accent px-6 text-sm font-semibold text-accent-fg hover:brightness-110"
              >
                Launch app <IconArrowRight size={16} />
              </Link>
              <Link href="/how-it-works" className="inline-flex min-h-[48px] items-center rounded-full border border-border px-6 text-sm font-semibold text-fg hover:border-accent">
                How it works
              </Link>
            </div>
          </div>
        </section>
      </main>
      <MarketingFooter />
      <OrreryIntro />
    </MarketingFrame>
  );
}
