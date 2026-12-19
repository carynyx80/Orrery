import { pathToFileURL } from "node:url";
import type { PrismaClient } from "@prisma/client";
import pino, { type Logger } from "pino";
import { BaseError, ContractFunctionRevertedError } from "viem";
import type { RuntimeState } from "./app.js";
import { loadConfig, type AppConfig } from "./config/env.js";
import { syncBuilderFees } from "./hyperliquid/builderFees.js";
import { HyperliquidInfoClient } from "./hyperliquid/client.js";
import { optedInTraders, syncLeaderboard } from "./hyperliquid/leaderboard.js";
import { Indexer } from "./indexer/poller.js";
import { ViemChainReader } from "./indexer/viemReader.js";
import { createDb } from "./lib/db.js";
import { newJobStatus, runPeriodic } from "./lib/jobStatus.js";
import { runPointsCycle } from "./points/engine.js";
import { gatherEpochActivity } from "./points/gather.js";
import { createServices, type Services } from "./runtime.js";
import { markExpiredDeals } from "./services/otc.js";

export const BUILDER_FEE_INTERVAL_MS = 60_000;
export const LEADERBOARD_INTERVAL_MS = 5 * 60_000;
export const POINTS_INTERVAL_MS = 15 * 60_000;
export const OTC_EXPIRY_INTERVAL_MS = 60_000;

export interface WorkerHandle {
  runtime: Required<{ [K in keyof RuntimeState]: NonNullable<RuntimeState[K]> }>;
  stop(): Promise<void>;
}

/** Starts the reorg-safe indexer and the Hyperliquid / points / OTC background jobs. */
export function startWorker(opts: { db: PrismaClient; config: AppConfig; services: Services; log: Logger }): WorkerHandle {
  const { db, config, services, log } = opts;
  const hl = new HyperliquidInfoClient();

  const indexer = new Indexer({
    db,
    chain: new ViemChainReader(services.client),
    pricer: services.pricer,
    // A valuation that reverts at the lock block (e.g. oracle stale then) is stored as unpriced;
    // transport errors are rethrown so the chunk is retried rather than silently unpriced.
    lpValueUsdWad: async (tokenId, blockNumber) => {
      try {
        return await services.chain.lpValueUsdWad(tokenId, blockNumber);
      } catch (e) {
        if (e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError)) return null;
        throw e;
      }
    },
    chainId: config.chainId,
    contracts: services.contracts,
    log: log.child({ component: "indexer" }),
  });
  indexer.start();

  const jobs = {
    builderFees: newJobStatus("hyperliquid-builder-fees", BUILDER_FEE_INTERVAL_MS),
    leaderboard: newJobStatus("hyperliquid-leaderboard", LEADERBOARD_INTERVAL_MS),
    points: newJobStatus("points-epochs", POINTS_INTERVAL_MS),
    otcExpiry: newJobStatus("otc-expiry", OTC_EXPIRY_INTERVAL_MS),
  };
  jobs.builderFees.detail = { builder: config.HL_BUILDER_ADDRESS };
  const jobLog = log.child({ component: "jobs" });

  const runners = [
    runPeriodic(jobs.builderFees, async () => ({ builder: config.HL_BUILDER_ADDRESS, ...(await syncBuilderFees(db, hl, config.HL_BUILDER_ADDRESS)) }), jobLog),
    runPeriodic(jobs.leaderboard, async () => ({ ...(await syncLeaderboard(db, hl)) }), jobLog),
    runPeriodic(
      jobs.points,
      async () => {
        const perpsTraders = await optedInTraders(db);
        const res = await runPointsCycle({
          db,
          gather: (start, end) => gatherEpochActivity({ db, contracts: services.contracts, hl, perpsTraders }, start, end),
          epochAllocation: () => services.chain.rewardsMaxEpochAllocation(),
          // A completed indexer pass that started after the epoch closed has indexed every event in it.
          indexedThrough: (epochEnd) =>
            !indexer.hasTargets ||
            (indexer.status.state === "running" && indexer.status.lastTickStartedAt !== null && new Date(indexer.status.lastTickStartedAt) > epochEnd),
        });
        return { ...res };
      },
      jobLog,
    ),
    runPeriodic(jobs.otcExpiry, async () => ({ expired: await markExpiredDeals(db) }), jobLog),
  ];

  return {
    runtime: { indexer: indexer.status, jobs },
    async stop() {
      await Promise.all([indexer.stop(), ...runners.map((r) => r.stop())]);
    },
  };
}

async function main() {
  const config = loadConfig();
  const log = pino({ level: config.LOG_LEVEL });
  const db = createDb();
  const worker = startWorker({ db, config, services: createServices(config), log });
  log.info({ chainId: config.chainId }, "Orrery worker started");
  const shutdown = async (signal: string) => {
    log.info({ signal }, "Shutting down worker");
    await worker.stop();
    await db.$disconnect();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
