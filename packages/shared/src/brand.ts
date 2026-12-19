/** Single source of truth for every brand string. Re-exported by apps/web/src/config/brand.ts. */
export const BRAND = {
  name: "Orrery",
  ticker: "$ORRY",
  tokenSymbol: "ORRY",
  /** Canonical production host (apex orrery.fit redirects here). */
  domain: "www.orrery.fit",
  apexDomain: "orrery.fit",
  url: "https://www.orrery.fit",
  tagline: "Prime trading, stock-backed credit, and OTC blocks on Robinhood Chain.",
  description:
    "Open-access Hyperliquid perps terminal, Uniswap v4 swap router, stock & LP-backed USDG credit, vested OTC block desk, and permissionless buyback-and-burn on Robinhood Chain.",
  logoMarkPath: "/brand/orrery-mark.svg",
  socials: {
    x: "",
    discord: "",
    github: "https://github.com/carynyx80/Orrery",
    docs: "/docs/trust",
  },
  fonts: {
    display: "Instrument Serif",
    sans: "Plus Jakarta Sans",
    mono: "JetBrains Mono",
  },
} as const;
