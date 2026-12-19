import { COLLATERAL_RISK, PARAMS } from "@orrery/shared";
import { formatUnitsFixed } from "@/lib/format/wad";
import { bpsPct, rayToPct, wadToPct } from "@/lib/rates";

const usdg = (raw: bigint) => `${formatUnitsFixed(raw, 6, 2)} USDG`;
const days = (s: number) => `${Math.round(s / 86_400)} days`;
const hours = (s: number) => (s % 3600 === 0 ? `${s / 3600} hour${s === 3600 ? "" : "s"}` : `${Math.round(s / 60)} minutes`);

const ltvs = COLLATERAL_RISK.map((c) => c.ltvBps);
const stockLtvs = COLLATERAL_RISK.filter((c) => c.symbol !== "WETH" && c.symbol !== "cbBTC").map((c) => c.ltvBps);

/** Every protocol number shown in marketing/docs copy, derived from @orrery/shared PARAMS (never duplicated). */
export const FACTS = {
  swapFee: bpsPct(PARAMS.swapFeeBps),
  swapFeeMax: bpsPct(PARAMS.swapFeeBpsMax),
  otcFee: bpsPct(PARAMS.otcFeeBps),
  otcFeeMax: bpsPct(PARAMS.otcFeeBpsMax),
  builderFee: PARAMS.hlBuilderFeeRate,
  reserveFactor: bpsPct(PARAMS.reserveFactorBps),
  reserveFactorMax: bpsPct(PARAMS.reserveFactorBpsMax),
  lenderShare: bpsPct(10_000 - PARAMS.reserveFactorBps),
  fixedCreditCut: bpsPct(PARAMS.fixedCreditProtocolCutBps),
  bounty: bpsPct(PARAMS.burn.callerBountyBps),
  bountyMax: bpsPct(PARAMS.burn.callerBountyBpsMax),
  burnThreshold: usdg(PARAMS.burn.minBurnThresholdUsdg),
  burnThresholdRange: `${usdg(PARAMS.burn.minBurnThresholdMin)} – ${usdg(PARAMS.burn.minBurnThresholdMax)}`,
  burnCooldown: hours(PARAMS.burn.minBurnCooldown),
  burnCooldownRange: `${hours(PARAMS.burn.minBurnCooldownMin)} – ${hours(PARAMS.burn.minBurnCooldownMax)}`,
  maxBurnPerCall: usdg(PARAMS.burn.maxBurnPerCallUsdg),
  burnSlippage: bpsPct(PARAMS.burn.maxBurnSlippageBps),
  timelock: hours(PARAMS.timelockDelaySeconds),
  /** Adjectival form, e.g. "24-hour". */
  timelockAdj: hours(PARAMS.timelockDelaySeconds).replace(/ (\w+?)s?$/, "-$1"),
  ltvMin: bpsPct(Math.min(...ltvs)),
  ltvMax: bpsPct(Math.max(...ltvs)),
  stockLtvMin: bpsPct(Math.min(...stockLtvs)),
  stockLtvMax: bpsPct(Math.max(...stockLtvs)),
  lpLtv: bpsPct(PARAMS.lpCredit.ltvBps),
  lpLiqThreshold: bpsPct(PARAMS.lpCredit.liqThresholdBps),
  lpLiqBonus: bpsPct(PARAMS.lpCredit.liqBonusBps),
  partialClose: bpsPct(PARAMS.liquidation.partialCloseBps),
  partialHfFloor: (Number(PARAMS.liquidation.partialHfFloorWad / 10n ** 16n) / 100).toFixed(2),
  dustDebt: usdg(PARAMS.liquidation.dustDebtUsdg),
  fixedAprRange: `${bpsPct(PARAMS.fixedCredit.aprBpsMin)} – ${bpsPct(PARAMS.fixedCredit.aprBpsMax)}`,
  fixedDurationRange: `${days(PARAMS.fixedCredit.durationMin)} – ${days(PARAMS.fixedCredit.durationMax)}`,
  fixedGrace: hours(PARAMS.fixedCredit.graceSeconds),
  baseRate: `${rayToPct(PARAMS.vault.baseRateRay)}%`,
  kink: `${wadToPct(PARAMS.vault.kinkUtilizationWad)}%`,
  rateAtKink: `${rayToPct(PARAMS.vault.baseRateRay + PARAMS.vault.slope1Ray)}%`,
  rateAtMax: `${rayToPct(PARAMS.vault.baseRateRay + PARAMS.vault.slope1Ray + PARAMS.vault.slope2Ray)}%`,
  totalSupply: formatUnitsFixed(PARAMS.token.totalSupply, 18, 0),
  lpPct: bpsPct(PARAMS.token.lpBps),
  rewardsPct: bpsPct(PARAMS.token.rewardsBps),
  teamPct: bpsPct(PARAMS.token.teamBps),
  teamCliff: days(PARAMS.token.teamCliffSeconds),
  teamVest: days(PARAMS.token.teamVestSeconds),
  lpLock: days(PARAMS.token.lpLockMinSeconds),
  tiers: PARAMS.referralTiers.map((t) => bpsPct(t.rebateBps)).join(" / "),
} as const;

export const tokenAllocation = (bps: number) => formatUnitsFixed((PARAMS.token.totalSupply * BigInt(bps)) / 10_000n, 18, 0);
