import { BPS, PARAMS } from "@orrery/shared";

/** Points are tracked as integers with 6 decimals ("micro-points"), matching Decimal(36, 6) columns. */
export const PTS_SCALE = 1_000_000n;
const SECONDS_PER_DAY = 86_400n;

/** §9.3 weights expressed as points per $10, times 10 (1.0 -> 10, 1.5 -> 15 ...), as exact integers. */
function weightX10(w: number): bigint {
  const x = Math.round(w * 10);
  if (Math.abs(x - w * 10) > 1e-9) throw new Error(`Points weight ${w} must have at most one decimal place`);
  return BigInt(x);
}
export const WEIGHTS_X10 = {
  perps: weightX10(PARAMS.points.perpsPerTen),
  swapOtc: weightX10(PARAMS.points.swapOtcPerTen),
  creditEarn: weightX10(PARAMS.points.creditEarnPerTenPerDay),
  lpCredit: weightX10(PARAMS.points.lpCreditPerTenPerDay),
};

export interface UserActivity {
  /** Volumes in 6-decimal USD. */
  perpsVolE6: bigint;
  swapVolE6: bigint;
  otcVolE6: bigint;
  /** Time-weighted balances: sum(usdE6 * seconds) over the epoch. */
  creditEarnUsdSecondsE6: bigint;
  lpCreditUsdSecondsE6: bigint;
}

export const emptyActivity = (): UserActivity => ({
  perpsVolE6: 0n,
  swapVolE6: 0n,
  otcVolE6: 0n,
  creditEarnUsdSecondsE6: 0n,
  lpCreditUsdSecondsE6: 0n,
});

export interface UserPoints {
  perps: bigint;
  swap: bigint;
  credit: bigint;
  otc: bigint;
  referral: bigint;
  total: bigint;
}

/** usdE6 * weight/10 points per $10 => microPts = usdE6 * w10 / 100 (usdE6 is already 1e6-scaled). */
const volPts = (usdE6: bigint, w10: bigint) => (usdE6 * w10) / 100n;
const dailyPts = (usdSecE6: bigint, w10: bigint) => (usdSecE6 * w10) / (100n * SECONDS_PER_DAY);

export function basePoints(a: UserActivity): Omit<UserPoints, "referral" | "total"> {
  return {
    perps: volPts(a.perpsVolE6, WEIGHTS_X10.perps),
    swap: volPts(a.swapVolE6, WEIGHTS_X10.swapOtc),
    otc: volPts(a.otcVolE6, WEIGHTS_X10.swapOtc),
    credit: dailyPts(a.creditEarnUsdSecondsE6, WEIGHTS_X10.creditEarn) + dailyPts(a.lpCreditUsdSecondsE6, WEIGHTS_X10.lpCredit),
  };
}

export interface ReferralLink {
  /** referee -> referrer (code owner) */
  referrerOf: Map<string, string>;
  /** referrer -> tier rebate bps (10% / 15% / 25%) */
  rebateBpsOf: Map<string, number>;
}

/**
 * Computes epoch points. Referrers earn a points boost equal to their tier's rebate share
 * of each bound referee's base points (referral points do not cascade).
 */
export function computeEpochPoints(activity: Map<string, UserActivity>, referrals: ReferralLink): Map<string, UserPoints> {
  const out = new Map<string, UserPoints>();
  const get = (u: string) => {
    let p = out.get(u);
    if (!p) {
      p = { perps: 0n, swap: 0n, credit: 0n, otc: 0n, referral: 0n, total: 0n };
      out.set(u, p);
    }
    return p;
  };
  for (const [user, a] of activity) {
    const b = basePoints(a);
    const p = get(user);
    p.perps += b.perps;
    p.swap += b.swap;
    p.otc += b.otc;
    p.credit += b.credit;
  }
  for (const [user, a] of activity) {
    const referrer = referrals.referrerOf.get(user);
    if (!referrer || referrer === user) continue;
    const b = basePoints(a);
    const base = b.perps + b.swap + b.otc + b.credit;
    if (base === 0n) continue;
    const bps = BigInt(referrals.rebateBpsOf.get(referrer) ?? 0);
    get(referrer).referral += (base * bps) / BigInt(BPS);
  }
  for (const [user, p] of out) {
    p.total = p.perps + p.swap + p.credit + p.otc + p.referral;
    if (p.total === 0n) out.delete(user);
  }
  return out;
}

/** Pro-rata $ORRY allocation, rounded down so the sum never exceeds `allocation`. */
export function allocateRewards(points: Map<string, UserPoints>, allocation: bigint): Map<string, bigint> {
  const total = [...points.values()].reduce((s, p) => s + p.total, 0n);
  const out = new Map<string, bigint>();
  if (total === 0n || allocation === 0n) return out;
  for (const [user, p] of points) {
    const amt = (allocation * p.total) / total;
    if (amt > 0n) out.set(user, amt);
  }
  return out;
}

/** Inverse of the volume weights: recovers 6-decimal USD volume from stored micro-points. */
export function volumeE6FromPoints(perpsPts: bigint, swapPts: bigint, otcPts: bigint): bigint {
  return (perpsPts * 100n) / WEIGHTS_X10.perps + ((swapPts + otcPts) * 100n) / WEIGHTS_X10.swapOtc;
}
