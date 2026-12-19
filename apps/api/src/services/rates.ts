import { BPS, PARAMS } from "@orrery/shared";

const RAY = 10n ** 27n;
const WAD = 10n ** 18n;

/** §5.3 kinked borrow APR (RAY) for a utilization (WAD). */
export function borrowAprRay(utilizationWad: bigint): bigint {
  const { baseRateRay, kinkUtilizationWad, slope1Ray, slope2Ray } = PARAMS.vault;
  const u = utilizationWad > WAD ? WAD : utilizationWad;
  if (u <= kinkUtilizationWad) return baseRateRay + (slope1Ray * u) / kinkUtilizationWad;
  return baseRateRay + slope1Ray + (slope2Ray * (u - kinkUtilizationWad)) / (WAD - kinkUtilizationWad);
}

/** Per-second compounding APY = e^apr - 1 (series to 6 terms, exact integer RAY math). */
export function aprToApyRay(aprRay: bigint): bigint {
  let term = aprRay;
  let sum = aprRay;
  for (let n = 2n; n <= 6n; n++) {
    term = (term * aprRay) / RAY / n;
    sum += term;
  }
  return sum;
}

export const rayToBps = (r: bigint) => Number((r * BigInt(BPS)) / RAY);

export interface VaultRates {
  utilizationBps: number;
  borrowApyBps: number;
  supplyApyBps: number;
}

/** Supply APY = borrow APY x utilization x (1 - reserveFactor). */
export function vaultRates(totalAssets: bigint, totalBorrows: bigint, reserveFactorBps: number): VaultRates {
  if (totalAssets === 0n) return { utilizationBps: 0, borrowApyBps: rayToBps(aprToApyRay(borrowAprRay(0n))), supplyApyBps: 0 };
  const utilWad = (totalBorrows * WAD) / totalAssets;
  const borrowApy = aprToApyRay(borrowAprRay(utilWad));
  const supplyApy = (((borrowApy * utilWad) / WAD) * BigInt(BPS - reserveFactorBps)) / BigInt(BPS);
  return { utilizationBps: Number((utilWad * BigInt(BPS)) / WAD), borrowApyBps: rayToBps(borrowApy), supplyApyBps: rayToBps(supplyApy) };
}
