import { COMPANY_WALLET, FEEDS, HARD_DENIED, PARAMS } from "@orrery/shared";
import Link from "next/link";
import type { ReactNode } from "react";
import { BRAND } from "@/config/brand";
import { activeChain, explorerAddress } from "@/config/chains";
import { TRUST_MODEL } from "@/lib/content";
import { FACTS } from "@/lib/facts";
import { shortAddress } from "@/lib/format/address";

export type DocPage = { slug: string; title: string; summary: string; sections: Array<{ heading: string; body: ReactNode }> };

const C = ({ children }: { children: ReactNode }) => <code className="font-mono-num rounded bg-surface-2 px-1.5 py-0.5 text-[0.85em] text-fg">{children}</code>;
const List = ({ items }: { items: ReactNode[] }) => (
  <ul className="list-disc space-y-2 pl-5 marker:text-accent">
    {items.map((it, i) => (
      <li key={i}>{it}</li>
    ))}
  </ul>
);

export const DOCS: DocPage[] = [
  {
    slug: "trust",
    title: "Trust model",
    summary: `Exactly who holds your assets when you use ${BRAND.name}, and what governance can and cannot do.`,
    sections: [
      {
        heading: "Questions and exact answers",
        body: (
          <dl className="divide-y divide-border rounded-xl border border-border">
            {TRUST_MODEL.map((t) => (
              <div key={t.q} className="grid gap-1 p-4 sm:grid-cols-[14rem_1fr] sm:gap-6">
                <dt className="font-semibold text-fg">{t.q}</dt>
                <dd>{t.a}</dd>
              </div>
            ))}
          </dl>
        ),
      },
      {
        heading: "Role holders",
        body: (
          <>
            <p>
              The OwnerTimelock proposer/executor, the pause guardian and the Hyperliquid builder address all default to the{" "}
              {BRAND.name} treasury wallet{" "}
              <a className="font-mono-num text-accent hover:underline" href={explorerAddress(COMPANY_WALLET)} target="_blank" rel="noreferrer noopener">
                {shortAddress(COMPANY_WALLET, 6)}
              </a>{" "}
              on {activeChain.name}. Each role can be reassigned at deploy time, and the governance roles are intended for a 3-of-5 Safe multisig.
            </p>
          </>
        ),
      },
      {
        heading: "Pause boundaries",
        body: (
          <List
            items={[
              <>The pause guardian may only call <C>pauseNewActivity()</C> on OrreryVault, OrreryCredit, OrreryLPCredit and OrreryOTC.</>,
              "Paused: new deposits, new borrows, new OTC listings.",
              "Never paused: repayments, withdrawals and redemptions, liquidations, OTC cancellations, vested token claims.",
              `Unpausing, or changing any risk or fee parameter, requires the ${FACTS.timelockAdj} OwnerTimelock.`,
            ]}
          />
        ),
      },
    ],
  },
  {
    slug: "scope",
    title: "Scope",
    summary: `What ${BRAND.name} ships, in which stage, and what it deliberately does not build.`,
    sections: [
      {
        heading: "Deliberately not built",
        body: (
          <List
            items={[
              <>
                <strong className="text-fg">No Hyperliquid precompile perp-collateral borrowing.</strong> {activeChain.name} is an Arbitrum Orbit L2 without Hyperliquid consensus precompiles, so{" "}
                {BRAND.name} never claims to borrow against open Hyperliquid perp positions. It borrows against tokenized stocks, cbBTC, WETH and Uniswap v4 LP NFTs instead.
              </>,
              <>
                <strong className="text-fg">No invite-code access gate.</strong> Every trading, credit and OTC screen is open on day one.
              </>,
              <>
                <strong className="text-fg">No custodial trading deposits.</strong> {BRAND.name} never holds user private keys or Hyperliquid withdrawal rights.
              </>,
              <>
                <strong className="text-fg">No upgradeable proxy backdoors.</strong> Core contracts cannot be silently upgraded by admins.
              </>,
            ]}
          />
        ),
      },
      {
        heading: "Rollout stages",
        body: (
          <ol className="space-y-4">
            <li>
              <strong className="text-fg">Stage 1 — Core prime hub.</strong> Perps terminal with the {FACTS.builderFee} builder fee and 1-Click Spot Hedge, Uniswap v4 swap router ({FACTS.swapFee}),
              orUSDG vault, stock and crypto cross-collateral credit, the OTC desk (partial fills, vesting, private links), the indexer and the transparency ledger.
            </li>
            <li>
              <strong className="text-fg">Stage 2 — LP credit, fixed P2P and growth.</strong> Uniswap v4 LP NFT collateral, fixed-rate P2P loans, open-access referrals ({FACTS.tiers}), weekly points
              epochs and the verifiable leaderboard.
            </li>
            <li>
              <strong className="text-fg">Stage 3 — {BRAND.ticker} and the burn engine.</strong> {BRAND.ticker} launches on {FACTS.launchpad}, the token launchpad on Robinhood Chain, as a
              fair launch: fixed {FACTS.totalSupply} supply, no team allocation minted by the protocol. Once {BRAND.ticker} graduates on {FACTS.launchpad}, the timelock binds the token and the
              buyback route to FeeBurnRouter and the permissionless buyback-and-burn activates with the {FACTS.bounty} caller bounty. Points keep accruing throughout; rewards distribution in{" "}
              {BRAND.ticker} will be announced after launch.
            </li>
          </ol>
        ),
      },
    ],
  },
  {
    slug: "oracles",
    title: "Oracles",
    summary: "How the hardened dual oracle prices collateral without letting a stalled feed brick liquidations.",
    sections: [
      {
        heading: "Interface",
        body: (
          <List
            items={[
              <><C>getBorrowPriceWad(token)</C> — strict mode for borrows and withdrawals.</>,
              <><C>getLiquidationPriceWad(token)</C> — non-bricking mode for liquidations.</>,
              <><C>getDisplayPriceWad(token)</C> — returns the price plus <C>isStale</C> and <C>isIssuerPaused</C> flags for the UI.</>,
            ]}
          />
        ),
      },
      {
        heading: "Primary read: Chainlink",
        body: (
          <p>
            Calls <C>latestRoundData()</C>, requires <C>answer &gt; 0</C>, <C>answeredInRound &gt;= roundId</C> and <C>block.timestamp - updatedAt &lt;= maxStaleSeconds</C>, then scales the
            8-decimal answer to 18 decimals. {FEEDS.length} verified feeds are live on {activeChain.name}; see <Link className="text-accent hover:underline" href="/markets">Markets</Link> for their current
            freshness.
          </p>
        ),
      },
      {
        heading: "Strict borrow mode",
        body: (
          <List
            items={[
              "Reverts if the primary Chainlink price is stale or invalid.",
              <>For tokenized stocks, reverts with <C>IssuerOraclePaused</C> when the issuer&apos;s <C>oraclePaused()</C> returns true.</>,
              <>If a fresh secondary source exists (a 30-minute Uniswap v4 TWAP or a reference feed such as BTC/USD for cbBTC), reverts when the deviation exceeds the asset&apos;s <C>maxDeviationBps</C>.</>,
              <>Applies the stock token&apos;s <C>uiMultiplier()</C> so corporate actions are reflected.</>,
            ]}
          />
        ),
      },
      {
        heading: "Non-bricking liquidation mode",
        body: (
          <List
            items={[
              "Primary and secondary both fresh: uses the lower of the two, conservative against overvalued collateral.",
              "Primary fresh, secondary stale or reverting: does not revert; uses the primary so liquidations continue.",
              <>Primary stale: falls back to a fresh secondary only where <C>fallbackAllowed[token]</C> is set; otherwise reverts with <C>AllOraclesStale</C>.</>,
            ]}
          />
        ),
      },
    ],
  },
  {
    slug: "fees-and-burns",
    title: "Fees & burns",
    summary: `Every fee ${BRAND.name} charges, where it goes, and how the permissionless buyback-and-burn executes.`,
    sections: [
      {
        heading: "Fee schedule",
        body: (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead className="bg-surface-2 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">Source</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Rate</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Hard ceiling</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[
                  ["Perps builder fee", FACTS.builderFee, "Approved per user"],
                  ["Swap", FACTS.swapFee, FACTS.swapFeeMax],
                  ["OTC deal", FACTS.otcFee, FACTS.otcFeeMax],
                  ["Vault interest (reserve factor)", FACTS.reserveFactor, FACTS.reserveFactorMax],
                  ["Fixed-rate P2P interest", FACTS.fixedCreditCut, "—"],
                ].map(([a, b, c]) => (
                  <tr key={a}>
                    <th scope="row" className="px-4 py-2.5 font-medium text-fg">{a}</th>
                    <td className="font-mono-num px-4 py-2.5 text-fg">{b}</td>
                    <td className="font-mono-num px-4 py-2.5">{c}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      },
      {
        heading: "Intake",
        body: (
          <List
            items={[
              <><C>notifyProtocolFee(token, amount, source)</C> accepts fees from the authorized swap router, vault, fixed-credit and OTC contracts and records them per source.</>,
              <><C>depositExternalRevenue(usdgAmount, hlBatchRef)</C> lets anyone deposit swept Hyperliquid builder fees with an auditable batch reference.</>,
              <><C>convertFeeTokenToUsdg(token, minUsdgOut, path)</C> permissionlessly converts non-USDG fee tokens via Uniswap v4 with a TWAP guard.</>,
            ]}
          />
        ),
      },
      {
        heading: "executeBuybackAndBurn(minOrryOut)",
        body: (
          <ol className="list-decimal space-y-2 pl-5 marker:text-accent">
            <li>
              Requires burns to be enabled: after {BRAND.ticker} launches on {FACTS.launchpad}, the timelock calls <C>setOrryToken</C> and then sets the buyback route (<C>setBuybackAdapter</C> for
              the graduated pool, or <C>enableBurn</C> for a {BRAND.ticker}/USDG Uniswap v4 pool).
            </li>
            <li>
              Requires pending USDG ≥ <C>{FACTS.burnThreshold}</C> (bounded {FACTS.burnThresholdRange}) and at least <C>{FACTS.burnCooldown}</C> since the last burn (bounded {FACTS.burnCooldownRange}).
            </li>
            <li>Processes at most <C>{FACTS.maxBurnPerCall}</C> per call.</li>
            <li>
              Pays the caller <C>{FACTS.bounty}</C> of the processed amount in USDG (hard cap {FACTS.bountyMax}).
            </li>
            <li>
              Buys {BRAND.ticker} with the rest, through the buyback adapter when one is set (the route to the graduated {FACTS.launchpad} pool), otherwise through the default {BRAND.ticker}/USDG
              Uniswap v4 pool. Output must be ≥ max(<C>minOrryOut</C>, reference price × (1 − {FACTS.burnSlippage})) when a time-weighted price reference is configured; without one, the caller
              must supply a non-zero <C>minOrryOut</C> and that is the floor.
            </li>
            <li>Burns the {BRAND.ticker}, reducing <C>totalSupply()</C>, and emits <C>BuybackAndBurnExecuted</C>.</li>
          </ol>
        ),
      },
    ],
  },
  {
    slug: "security",
    title: "Security",
    summary: "Attack surfaces considered in the threat model, and how each is mitigated.",
    sections: [
      {
        heading: "Threat model",
        body: (
          <ol className="space-y-4">
            {[
              ["Equity weekend and market-hours price gaps", `Conservative stock LTVs (${FACTS.stockLtvMin}–${FACTS.stockLtvMax}), weekend-calibrated staleness bounds, and a borrow freeze while an issuer's oraclePaused() is true.`],
              ["Uniswap v4 LP flash-loan valuation skew", "LP collateral is valued with a sqrtPriceX96 derived from the protocol oracle, never from the manipulable pool slot0."],
              ["MEV sandwiching of executeBuybackAndBurn()", `A caller-supplied minimum output, a time-weighted reference floor (${FACTS.burnSlippage} slippage) when one is configured, and ${FACTS.maxBurnPerCall} chunking.`],
              ["ERC-4626 first-depositor inflation", `Virtual shares with a decimals offset of ${PARAMS.vault.decimalsOffset}.`],
              ["Impostor and empty-bridge token confusion", `An immutable isHardDenied() list of ${HARD_DENIED.length} addresses enforced in contracts, the indexer and the frontend selectors.`],
              ["Browser agent-key XSS exposure", "Hyperliquid enforces that agent keys cannot withdraw; keys are encrypted in session storage; strict Content-Security-Policy headers."],
            ].map(([h, b], i) => (
              <li key={h} className="grid gap-1 rounded-xl border border-border p-4 sm:grid-cols-[2rem_1fr]">
                <span className="font-mono-num text-accent">{String(i + 1).padStart(2, "0")}</span>
                <div>
                  <div className="font-semibold text-fg">{h}</div>
                  <div className="mt-1">{b}</div>
                </div>
              </li>
            ))}
          </ol>
        ),
      },
      {
        heading: "Hard-denied addresses",
        body: (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {HARD_DENIED.map((d) => (
              <li key={d.address} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  <span className="text-fg">{d.identity}</span> — {d.reason}
                </span>
                <a href={explorerAddress(d.address)} target="_blank" rel="noreferrer noopener" className="font-mono-num text-xs text-accent hover:underline">
                  {shortAddress(d.address, 6)}
                </a>
              </li>
            ))}
          </ul>
        ),
      },
      {
        heading: "Invariants",
        body: (
          <List
            items={[
              "Vault: total assets always cover total borrows; reserve factor never exceeds its hard cap.",
              "Credit: no position with health factor ≥ 1.00 can be liquidated, and no borrow can leave a health factor below 1.00.",
              "OTC: remaining amount + instant fills + vesting totals always equals the deal size; claimed never exceeds vested.",
              `Token: ${BRAND.ticker} is a fixed ${FACTS.totalSupply} supply ${FACTS.launchpad} launch with no mint function; the protocol can only reduce supply, by burning.`,
            ]}
          />
        ),
      },
    ],
  },
];

export function getDoc(slug: string): DocPage | undefined {
  return DOCS.find((d) => d.slug === slug);
}
