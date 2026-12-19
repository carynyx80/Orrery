/** [DEFAULT] protocol parameters. Enforced on-chain within immutable min/max bounds. */
export const BPS = 10_000;

export const PARAMS = {
  swapFeeBps: 10, swapFeeBpsMax: 30,
  otcFeeBps: 25, otcFeeBpsMax: 50,
  hlBuilderFeeTenthsBps: 15, hlBuilderFeeRate: "0.015%",
  reserveFactorBps: 1000, reserveFactorBpsMax: 2000,
  fixedCreditProtocolCutBps: 1000,
  vault: {
    baseRateRay: 20_000_000_000_000_000_000_000_000n, // 2% APR
    kinkUtilizationWad: 800_000_000_000_000_000n, // 80%
    slope1Ray: 60_000_000_000_000_000_000_000_000n, // 6%
    slope2Ray: 450_000_000_000_000_000_000_000_000n, // 45%
    decimalsOffset: 6,
  },
  burn: {
    minBurnThresholdUsdg: 250_000_000n, minBurnThresholdMin: 50_000_000n, minBurnThresholdMax: 5_000_000_000n,
    minBurnCooldown: 3600, minBurnCooldownMin: 300, minBurnCooldownMax: 86_400,
    maxBurnPerCallUsdg: 25_000_000_000n,
    callerBountyBps: 50, callerBountyBpsMax: 100,
    maxBurnSlippageBps: 200,
  },
  lpCredit: { ltvBps: 6000, liqThresholdBps: 7200, liqBonusBps: 750 },
  fixedCredit: { aprBpsMin: 100, aprBpsMax: 5000, durationMin: 7 * 86_400, durationMax: 365 * 86_400, graceSeconds: 86_400 },
  liquidation: { partialCloseBps: 5000, partialHfFloorWad: 900_000_000_000_000_000n, dustDebtUsdg: 100_000_000n },
  timelockDelaySeconds: 86_400,
  /**
   * $ORRY is a Pons V2 fair launch on Robinhood Chain (factory 0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e):
   * fixed 1,000,000,000 supply, 18 decimals, public burn(uint256). The protocol mints no team allocation.
   */
  token: {
    totalSupply: 1_000_000_000n * 10n ** 18n,
    decimals: 18,
    launchpad: "Pons",
    ponsFactory: "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e",
  },
  referralTiers: [
    { tier: 1, minVolumeUsd: 0, rebateBps: 1000 },
    { tier: 2, minVolumeUsd: 500_000, rebateBps: 1500 },
    { tier: 3, minVolumeUsd: 5_000_000, rebateBps: 2500 },
  ],
  points: { perpsPerTen: 1.0, swapOtcPerTen: 1.5, creditEarnPerTenPerDay: 2.0, lpCreditPerTenPerDay: 3.0 },
} as const;

export interface CollateralRisk { symbol: string; ltvBps: number; liqThresholdBps: number; liqBonusBps: number; supplyCap: string }

/** [DEFAULT] §5.4 initial collateral risk table. */
export const COLLATERAL_RISK: readonly CollateralRisk[] = [
  { symbol: "WETH", ltvBps: 7500, liqThresholdBps: 8200, liqBonusBps: 500, supplyCap: "5000 WETH" },
  { symbol: "cbBTC", ltvBps: 7500, liqThresholdBps: 8200, liqBonusBps: 500, supplyCap: "25 cbBTC" },
  { symbol: "SPY", ltvBps: 7000, liqThresholdBps: 7800, liqBonusBps: 550, supplyCap: "$5,000,000" },
  { symbol: "QQQ", ltvBps: 7000, liqThresholdBps: 7800, liqBonusBps: 550, supplyCap: "$5,000,000" },
  { symbol: "AAPL", ltvBps: 6500, liqThresholdBps: 7500, liqBonusBps: 650, supplyCap: "$3,000,000" },
  { symbol: "NVDA", ltvBps: 6500, liqThresholdBps: 7500, liqBonusBps: 650, supplyCap: "$3,000,000" },
  { symbol: "SLV", ltvBps: 6500, liqThresholdBps: 7500, liqBonusBps: 650, supplyCap: "$3,000,000" },
  { symbol: "USO", ltvBps: 6500, liqThresholdBps: 7500, liqBonusBps: 650, supplyCap: "$3,000,000" },
  { symbol: "TSLA", ltvBps: 5500, liqThresholdBps: 6800, liqBonusBps: 750, supplyCap: "$2,000,000" },
  { symbol: "COIN", ltvBps: 5500, liqThresholdBps: 6800, liqBonusBps: 750, supplyCap: "$2,000,000" },
  { symbol: "MSTR", ltvBps: 5500, liqThresholdBps: 6800, liqBonusBps: 750, supplyCap: "$2,000,000" },
] as const;

export enum FeeSource { PERPS_BUILDER = 0, SWAP = 1, CREDIT = 2, FIXED_CREDIT = 3, OTC = 4 }
