"use client";

import { COMPANY_WALLET } from "@orrery/shared";
import Link from "next/link";
import { Wordmark } from "@/components/brand/OrreryMark";
import { IconExternal, IconGitHub } from "@/components/icons";
import { replayIntro } from "@/components/intro/introState";
import { BRAND } from "@/config/brand";
import { activeChain, explorerAddress } from "@/config/chains";
import { shortAddress } from "@/lib/format/address";

const COLS: Array<{ title: string; links: Array<[string, string]> }> = [
  { title: "Trade", links: [["/perps", "Perps"], ["/swap", "Swap"], ["/credit", "Credit"], ["/earn", "Earn"], ["/otc", "OTC Desk"]] },
  { title: "Protocol", links: [["/burns", "Burns"], ["/markets", "Markets"], ["/rewards", "Rewards"], ["/leaderboard", "Leaderboard"], ["/portfolio", "Portfolio"]] },
  {
    title: "Learn",
    links: [["/how-it-works", "How it works"], ["/docs/trust", "Trust model"], ["/docs/scope", "Scope"], ["/docs/oracles", "Oracles"], ["/docs/fees-and-burns", "Fees & burns"], ["/docs/security", "Security"]],
  },
];

export function MarketingFooter() {
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 sm:px-8 lg:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="max-w-sm">
          <Wordmark />
          <p className="mt-4 text-sm leading-relaxed text-muted">{BRAND.tagline}</p>
          {BRAND.socials.github && (
            <a
              href={BRAND.socials.github}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-md border border-border px-3 text-sm text-fg transition hover:border-accent hover:text-accent"
            >
              <IconGitHub size={16} /> View source on GitHub <IconExternal size={14} />
            </a>
          )}
          <div className="mt-6 rounded-lg border border-border bg-bg p-4">
            <div className="eyebrow">Orrery treasury · multisig default</div>
            <a
              href={explorerAddress(COMPANY_WALLET)}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-2 inline-flex min-h-[32px] items-center gap-2 font-mono-num text-sm text-fg hover:text-accent"
              aria-label={`View the ${BRAND.name} treasury wallet ${COMPANY_WALLET} on Blockscout`}
            >
              {shortAddress(COMPANY_WALLET, 6)} <IconExternal size={14} />
            </a>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Default holder of the timelock proposer/executor, pause-guardian, team-vesting and builder-fee roles on {activeChain.name} until the Safe
              multisig is configured at deploy time.
            </p>
          </div>
        </div>
        {COLS.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <div className="eyebrow">{col.title}</div>
            <ul className="mt-4 space-y-1">
              {col.links.map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className="inline-flex min-h-[36px] items-center text-sm text-muted transition hover:text-fg">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-5 py-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span>
            © {new Date().getFullYear()} {BRAND.name} · {BRAND.domain} · Non-custodial software on {activeChain.name} ({activeChain.id})
          </span>
          <div className="flex items-center gap-4">
            {BRAND.socials.github && (
              <a href={BRAND.socials.github} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-[44px] items-center gap-1.5 hover:text-fg">
                <IconGitHub size={14} /> GitHub
              </a>
            )}
            <button type="button" onClick={replayIntro} className="min-h-[44px] self-start rounded px-1 text-left hover:text-fg sm:self-auto">
              Replay intro
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
