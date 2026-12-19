import { FeeSource, Prisma, type PrismaClient } from "@prisma/client";
import { HL_SNAPSHOT_PREFIX } from "../indexer/handlers.js";
import { parseUsdE6, type HyperliquidInfoClient } from "./client.js";

/** RevenueEvent.token value for USDC builder fees still held on Hyperliquid L1 (not an RBH address). */
export const HL_USDC_TOKEN = "hyperliquid:usdc";
export const HL_BUILDER_SNAPSHOT_PREFIX = `${HL_SNAPSHOT_PREFIX}builder:`;

export interface BuilderFeeSyncResult {
  observedRewardsE6: string;
  recordedDeltaE6: string;
  snapshotWritten: boolean;
}

/** Snapshot tx key encodes the observed builder-rewards value: `hl:builder:<observedE6>:<unixMs>`. */
function parseObserved(txHash: string): bigint | null {
  const rest = txHash.slice(HL_BUILDER_SNAPSHOT_PREFIX.length);
  const observed = rest.split(":")[0];
  return observed && /^\d+$/.test(observed) ? BigInt(observed) : null;
}

/**
 * Polls Hyperliquid for builder rewards accrued to `builder` and writes an immutable
 * PERPS_BUILDER RevenueEvent snapshot for every increase. If the reported value drops
 * (rewards claimed on Hyperliquid), a zero-amount snapshot re-baselines the counter so
 * future accrual is still captured without double counting.
 */
export async function syncBuilderFees(
  db: PrismaClient,
  hl: HyperliquidInfoClient,
  builder: string,
  now: Date = new Date(),
): Promise<BuilderFeeSyncResult> {
  const res = await hl.referral(builder);
  const observed = parseUsdE6(res.builderRewards);

  const last = await db.revenueEvent.findFirst({
    where: { txHash: { startsWith: HL_BUILDER_SNAPSHOT_PREFIX } },
    orderBy: [{ blockTime: "desc" }, { id: "desc" }],
  });
  const lastObserved = last ? parseObserved(last.txHash) ?? 0n : 0n;
  if (last && observed === lastObserved) {
    return { observedRewardsE6: observed.toString(), recordedDeltaE6: "0", snapshotWritten: false };
  }
  const delta = observed > lastObserved ? observed - lastObserved : 0n;
  if (!last && observed === 0n) {
    return { observedRewardsE6: "0", recordedDeltaE6: "0", snapshotWritten: false };
  }
  await db.revenueEvent.create({
    data: {
      txHash: `${HL_BUILDER_SNAPSHOT_PREFIX}${observed.toString()}:${now.getTime()}`,
      logIndex: 0,
      blockTime: now,
      source: FeeSource.PERPS_BUILDER,
      token: HL_USDC_TOKEN,
      amountRaw: new Prisma.Decimal(delta.toString()),
      // USDC on Hyperliquid and USDG are both 6-decimal USD stablecoins: valued at par.
      usdgEquivRaw: new Prisma.Decimal(delta.toString()),
    },
  });
  return { observedRewardsE6: observed.toString(), recordedDeltaE6: delta.toString(), snapshotWritten: true };
}
