import { PARAMS } from "@orrery/shared";

const RAY = 10n ** 27n;
const WAD = 10n ** 18n;

/** Kinked borrow APR (RAY) at a given utilization (WAD), mirroring OrreryVault's rate model. */
export function borrowRateRay(utilWad: bigint): bigint {
  const { baseRateRay, kinkUtilizationWad, slope1Ray, slope2Ray } = PARAMS.vault;
  if (utilWad <= kinkUtilizationWad) return baseRateRay + (slope1Ray * utilWad) / kinkUtilizationWad;
  const excess = utilWad - kinkUtilizationWad;
  return baseRateRay + slope1Ray + (slope2Ray * excess) / (WAD - kinkUtilizationWad);
}

/** Supply APR (RAY) = borrow APR × utilization × (1 − reserve factor). */
export function supplyRateRay(utilWad: bigint): bigint {
  const keep = BigInt(10_000 - PARAMS.reserveFactorBps);
  return (borrowRateRay(utilWad) * utilWad * keep) / WAD / 10_000n;
}

/** Display-only conversion of a RAY rate to a percentage number. */
export function rayToPct(r: bigint): number {
  return Number((r * 1_000_000n) / RAY) / 10_000;
}

export function wadToPct(w: bigint): number {
  return Number((w * 1_000_000n) / WAD) / 10_000;
}

/** Basis points as a percentage: sub-1% values keep two decimals ("0.10%"), others are trimmed ("7.5%", "75%"). */
export function bpsPct(bps: number): string {
  const v = bps / 100;
  if (bps > 0 && bps < 100) return `${v.toFixed(2)}%`;
  return `${v.toFixed(2).replace(/\.?0+$/, "")}%`;
}
