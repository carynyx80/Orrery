import { HL_BUILDER_SNAPSHOT_PREFIX } from "../hyperliquid/builderFees.js";
import { INDEXED_CONTRACT_NAMES } from "../indexer/abis.js";
import { ageSeconds, serializeJob } from "../lib/jobStatus.js";
import { ok } from "../lib/envelope.js";
import type { ZApp } from "./types.js";

export async function healthRoutes(app: ZApp): Promise<void> {
  app.get(
    "/health",
    {
      schema: {
        tags: ["system"],
        summary: "Service, database, chain head, indexer and Hyperliquid sync health",
      },
      config: { rateLimit: false },
    },
    async () => {
      const { db, chain, runtime, now } = app.ctx;
      const at = now();

      let dbOk = false;
      try {
        await db.$queryRaw`SELECT 1`;
        dbOk = true;
      } catch {
        dbOk = false;
      }

      let rbhHeadBlock: string | null = null;
      let rpcError: string | null = null;
      try {
        rbhHeadBlock = (await chain.headBlock()).toString();
      } catch (e) {
        rpcError = e instanceof Error ? e.message.split("\n")[0]! : String(e);
      }

      const indexedContracts = INDEXED_CONTRACT_NAMES.filter((n) => chain.contracts[n]);
      const deployed = indexedContracts.length > 0;

      let indexedBlock: string | null = runtime.indexer?.indexedBlock ?? null;
      if (indexedBlock === null && dbOk && deployed) {
        const cursors = await db.indexerCursor.findMany({
          where: { contractAddress: { in: indexedContracts.map((n) => chain.contracts[n]!) } },
        });
        if (cursors.length === indexedContracts.length) {
          indexedBlock = cursors.reduce((m, c) => (c.lastBlock < m ? c.lastBlock : m), cursors[0]!.lastBlock).toString();
        }
      }
      const indexerLagBlocks =
        indexedBlock !== null && rbhHeadBlock !== null ? Math.max(0, Number(BigInt(rbhHeadBlock) - BigInt(indexedBlock))) : null;

      let hlSyncAgeSec: number | null = null;
      if (runtime.jobs) {
        hlSyncAgeSec = ageSeconds(runtime.jobs.builderFees.lastSuccessAt, at);
      } else if (dbOk) {
        const last = await db.revenueEvent.findFirst({
          where: { txHash: { startsWith: HL_BUILDER_SNAPSHOT_PREFIX } },
          orderBy: { blockTime: "desc" },
          select: { blockTime: true },
        });
        hlSyncAgeSec = ageSeconds(last?.blockTime ?? null, at);
      }

      const indexerState = runtime.indexer?.state ?? (deployed ? "external" : "idle_no_contracts");
      const hlStale = runtime.jobs ? hlSyncAgeSec === null || hlSyncAgeSec > 300 : false;
      const status = !dbOk ? "down" : rbhHeadBlock === null || indexerState === "error" || hlStale ? "degraded" : "ok";

      return ok({
        status,
        dbOk,
        rbhHeadBlock,
        indexedBlock,
        indexerLagBlocks,
        hlSyncAgeSec,
        deployed,
        rpcError,
        indexer: runtime.indexer
          ? {
              state: runtime.indexer.state,
              contracts: runtime.indexer.contracts,
              lastTickAt: runtime.indexer.lastTickAt,
              lastError: runtime.indexer.lastError,
              reorgsHandled: runtime.indexer.reorgsHandled,
            }
          : { state: indexerState, contracts: indexedContracts.map((name) => ({ name, address: chain.contracts[name]! })) },
        jobs: runtime.jobs
          ? {
              builderFees: serializeJob(runtime.jobs.builderFees, at),
              leaderboard: serializeJob(runtime.jobs.leaderboard, at),
              points: serializeJob(runtime.jobs.points, at),
              otcExpiry: serializeJob(runtime.jobs.otcExpiry, at),
            }
          : null,
      });
    },
  );
}
