import { PARAMS } from "@orrery/shared";
import { Prisma, type PrismaClient } from "@prisma/client";
import { HL_BUILDER_SNAPSHOT_PREFIX } from "../hyperliquid/builderFees.js";

/** Sum of indexed USD valuations (6 decimals) for an event in [since, now). Unpriced events contribute 0. */
export async function sumEventUsdE6(db: PrismaClient, contract: string | undefined, eventName: string, since: Date): Promise<bigint> {
  if (!contract) return 0n;
  const rows = await db.$queryRaw<Array<{ total: Prisma.Decimal | null }>>`
    SELECT COALESCE(SUM(("payloadJson"->>'usdValueE6')::numeric), 0) AS total
    FROM "ProtocolEvent"
    WHERE "contract" = ${contract.toLowerCase()}
      AND "eventName" = ${eventName}
      AND "blockTime" >= ${since}
      AND "payloadJson"->>'usdValueE6' IS NOT NULL
      AND "payloadJson"->'hardDenied' IS NULL`;
  const total = rows[0]?.total;
  return total ? BigInt(new Prisma.Decimal(total).toFixed(0)) : 0n;
}

/**
 * Perps volume routed with the Orrery builder code, derived from builder fees accrued on
 * Hyperliquid in the window: volume = fee / 0.015% (hlBuilderFeeTenthsBps = 15 => 15 / 100_000).
 */
export async function perpsVolumeFromBuilderFeesE6(db: PrismaClient, since: Date): Promise<bigint> {
  const agg = await db.revenueEvent.aggregate({
    _sum: { amountRaw: true },
    where: { txHash: { startsWith: HL_BUILDER_SNAPSHOT_PREFIX }, blockTime: { gte: since } },
  });
  const fees = agg._sum.amountRaw ? BigInt(agg._sum.amountRaw.toFixed(0)) : 0n;
  return (fees * 100_000n) / BigInt(PARAMS.hlBuilderFeeTenthsBps);
}
