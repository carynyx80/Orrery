import { BPS, PARAMS } from "@orrery/shared";
import { FeeSource } from "@prisma/client";
import { z } from "zod";
import { HL_BUILDER_SNAPSHOT_PREFIX } from "../hyperliquid/builderFees.js";
import { HL_SNAPSHOT_PREFIX } from "../indexer/handlers.js";
import { ok } from "../lib/envelope.js";
import { unavailable } from "../lib/errors.js";
import { zLimit } from "../lib/validation.js";
import type { ZApp } from "./types.js";

const dec = (v: { toFixed(dp: number): string } | null | undefined) => (v ? BigInt(v.toFixed(0)) : 0n);

/** Caller bounty paid by executeBuybackAndBurn: floor(min(pending, maxPerCall) * bountyBps / BPS). */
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
      const [router, totals, bySource, hlAccrued, burns] = await Promise.all([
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
      ]);

      const revenueBySource = Object.values(FeeSource).map((source) => {
        const row = bySource.find((r) => r.source === source);
        return { source, events: row?._count ?? 0, usdgEquivRaw: dec(row?._sum.usdgEquivRaw).toString() };
      });
      const sweptPerps = dec(bySource.find((r) => r.source === FeeSource.PERPS_BUILDER)?._sum.usdgEquivRaw);
      const hlAccruedE6 = dec(hlAccrued._sum.amountRaw);

      const threshold = router?.minBurnThresholdUsdg ?? PARAMS.burn.minBurnThresholdUsdg;
      const maxPerCall = router?.maxBurnPerCallUsdg ?? PARAMS.burn.maxBurnPerCallUsdg;
      const bountyBps = router?.callerBountyBps ?? BigInt(PARAMS.burn.callerBountyBps);
      const pending = router?.pendingUsdgForBurn ?? 0n;
      const cooldown = router?.minBurnCooldown ?? BigInt(PARAMS.burn.minBurnCooldown);
      const nextBurnAt = router && router.lastBurnTimestamp > 0n ? Number(router.lastBurnTimestamp + cooldown) : null;

      const page = burns.slice(0, limit);
      return ok({
        deployed: router !== null,
        burnEnabled: router?.burnEnabled ?? false,
        cumulative: {
          burnCount: totals._count,
          usdgSpentRaw: dec(totals._sum.usdgSpentRaw).toString(),
          orryBurnedRaw: (router?.cumulativeOrryBurned ?? dec(totals._sum.orryBurnedRaw)).toString(),
          bountiesPaidUsdgRaw: dec(totals._sum.bountyUsdgRaw).toString(),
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
          estimatedBountyUsdgRaw: estimateBounty(pending, maxPerCall, bountyBps).toString(),
          cooldownSeconds: Number(cooldown),
          nextBurnAvailableAt: nextBurnAt !== null ? new Date(nextBurnAt * 1000).toISOString() : null,
          paramsSource: router ? "on-chain" : "default-params",
        },
        burns: page.map((b) => ({
          id: b.id,
          txHash: b.txHash,
          blockTime: b.blockTime.toISOString(),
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
