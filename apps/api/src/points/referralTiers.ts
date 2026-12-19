import { PARAMS } from "@orrery/shared";

export interface ReferralTier {
  tier: number;
  minVolumeUsd: number;
  rebateBps: number;
}

export const REFERRAL_TIERS: readonly ReferralTier[] = [...PARAMS.referralTiers].sort((a, b) => a.minVolumeUsd - b.minVolumeUsd);

/** Tier for a cumulative referred volume expressed in 6-decimal USD (USDG raw units). */
export function tierForVolumeE6(volumeE6: bigint): ReferralTier {
  let best = REFERRAL_TIERS[0]!;
  for (const t of REFERRAL_TIERS) {
    if (volumeE6 >= BigInt(t.minVolumeUsd) * 1_000_000n) best = t;
  }
  return best;
}

export function rebateBpsForTier(tier: number): number {
  return (REFERRAL_TIERS.find((t) => t.tier === tier) ?? REFERRAL_TIERS[0]!).rebateBps;
}
