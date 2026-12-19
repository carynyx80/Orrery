import { PARAMS } from "@orrery/shared";
import type { UserEpochPoints } from "@prisma/client";
import { z } from "zod";
import { ok } from "../lib/envelope.js";
import { zAddress } from "../lib/validation.js";
import { epochBounds, epochIdAt } from "../points/epoch.js";
import { rebateBpsForTier } from "../points/referralTiers.js";
import type { ZApp } from "./types.js";

const pts = (r: Pick<UserEpochPoints, "perpsPts" | "swapPts" | "creditPts" | "otcPts" | "referralPts" | "totalPts"> | null) => ({
  perps: r?.perpsPts.toFixed(6) ?? "0.000000",
  swap: r?.swapPts.toFixed(6) ?? "0.000000",
  credit: r?.creditPts.toFixed(6) ?? "0.000000",
  otc: r?.otcPts.toFixed(6) ?? "0.000000",
  referral: r?.referralPts.toFixed(6) ?? "0.000000",
  total: r?.totalPts.toFixed(6) ?? "0.000000",
});

export async function rewardsRoutes(app: ZApp): Promise<void> {
  app.get(
    "/rewards/user/:address",
    {
      schema: {
        tags: ["rewards"],
        summary: "Current-epoch points by category, referral code & tier, epoch history and claimable Merkle proofs",
        params: z.object({ address: zAddress }),
      },
    },
    async (req) => {
      const { db, chain, now } = app.ctx;
      const user = req.params.address;
      const currentId = epochIdAt(now());
      const bounds = epochBounds(currentId);

      const [current, currentEpoch, history, ownCode, binding] = await Promise.all([
        db.userEpochPoints.findUnique({ where: { epochId_userAddress: { epochId: currentId, userAddress: user } } }),
        db.pointsEpoch.findUnique({ where: { epochId: currentId } }),
        db.userEpochPoints.findMany({
          where: { userAddress: user, epoch: { publishedAt: { not: null } } },
          include: { epoch: true },
          orderBy: { epochId: "desc" },
          take: 52,
        }),
        db.referralCode.findUnique({ where: { ownerAddress: user }, include: { _count: { select: { bindings: true } } } }),
        db.referralBinding.findUnique({ where: { userAddress: user } }),
      ]);

      const distributor = chain.contracts.OrreryRewardsDistributor;
      const claimedEpochs = new Set<number>();
      if (distributor) {
        const claims = await db.protocolEvent.findMany({
          where: { contract: distributor, eventName: "Claimed", payloadJson: { path: ["args", "account"], equals: user } },
          select: { payloadJson: true },
        });
        for (const c of claims) claimedEpochs.add(Number((c.payloadJson as { args: { epochId: string } }).args.epochId));
      }

      return ok({
        address: user,
        formula: PARAMS.points,
        currentEpoch: {
          epochId: currentId,
          startTime: bounds.start.toISOString(),
          endTime: bounds.end.toISOString(),
          provisional: true,
          /** False until the worker has computed live points for this epoch. */
          computed: currentEpoch !== null,
          points: pts(current),
        },
        referral: {
          code: ownCode?.code ?? null,
          tier: ownCode?.tier ?? null,
          rebateBps: ownCode ? rebateBpsForTier(ownCode.tier) : null,
          totalReferredVolUsdgRaw: ownCode?.totalReferredVolUsdg.toFixed(0) ?? "0",
          referees: ownCode?._count.bindings ?? 0,
          boundToCode: binding?.code ?? null,
        },
        history: history.map((h) => ({
          epochId: h.epochId,
          startTime: h.epoch.startTime.toISOString(),
          endTime: h.epoch.endTime.toISOString(),
          points: pts(h),
          orryRewardRaw: h.orryRewardRaw.toFixed(0),
          merkleRoot: h.epoch.merkleRoot,
        })),
        claimable: history
          .filter((h) => h.merkleProofJson !== null && h.orryRewardRaw.gt(0) && h.epoch.merkleRoot !== null)
          .map((h) => {
            const proof = h.merkleProofJson as { amount: string; proof: string[]; leaf: string };
            return {
              epochId: h.epochId,
              amountRaw: proof.amount,
              proof: proof.proof,
              leaf: proof.leaf,
              merkleRoot: h.epoch.merkleRoot,
              claimed: claimedEpochs.has(h.epochId),
            };
          }),
        distributorDeployed: distributor !== undefined,
      });
    },
  );
}
