import { BRAND } from "@/config/brand";
import { FACTS } from "@/lib/facts";

/** §1.1 — the six concrete upgrades. */
export const UPGRADES = [
  {
    title: "Stock-backed cross-collateral",
    body: `Post Robinhood Chain tokenized equities and ETFs (TSLA, NVDA, AAPL, SPY, QQQ, COIN, MSTR, SLV, USO), cbBTC and WETH as one cross-collateral account and borrow USDG without selling, at ${FACTS.ltvMin}–${FACTS.ltvMax} max LTV. Guided Borrow-to-Perps and Borrow-to-Swap flows.`,
  },
  {
    title: "Uniswap v4 LP NFTs as collateral",
    body: `Lock an active Uniswap v4 position and borrow USDG against it (${FACTS.lpLtv} LTV) while still claiming its trading fees. Valuation uses oracle-anchored liquidity math, never the manipulable spot price.`,
  },
  {
    title: "Pro OTC block desk",
    body: "Partial fills with a minimum fill size, private counterparty links, and on-chain cliff + linear vesting, so locked blocks can change hands at a negotiated price without hitting the chart.",
  },
  {
    title: "Permissionless buyback-and-burn",
    body: `All four revenue streams route into FeeBurnRouter. Once ${FACTS.burnThreshold} accumulates, anyone can trigger the buyback and earn a ${FACTS.bounty} USDG bounty. Every burn is a public transaction on the live ledger.`,
  },
  {
    title: "No invite wall + 1-Click Spot Hedge",
    body: `Open access from day one. Referrals add ${FACTS.tiers} fee rebates and points boosts, never gating. The Spot Hedge panel reads your cbBTC, WETH and stock balances and pre-fills a delta-neutral Hyperliquid short.`,
  },
  {
    title: "Dual oracle + partial liquidations",
    body: `Chainlink primary feeds paired with TWAP or reference sanity checks, per-asset staleness bounds and issuer-pause awareness. ${FACTS.partialClose} close-factor liquidations preserve healthy equity, and a stalled secondary feed never blocks liquidations.`,
  },
] as const;

/** §1.4 — trust model. */
export const TRUST_MODEL = [
  {
    q: "Who holds my Perps margin?",
    a: `Your own Hyperliquid L1 account. ${BRAND.name} requests only a browser-local non-withdrawal trading agent key and a ${FACTS.builderFee} builder fee approval.`,
  },
  {
    q: "Who holds my Credit collateral & Earn deposits?",
    a: "Non-upgradeable OrreryCredit, OrreryLPCredit, OrreryFixedCredit and OrreryVault contracts on Robinhood Chain 4663.",
  },
  {
    q: "Who holds my OTC escrow & vested blocks?",
    a: "The non-upgradeable OrreryOTC contract. Makers may cancel unfilled remainders at any time; takers claim vested tokens linearly on-chain.",
  },
  {
    q: `What can ${BRAND.name} governance do?`,
    a: `Adjust bounded parameters (LTVs, caps, fees within hard ceilings) behind a ${FACTS.timelockAdj} OwnerTimelock controlled by a 3-of-5 Safe multisig. The Pause Guardian can only pause new borrows, deposits or OTC listings.`,
  },
  {
    q: `What can ${BRAND.name} governance never do?`,
    a: `Seize user collateral, block repayments or withdrawals, pause liquidations, allow-list hard-denied tokens, or mint additional ${BRAND.ticker}.`,
  },
  {
    q: "How are Hyperliquid builder fees burned?",
    a: "They accrue in USDC on Hyperliquid at the builder address, are swept and bridged to USDG on Robinhood Chain, and are deposited via FeeBurnRouter.depositExternalRevenue(amount, hlBatchRef). Every transaction hash is listed on /burns.",
  },
] as const;
