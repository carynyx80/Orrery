/** 1-Click Spot Hedge mapping (§8.2): RBH spot holdings -> live Hyperliquid perp markets. Never invents tickers. */
import type { RbhToken } from "@orrery/shared";
import { effectiveWad, usdValueWad, WAD } from "@/lib/rbh/math";
import { fundingAprPct, type HlMarket } from "./info";
import { roundSz, toStr } from "./decimal";

export interface SpotHedgeCandidate {
  rbhTokenAddress: `0x${string}`;
  rbhSymbol: string;             // e.g. "cbBTC", "WETH", "TSLA", "NVDA"
  rawBalance: bigint;
  effectiveShares: bigint;       // incorporates ERC-8056 uiMultiplier() for stocks
  spotUsdValue: number;
  hlPerpCoin: string | null;     // e.g. "BTC", "ETH", or verified live HL equity perp (V7); null if unavailable
  hlFundingAprPct: number | null;
  recommendedShortSize: string | null;
}

const CRYPTO_MAP: Record<string, string> = { cbBTC: "BTC", WETH: "ETH" };

/** Finds the live market for a token: crypto via the fixed map on the default dex; stocks only if a live market's base ticker matches exactly. */
export function findHedgeMarket(token: RbhToken, markets: HlMarket[]): HlMarket | null {
  const mapped = CRYPTO_MAP[token.symbol];
  if (mapped) return markets.find((m) => m.dex === "" && m.coin === mapped) ?? null;
  if (!token.isStock) return null;
  const matches = markets.filter((m) => m.base.toUpperCase() === token.symbol.toUpperCase());
  if (matches.length === 0) return null;
  return matches.reduce((best, m) => (Number(m.ctx.dayNtlVlm) > Number(best.ctx.dayNtlVlm) ? m : best));
}

export function buildHedgeCandidates(
  holdings: Array<{ token: RbhToken; raw: bigint; multWad: bigint }>,
  pricesWad: Record<string, bigint>,
  markets: HlMarket[] | undefined,
  hedgeRatioPct: 25 | 50 | 100,
): SpotHedgeCandidate[] {
  return holdings
    .filter((h) => h.raw > 0n && (h.token.hedgeEligible || h.token.isStock || CRYPTO_MAP[h.token.symbol]))
    .map((h) => {
      const eff = effectiveWad(h.raw, h.token.decimals, h.token.isStock ? h.multWad : WAD);
      const price = pricesWad[h.token.symbol];
      const usdWad = price ? usdValueWad(h.raw, h.token.decimals, price, h.token.isStock ? h.multWad : WAD) : 0n;
      const market = markets ? findHedgeMarket(h.token, markets) : null;
      const target = (eff * BigInt(hedgeRatioPct)) / 100n;
      const rounded = market ? roundSz(target, market.szDecimals) : 0n;
      return {
        rbhTokenAddress: h.token.address,
        rbhSymbol: h.token.symbol,
        rawBalance: h.raw,
        effectiveShares: eff,
        spotUsdValue: Number(usdWad / 10n ** 14n) / 10_000,
        hlPerpCoin: market?.coin ?? null,
        hlFundingAprPct: market ? fundingAprPct(market.ctx.funding) : null,
        recommendedShortSize: market && rounded > 0n ? toStr(rounded, market.szDecimals) : null,
      };
    });
}
