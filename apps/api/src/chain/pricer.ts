import { feedForAsset, tokenByAddress } from "@orrery/shared";
import type { ChainService } from "./reads.js";

const WAD = 10n ** 18n;
/** USD-pegged settlement tokens valued at par (6-decimal USD == 6-decimal USDG raw). */
const PAR_SYMBOLS = new Set(["USDG", "USDC", "USDT"]);

/**
 * Values a raw token amount in USD with 6 decimals (the same scale as USDG raw units).
 * Returns null when the token has no verified price source — callers must surface that
 * as "unpriced" rather than inventing a value.
 */
export interface UsdPricer {
  usdValueE6(token: string, amountRaw: bigint, blockNumber?: bigint): Promise<bigint | null>;
}

/** §4 cross-decimal valuation: usd = floor(floor(amountWad * multWad / 1e18) * priceWad / 1e18). */
export function usdWadFromRaw(amountRaw: bigint, decimals: number, priceWad: bigint, multWad: bigint = WAD): bigint {
  const amountWad = decimals <= 18 ? amountRaw * 10n ** BigInt(18 - decimals) : amountRaw / 10n ** BigInt(decimals - 18);
  const effectiveWad = (amountWad * multWad) / WAD;
  return (effectiveWad * priceWad) / WAD;
}

export class ChainlinkUsdPricer implements UsdPricer {
  constructor(private readonly chain: ChainService) {}

  async usdValueE6(token: string, amountRaw: bigint, blockNumber?: bigint): Promise<bigint | null> {
    const t = tokenByAddress(token);
    if (!t) return null;
    if (PAR_SYMBOLS.has(t.symbol)) {
      return t.decimals <= 6 ? amountRaw * 10n ** BigInt(6 - t.decimals) : amountRaw / 10n ** BigInt(t.decimals - 6);
    }
    const feed = feedForAsset(t.symbol);
    if (!feed || feed.referenceOnly) return null;
    const price = await this.chain.chainlinkPrice(feed.proxy, blockNumber);
    const mult = t.isStock ? (await this.chain.stockState(t.address, blockNumber)).uiMultiplierWad : WAD;
    return usdWadFromRaw(amountRaw, t.decimals, price.priceWad, mult) / 10n ** 12n;
  }
}
