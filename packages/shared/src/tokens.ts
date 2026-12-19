export type Address = `0x${string}`;

export interface RbhToken {
  symbol: string;
  name: string;
  address: Address;
  decimals: number;
  isStock: boolean;
  /** Enabled as OrreryCredit collateral by default. */
  creditCollateral: boolean;
  /** Low-liquidity tokens are OTC-only with an explicit badge. */
  lowLiquidity?: boolean;
  hedgeEligible?: boolean;
}

/** Verified live on chain 4663 at block 140,180,703 (2026-12-17). §2.2 */
export const TOKENS: readonly RbhToken[] = [
  { symbol: "USDG", name: "Global Dollar", address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", decimals: 6, isStock: false, creditCollateral: false },
  { symbol: "WETH", name: "WETH", address: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73", decimals: 18, isStock: false, creditCollateral: true, hedgeEligible: true },
  { symbol: "cbBTC", name: "Coinbase Wrapped BTC", address: "0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4", decimals: 8, isStock: false, creditCollateral: true, hedgeEligible: true },
  { symbol: "TSLA", name: "Tesla • Robinhood Token", address: "0x322F0929c4625eD5bAd873c95208D54E1c003b2d", decimals: 18, isStock: true, creditCollateral: true, hedgeEligible: true },
  { symbol: "NVDA", name: "NVIDIA • Robinhood Token", address: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", decimals: 18, isStock: true, creditCollateral: true, hedgeEligible: true },
  { symbol: "AAPL", name: "Apple • Robinhood Token", address: "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9", decimals: 18, isStock: true, creditCollateral: true, hedgeEligible: true },
  { symbol: "SPY", name: "SPDR S&P 500 ETF Trust • Robinhood Token", address: "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C", decimals: 18, isStock: true, creditCollateral: true },
  { symbol: "QQQ", name: "Invesco QQQ • Robinhood Token", address: "0xD5f3879160bc7c32ebb4dC785F8a4F505888de68", decimals: 18, isStock: true, creditCollateral: true },
  { symbol: "COIN", name: "Coinbase • Robinhood Token", address: "0x6330D8C3178a418788dF01a47479c0ce7CCF450b", decimals: 18, isStock: true, creditCollateral: true, hedgeEligible: true },
  { symbol: "MSTR", name: "Strategy Inc. • Robinhood Token", address: "0xec262a75e413fAfD0dF80480274532C79D42da09", decimals: 18, isStock: true, creditCollateral: true, hedgeEligible: true },
  { symbol: "SLV", name: "iShares Silver Trust • Robinhood Token", address: "0x411eFb0E7f985935DAec3D4C3ebaEa0d0AD7D89f", decimals: 18, isStock: true, creditCollateral: true },
  { symbol: "USO", name: "United States Oil Fund • Robinhood Token", address: "0xa30FA36Db767ad9eD3f7a60fC79526fB4d56D344", decimals: 18, isStock: true, creditCollateral: true },
  { symbol: "GLD", name: "SPDR Gold Trust • Robinhood Token", address: "0xC9a981FEE1F9DEc688bb123ccDeCc63D0deBFC4e", decimals: 18, isStock: true, creditCollateral: false },
  { symbol: "WBTC", name: "Wrapped BTC (canonical)", address: "0x6bac06600D220Ac5Ac281AD1f504D2Cf0F90F6e6", decimals: 8, isStock: false, creditCollateral: false, lowLiquidity: true },
  { symbol: "USDC", name: "USD Coin (gateway-bridged)", address: "0x80e0e24718dbFcad49ECAA6F1e6C89A190586cA8", decimals: 6, isStock: false, creditCollateral: false, lowLiquidity: true },
  { symbol: "USDT", name: "Tether USD (gateway-bridged)", address: "0xe246bc49b0598d7cd9f0ead48b885034f1254380", decimals: 6, isStock: false, creditCollateral: false, lowLiquidity: true },
] as const;

export const USDG = TOKENS[0]!;

export function tokenBySymbol(symbol: string): RbhToken | undefined {
  return TOKENS.find((t) => t.symbol.toLowerCase() === symbol.toLowerCase());
}

export function tokenByAddress(address: string): RbhToken | undefined {
  const a = address.toLowerCase();
  return TOKENS.find((t) => t.address.toLowerCase() === a);
}
