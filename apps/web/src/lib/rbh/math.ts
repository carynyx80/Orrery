/**
 * bigint-only valuation math mirroring §4 of the spec and OrreryCredit's on-chain formulas.
 * amountWad = raw * 10^(18-d); effectiveWad = floor(amountWad * mult / 1e18); usdWad = floor(effectiveWad * price / 1e18)
 */
import { BPS } from "@orrery/shared";

export const WAD = 10n ** 18n;
const BPS_N = BigInt(BPS);

export function rawToWad(raw: bigint, decimals: number): bigint {
  if (decimals === 18) return raw;
  if (decimals < 18) return raw * 10n ** BigInt(18 - decimals);
  return raw / 10n ** BigInt(decimals - 18);
}

export function wadToRaw(wad: bigint, decimals: number): bigint {
  if (decimals === 18) return wad;
  if (decimals < 18) return wad / 10n ** BigInt(18 - decimals);
  return wad * 10n ** BigInt(decimals - 18);
}

/** Effective shares (18-dec) after the ERC-8056 corporate-action multiplier. multWad = 1e18 for non-stock tokens. */
export function effectiveWad(raw: bigint, decimals: number, multWad: bigint = WAD): bigint {
  return (rawToWad(raw, decimals) * multWad) / WAD;
}

export function usdValueWad(raw: bigint, decimals: number, priceWad: bigint, multWad: bigint = WAD): bigint {
  return (effectiveWad(raw, decimals, multWad) * priceWad) / WAD;
}

/** Chainlink answers on chain 4663 are all 8 decimals. */
export function chainlinkToWad(answer: bigint, feedDecimals = 8): bigint {
  if (answer <= 0n) return 0n;
  return feedDecimals <= 18 ? answer * 10n ** BigInt(18 - feedDecimals) : answer / 10n ** BigInt(feedDecimals - 18);
}

export function mulBps(x: bigint, bps: number | bigint): bigint {
  return (x * BigInt(bps)) / BPS_N;
}

export interface SimPosition {
  symbol: string;
  decimals: number;
  raw: bigint;
  priceWad: bigint;
  multWad: bigint;
  ltvBps: number;
  liqThresholdBps: number;
}

export interface SimResult {
  collateralUsdWad: bigint;
  borrowPowerUsdWad: bigint;
  liqCapacityUsdWad: bigint;
  /** null when debt == 0 (infinite health factor). */
  healthFactorWad: bigint | null;
  /** Per-position price (WAD, per effective share) at which HF reaches 1.0 with all other prices held constant. */
  liquidationPriceWad: Record<string, bigint | null>;
}

export function simulateHealth(positions: SimPosition[], debtUsdWad: bigint): SimResult {
  let collateral = 0n;
  let power = 0n;
  let cap = 0n;
  const usd: bigint[] = [];
  for (const p of positions) {
    const v = usdValueWad(p.raw, p.decimals, p.priceWad, p.multWad);
    usd.push(v);
    collateral += v;
    power += mulBps(v, p.ltvBps);
    cap += mulBps(v, p.liqThresholdBps);
  }
  const liquidationPriceWad: Record<string, bigint | null> = {};
  positions.forEach((p, i) => {
    const eff = effectiveWad(p.raw, p.decimals, p.multWad);
    if (debtUsdWad === 0n || eff === 0n) {
      liquidationPriceWad[p.symbol] = null;
      return;
    }
    const others = cap - mulBps(usd[i] ?? 0n, p.liqThresholdBps);
    const needed = debtUsdWad - others;
    if (needed <= 0n) {
      liquidationPriceWad[p.symbol] = 0n;
      return;
    }
    // price * eff * lt / BPS / WAD = needed  =>  price = needed * BPS * WAD / (eff * lt)
    liquidationPriceWad[p.symbol] = (needed * BPS_N * WAD) / (eff * BigInt(p.liqThresholdBps));
  });
  return {
    collateralUsdWad: collateral,
    borrowPowerUsdWad: power,
    liqCapacityUsdWad: cap,
    healthFactorWad: debtUsdWad === 0n ? null : (cap * WAD) / debtUsdWad,
    liquidationPriceWad,
  };
}

/** ceil(principal * aprBps * duration / (BPS * 365d)) — OrreryFixedCredit interest. */
export function fixedInterest(principal: bigint, aprBps: number, durationSeconds: number): bigint {
  const num = principal * BigInt(aprBps) * BigInt(durationSeconds);
  const den = BPS_N * 365n * 86_400n;
  return (num + den - 1n) / den;
}

/** OTC vested amount at time t (seconds), matching OrreryOTC.claimVested. */
export function vestedAt(total: bigint, t: bigint, cliffEnd: bigint, endTime: bigint): bigint {
  if (t < cliffEnd) return 0n;
  if (t >= endTime || endTime === cliffEnd) return total;
  return (total * (t - cliffEnd)) / (endTime - cliffEnd);
}

export function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}
