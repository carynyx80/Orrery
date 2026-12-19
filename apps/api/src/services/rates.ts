import { BPS } from "@orrery/shared";

const RAY = 10n ** 27n;
const WAD = 10n ** 18n;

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

/**
 * Rates from the deployed OrreryVault's own rate model: utilizationWad(), borrowRatePerYearRay()
 * and supplyRatePerYearRay() (per-year APRs, RAY), shown as per-second-compounded APYs.
 */
export function vaultRatesFromChain(v: { utilizationWad: bigint; borrowRatePerYearRay: bigint; supplyRatePerYearRay: bigint }): VaultRates {
  return {
    utilizationBps: Number((v.utilizationWad * BigInt(BPS)) / WAD),
    borrowApyBps: rayToBps(aprToApyRay(v.borrowRatePerYearRay)),
    supplyApyBps: rayToBps(aprToApyRay(v.supplyRatePerYearRay)),
  };
}
