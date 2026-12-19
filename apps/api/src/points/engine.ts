import { Prisma, type PrismaClient } from "@prisma/client";
import { PTS_SCALE, allocateRewards, computeEpochPoints, volumeE6FromPoints, type ReferralLink, type UserActivity } from "./calculator.js";
import { epochBounds, epochIdAt } from "./epoch.js";
import { buildEpochTree } from "./merkle.js";
import { rebateBpsForTier, tierForVolumeE6 } from "./referralTiers.js";

const ptsDec = (micro: bigint) => new Prisma.Decimal(micro.toString()).div(PTS_SCALE.toString());
const decToMicro = (d: Prisma.Decimal) => BigInt(d.times(PTS_SCALE.toString()).toDecimalPlaces(0, Prisma.Decimal.ROUND_DOWN).toFixed(0));

/** referee -> referrer and referrer -> current tier rebate, from bound referral codes. */
export async function loadReferralLinks(db: PrismaClient): Promise<ReferralLink> {
  const bindings = await db.referralBinding.findMany({ include: { referralCode: true } });
  const referrerOf = new Map<string, string>();
  const rebateBpsOf = new Map<string, number>();
  for (const b of bindings) {
    referrerOf.set(b.userAddress, b.referralCode.ownerAddress);
    rebateBpsOf.set(b.referralCode.ownerAddress, rebateBpsForTier(b.referralCode.tier));
  }
  return { referrerOf, rebateBpsOf };
}

/**
 * Recomputes every code's cumulative referred volume (6-decimal USD) from referees' stored
 * epoch points for epochs ending after the binding, and upgrades tiers at $500k / $5M.
 * Fully idempotent: derived from UserEpochPoints, never incremented in place.
 */
export async function recomputeReferralTiers(db: PrismaClient): Promise<Array<{ code: string; tier: number; volumeE6: string }>> {
  const codes = await db.referralCode.findMany({ include: { bindings: true } });
  const results: Array<{ code: string; tier: number; volumeE6: string }> = [];
  for (const code of codes) {
    let volume = 0n;
    for (const b of code.bindings) {
      const rows = await db.userEpochPoints.findMany({
        where: { userAddress: b.userAddress, epoch: { endTime: { gt: b.boundAt } } },
        select: { perpsPts: true, swapPts: true, otcPts: true },
      });
      for (const r of rows) volume += volumeE6FromPoints(decToMicro(r.perpsPts), decToMicro(r.swapPts), decToMicro(r.otcPts));
    }
    const tier = tierForVolumeE6(volume).tier;
    if (tier !== code.tier || code.totalReferredVolUsdg.toFixed(0) !== volume.toString()) {
      await db.referralCode.update({
        where: { code: code.code },
        data: { tier, totalReferredVolUsdg: new Prisma.Decimal(volume.toString()) },
      });
    }
    results.push({ code: code.code, tier, volumeE6: volume.toString() });
  }
  return results;
}

export interface EpochRunDeps {
  db: PrismaClient;
  gather: (start: Date, end: Date) => Promise<Map<string, UserActivity>>;
  /** OrreryRewardsDistributor.maxEpochAllocation(); null when the distributor is not deployed. */
  epochAllocation: () => Promise<bigint | null>;
  /**
   * Whether every event up to `epochEnd` is indexed (e.g. an indexer pass completed after the
   * epoch closed). Finalization waits until this returns true. Defaults to true.
   */
  indexedThrough?: (epochEnd: Date) => boolean;
  finalizeGraceMs?: number;
  now?: () => Date;
}

/** Grace period after an epoch closes before it may be finalized (late blocks, indexer lag). */
export const FINALIZE_GRACE_MS = 60 * 60_000;

export interface EpochRunResult {
  epochId: number;
  finalized: boolean;
  users: number;
  merkleRoot: string | null;
  totalOrryAllocated: string;
  skipped?: "already_published" | "not_closed" | "awaiting_indexer";
}

/**
 * Computes (and stores) points for one epoch. Provisional runs refresh live points for the
 * open epoch; a finalizing run (epoch closed) allocates the distributor's per-epoch $ORRY
 * budget pro-rata and stores a StandardMerkleTree root plus each user's proof.
 */
export async function runEpoch(deps: EpochRunDeps, epochId: number, finalize: boolean): Promise<EpochRunResult> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const { start, end } = epochBounds(epochId);
  const existing = await db.pointsEpoch.findUnique({ where: { epochId } });
  if (existing?.publishedAt) {
    return { epochId, finalized: true, users: 0, merkleRoot: existing.merkleRoot, totalOrryAllocated: existing.totalOrryAllocated.toFixed(0), skipped: "already_published" };
  }
  if (finalize && end.getTime() + (deps.finalizeGraceMs ?? FINALIZE_GRACE_MS) > now.getTime()) {
    return { epochId, finalized: false, users: 0, merkleRoot: null, totalOrryAllocated: "0", skipped: "not_closed" };
  }
  if (finalize && deps.indexedThrough && !deps.indexedThrough(end)) {
    return { epochId, finalized: false, users: 0, merkleRoot: null, totalOrryAllocated: "0", skipped: "awaiting_indexer" };
  }

  const activity = await deps.gather(start, end < now ? end : now);
  const referrals = await loadReferralLinks(db);
  const points = computeEpochPoints(activity, referrals);

  let rewards = new Map<string, bigint>();
  let tree: ReturnType<typeof buildEpochTree> | null = null;
  if (finalize) {
    const allocation = (await deps.epochAllocation()) ?? 0n;
    rewards = allocateRewards(points, allocation);
    if (rewards.size > 0) {
      tree = buildEpochTree(
        epochId,
        [...rewards.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([account, amount]) => ({ account: account as `0x${string}`, amount })),
      );
    }
  }
  const totalAllocated = [...rewards.values()].reduce((s, v) => s + v, 0n);

  await db.$transaction(
    async (tx) => {
      const epochData = {
        startTime: start,
        endTime: end,
        merkleRoot: tree?.root ?? null,
        totalOrryAllocated: new Prisma.Decimal(totalAllocated.toString()),
        publishedAt: finalize ? now : null,
      };
      await tx.pointsEpoch.upsert({ where: { epochId }, create: { epochId, ...epochData }, update: epochData });
      await tx.userEpochPoints.deleteMany({ where: { epochId } });
      if (points.size > 0) {
        await tx.userEpochPoints.createMany({
          data: [...points.entries()].map(([user, p]) => ({
            epochId,
            userAddress: user,
            perpsPts: ptsDec(p.perps),
            swapPts: ptsDec(p.swap),
            creditPts: ptsDec(p.credit),
            otcPts: ptsDec(p.otc),
            referralPts: ptsDec(p.referral),
            totalPts: ptsDec(p.total),
            orryRewardRaw: new Prisma.Decimal((rewards.get(user) ?? 0n).toString()),
            merkleProofJson: tree?.proofs.get(user) ? (tree.proofs.get(user) as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
          })),
        });
      }
    },
    { timeout: 120_000 },
  );

  if (finalize) await recomputeReferralTiers(db);
  return { epochId, finalized: finalize, users: points.size, merkleRoot: tree?.root ?? null, totalOrryAllocated: totalAllocated.toString() };
}

/** Worker step: finalize the previous epoch if needed, then refresh live points for the open one. */
export async function runPointsCycle(deps: EpochRunDeps): Promise<{ finalized: EpochRunResult; current: EpochRunResult }> {
  const now = deps.now?.() ?? new Date();
  const current = epochIdAt(now);
  // Finalize any closed epoch that is not yet published (the previous one, or two back during the grace window).
  let finalized = await runEpoch(deps, current - 1, true);
  if (finalized.skipped === "not_closed") finalized = await runEpoch(deps, current - 2, true);
  const live = await runEpoch(deps, current, false);
  return { finalized, current: live };
}
