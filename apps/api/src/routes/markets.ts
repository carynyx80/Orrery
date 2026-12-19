import { ok } from "../lib/envelope.js";
import { unavailable } from "../lib/errors.js";
import { formatScaled } from "../lib/serialize.js";
import { vaultRates } from "../services/rates.js";
import { perpsVolumeFromBuilderFeesE6, sumEventUsdE6 } from "../services/volume.js";
import type { ZApp } from "./types.js";

export async function marketsRoutes(app: ZApp): Promise<void> {
  app.get(
    "/markets/overview",
    { schema: { tags: ["markets"], summary: "Protocol-wide TVL, borrows, vault APYs, 24h volume and burn totals" } },
    async () => {
      const { db, chain, now } = app.ctx;
      const since = new Date(now().getTime() - 86_400_000);

      const [vault, router, lastBurn, swapUsd, otcUsd, perpsUsd] = await Promise.all([
        chain.vaultState().catch((e: unknown) => {
          throw unavailable("CHAIN_READ_FAILED", `OrreryVault read failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
        }),
        chain.burnRouterState().catch((e: unknown) => {
          throw unavailable("CHAIN_READ_FAILED", `FeeBurnRouter read failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
        }),
        db.burnExecution.findFirst({ orderBy: [{ blockTime: "desc" }, { id: "desc" }], select: { totalOrryBurnedRaw: true } }),
        sumEventUsdE6(db, chain.contracts.OrrerySwapRouter, "OrrerySwap", since),
        sumEventUsdE6(db, chain.contracts.OrreryOTC, "OtcDealFilled", since),
        perpsVolumeFromBuilderFeesE6(db, since),
      ]);
      const rates = vault ? vaultRates(vault.totalAssets, vault.totalBorrows, vault.reserveFactorBps) : null;

      return ok({
        deployed: { vault: vault !== null, feeBurnRouter: router !== null },
        tvlUsdgRaw: (vault?.totalAssets ?? 0n).toString(),
        totalBorrowsUsdgRaw: (vault?.totalBorrows ?? 0n).toString(),
        vaultUtilizationBps: rates?.utilizationBps ?? 0,
        vaultSupplyApyBps: rates?.supplyApyBps ?? 0,
        vaultBorrowApyBps: vault ? rates!.borrowApyBps : 0,
        volume24h: {
          perpsUsd: formatScaled(perpsUsd, 6),
          swapUsd: formatScaled(swapUsd, 6),
          otcUsd: formatScaled(otcUsd, 6),
        },
        cumulativeOrryBurnedRaw: (router?.cumulativeOrryBurned ?? (lastBurn ? BigInt(lastBurn.totalOrryBurnedRaw.toFixed(0)) : 0n)).toString(),
        pendingBurnUsdgRaw: (router?.pendingUsdgForBurn ?? 0n).toString(),
      });
    },
  );
}
