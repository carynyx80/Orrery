import { BPS, PARAMS, FeeSource as SharedFeeSource } from "@orrery/shared";
import { FeeSource, Prisma } from "@prisma/client";
import { z } from "zod";
import { HL_BUILDER_SNAPSHOT_PREFIX } from "../hyperliquid/builderFees.js";
import { HL_SNAPSHOT_PREFIX } from "../indexer/handlers.js";
import { ok } from "../lib/envelope.js";
import { unavailable } from "../lib/errors.js";
import { zLimit } from "../lib/validation.js";
import type { ZApp } from "./types.js";

const dec = (v: { toFixed(dp: number): string } | null | undefined) => (v ? BigInt(v.toFixed(0)) : 0n);

/**
 * Caller bounty paid by executeBuybackAndBurn: floor(min(pending, maxPerCall) * bountyBps / BPS).
 * Used only before FeeBurnRouter is deployed; afterwards the ledger reads previewBounty().
 */
export function estimateBounty(pending: bigint, maxPerCall: bigint, bountyBps: bigint): bigint {
  const toProcess = pending < maxPerCall ? pending : maxPerCall;
  return (toProcess * bountyBps) / BigInt(BPS);
}

export async function burnsRoutes(app: ZApp): Promise<void> {
  app.get(
    "/burns/ledger",
    {
      schema: {
        tags: ["burns"],
        summary: "Cumulative burn stats, revenue by FeeSource, pending USDG vs threshold, bounty estimate, burn history",
        querystring: z.object({ limit: zLimit(50, 200), cursor: z.string().min(1).max(64).optional() }),
      },
    },
    async (req) => {
      const { db, chain } = app.ctx;
      const { limit, cursor } = req.query;

      const routerRead = chain.burnRouterState().catch((e: unknown) => {
        throw unavailable("CHAIN_READ_FAILED", `FeeBurnRouter read failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      });
      const routerAddr = chain.contracts.FeeBurnRouter?.toLowerCase();
      const [router, totals, bySource, hlAccrued, burns, accrued] = await Promise.all([
        routerRead,
        db.burnExecution.aggregate({ _sum: { usdgSpentRaw: true, orryBurnedRaw: true, bountyUsdgRaw: true }, _count: true }),
        db.revenueEvent.groupBy({
          by: ["source"],
          where: { NOT: { txHash: { startsWith: HL_SNAPSHOT_PREFIX } } },
          _sum: { amountRaw: true, usdgEquivRaw: true },
          _count: true,
        }),
        db.revenueEvent.aggregate({ _sum: { amountRaw: true }, where: { txHash: { startsWith: HL_BUILDER_SNAPSHOT_PREFIX } } }),
        db.burnExecution.findMany({
          orderBy: [{ blockTime: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        }),
        routerAddr
          ? db.$queryRaw<Array<{ total: Prisma.Decimal | null; n: bigint }>>`
              SELECT COALESCE(SUM(("payloadJson"->'args'->>'orryBurned')::numeric), 0) AS total, COUNT(*) AS n
              FROM "ProtocolEvent"
              WHERE "contract" = ${routerAddr} AND "eventName" = 'AccruedOrryBurned'`
          : Promise.resolve([]),
      ]);
      const accruedOrryBurned = accrued[0]?.total ? BigInt(new Prisma.Decimal(accrued[0].total).toFixed(0)) : 0n;

      const revenueBySource = Object.values(FeeSource).map((source) => {
        const row = bySource.find((r) => r.source === source);
        const onChain = router?.revenueBySource[SharedFeeSource[source as keyof typeof SharedFeeSource]];
        return {
          source,
          events: row?._count ?? 0,
          usdgEquivRaw: dec(row?._sum.usdgEquivRaw).toString(),
          /** FeeBurnRouter.revenueBySource(source): USDG-denominated revenue recorded on-chain. */
          onChainUsdgRaw: onChain !== undefined ? onChain.toString() : null,
        };
      });
      const sweptPerps = dec(bySource.find((r) => r.source === FeeSource.PERPS_BUILDER)?._sum.usdgEquivRaw);
      const hlAccruedE6 = dec(hlAccrued._sum.amountRaw);

      const threshold = router?.minBurnThresholdUsdg ?? PARAMS.burn.minBurnThresholdUsdg;
      const maxPerCall = router?.maxBurnPerCallUsdg ?? PARAMS.burn.maxBurnPerCallUsdg;
      const bountyBps = router?.callerBountyBps ?? BigInt(PARAMS.burn.callerBountyBps);
      const pending = router?.pendingUsdgForBurn ?? 0n;
      const bounty = router ? router.nextBurnBountyUsdg : estimateBounty(pending, maxPerCall, bountyBps);
      const cooldown = router?.minBurnCooldown ?? BigInt(PARAMS.burn.minBurnCooldown);
      const nextBurnAt = router && router.lastBurnTimestamp > 0n ? Number(router.lastBurnTimestamp + cooldown) : null;

      const page = burns.slice(0, limit);
      return ok({
        deployed: router !== null,
        burnEnabled: router?.burnEnabled ?? false,
        cumulative: {
          burnCount: totals._count,
          /** USDG swapped into $ORRY (post-bounty), FeeBurnRouter.cumulativeUsdgBurned. */
          usdgSpentRaw: (router?.cumulativeUsdgBurned ?? dec(totals._sum.usdgSpentRaw)).toString(),
          orryBurnedRaw: (router?.cumulativeOrryBurned ?? dec(totals._sum.orryBurnedRaw) + accruedOrryBurned).toString(),
          bountiesPaidUsdgRaw: (router?.cumulativeBountiesPaidUsdg ?? dec(totals._sum.bountyUsdgRaw)).toString(),
          /** $ORRY received as protocol fees and burned directly via burnAccruedOrry(). */
          accruedOrryBurnedRaw: accruedOrryBurned.toString(),
          accruedOrryBurnCount: Number(accrued[0]?.n ?? 0n),
          externalRevenueUsdgRaw: router ? router.cumulativeExternalRevenueUsdg.toString() : null,
          source: router ? "on-chain" : "indexed",
        },
        revenueBySource,
        hyperliquidBuilderFees: {
          accruedUsdcRaw: hlAccruedE6.toString(),
          sweptToRouterUsdgRaw: sweptPerps.toString(),
          pendingSweepUsdcRaw: (hlAccruedE6 > sweptPerps ? hlAccruedE6 - sweptPerps : 0n).toString(),
        },
        pending: {
          pendingUsdgRaw: pending.toString(),
          minBurnThresholdUsdgRaw: threshold.toString(),
          thresholdMet: pending >= threshold,
          maxBurnPerCallUsdgRaw: maxPerCall.toString(),
          callerBountyBps: Number(bountyBps),
          nextBurnUsdgToProcessRaw: (router ? router.nextBurnUsdgToProcess : pending < maxPerCall ? pending : maxPerCall).toString(),
          estimatedBountyUsdgRaw: bounty.toString(),
          cooldownSeconds: Number(cooldown),
          nextBurnAvailableAt: nextBurnAt !== null ? new Date(nextBurnAt * 1000).toISOString() : null,
          paramsSource: router ? "on-chain" : "default-params",
        },
        burns: page.map((b) => ({
          id: b.id,
          txHash: b.txHash,
          blockTime: b.blockTime.toISOString(),
          timestamp: Math.floor(b.blockTime.getTime() / 1000),
          caller: b.caller,
          usdgSpentRaw: b.usdgSpentRaw.toFixed(0),
          orryBurnedRaw: b.orryBurnedRaw.toFixed(0),
          bountyUsdgRaw: b.bountyUsdgRaw.toFixed(0),
          totalOrryBurnedRaw: b.totalOrryBurnedRaw.toFixed(0),
        })),
        nextCursor: burns.length > limit ? page[page.length - 1]!.id : null,
      });
    },
  );
}
