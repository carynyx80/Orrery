import type { Address } from "./tokens.js";

export interface ChainlinkFeed {
  asset: string;
  description: string;
  proxy: Address;
  decimals: 8;
  /** Reference-only feeds (BTC, LINK) are secondary sanity sources, not collateral. */
  referenceOnly?: boolean;
}

/** Verified Chainlink proxies on chain 4663 (all 8 decimals). §2.4 */
export const FEEDS: readonly ChainlinkFeed[] = [
  { asset: "WETH", description: "ETH / USD", proxy: "0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9", decimals: 8 },
  { asset: "cbBTC", description: "CBBTC / USD", proxy: "0x0009cD492adf8167f9eEBf1293556A673530a21a", decimals: 8 },
  { asset: "BTC", description: "BTC / USD", proxy: "0xa2c5184bF03d373Dc9dE4876eb4Bce595B460251", decimals: 8, referenceOnly: true },
  { asset: "USDG", description: "USDG / USD", proxy: "0x61B7e5650328764B076A108EFF5fa7282a1B9aD2", decimals: 8 },
  { asset: "LINK", description: "LINK / USD", proxy: "0xe86e3422Aa9B5e8ee9f3E41a63975bC387A8bce9", decimals: 8, referenceOnly: true },
  { asset: "TSLA", description: "RHTSLA / USD", proxy: "0x4A1166a659A55625345e9515b32adECea5547C38", decimals: 8 },
  { asset: "NVDA", description: "RHNVDA / USD", proxy: "0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15", decimals: 8 },
  { asset: "AAPL", description: "Robinhood AAPL / USD", proxy: "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0", decimals: 8 },
  { asset: "SPY", description: "RHSPY / USD", proxy: "0x319724394D3A0e3669269846abE664Cd621f9f6A", decimals: 8 },
  { asset: "QQQ", description: "Robinhood QQQ / USD", proxy: "0x80901d846d5D7B030F26B480776EE3b29374C2ae", decimals: 8 },
  { asset: "COIN", description: "Robinhood COIN / USD", proxy: "0xA3a468A452940B7D6b69991207B508c609a98Ef2", decimals: 8 },
  { asset: "MSTR", description: "Robinhood MSTR / USD", proxy: "0x396118bdFB181e6240E74D243F266B061c0edc3D", decimals: 8 },
  { asset: "SLV", description: "Robinhood SLV / USD", proxy: "0x209b73908e92Ae021826eD79609845451Ecba2ce", decimals: 8 },
  { asset: "USO", description: "RHUSO / USD", proxy: "0x75a9c76Ef439e2C7c2E5a34Ab105EcFe3766431c", decimals: 8 },
] as const;

export function feedForAsset(asset: string): ChainlinkFeed | undefined {
  return FEEDS.find((f) => f.asset.toLowerCase() === asset.toLowerCase());
}
