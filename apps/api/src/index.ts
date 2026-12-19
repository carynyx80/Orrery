import { pathToFileURL } from "node:url";
import pino from "pino";
import { buildApp, type RuntimeState } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createDb } from "./lib/db.js";
import { createServices } from "./runtime.js";
import { startWorker, type WorkerHandle } from "./worker.js";

export { buildApp } from "./app.js";

/** API server; also runs the indexer + background jobs in-process when RUN_WORKER=true (default). */
async function main() {
  const config = loadConfig();
  const db = createDb();
  const services = createServices(config);
  const runtime: RuntimeState = { indexer: null, jobs: null };

  let worker: WorkerHandle | null = null;
  if (config.RUN_WORKER) {
    worker = startWorker({ db, config, services, log: pino({ level: config.LOG_LEVEL }).child({ component: "worker" }) });
    runtime.indexer = worker.runtime.indexer;
    runtime.jobs = worker.runtime.jobs;
  }

  const app = await buildApp({ db, chain: services.chain, pricer: services.pricer, config, runtime });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, "Graceful shutdown");
    const force = setTimeout(() => process.exit(1), 25_000);
    force.unref();
    try {
      await app.close();
      await worker?.stop();
      await db.$disconnect();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Shutdown error");
      process.exit(1);
    }
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ port: config.PORT, host: config.HOST });
  app.log.info({ chainId: config.chainId, worker: config.RUN_WORKER, contracts: Object.keys(services.contracts).length }, "Orrery API listening");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
