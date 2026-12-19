import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import type { PrismaClient } from "@prisma/client";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { NonceStore } from "./auth/siwe.js";
import type { ChainService } from "./chain/reads.js";
import type { UsdPricer } from "./chain/pricer.js";
import type { AppConfig } from "./config/env.js";
import type { IndexerStatus } from "./indexer/poller.js";
import { ApiError } from "./lib/errors.js";
import type { JobStatus } from "./lib/jobStatus.js";
import { burnsRoutes } from "./routes/burns.js";
import { creditRoutes } from "./routes/credit.js";
import { healthRoutes } from "./routes/health.js";
import { leaderboardRoutes } from "./routes/leaderboard.js";
import { marketsRoutes } from "./routes/markets.js";
import { otcRoutes } from "./routes/otc.js";
import { referralRoutes } from "./routes/referrals.js";
import { rewardsRoutes } from "./routes/rewards.js";

/** Live state of in-process background work (null when the worker runs in another process). */
export interface RuntimeState {
  indexer: IndexerStatus | null;
  jobs: { builderFees: JobStatus; leaderboard: JobStatus; points: JobStatus; otcExpiry: JobStatus } | null;
}

export interface AppDeps {
  db: PrismaClient;
  chain: ChainService;
  pricer: UsdPricer;
  config: Pick<AppConfig, "CORS_ORIGIN" | "LOG_LEVEL" | "chainId" | "HL_BUILDER_ADDRESS"> &
    Partial<Pick<AppConfig, "TRUST_PROXY_HOPS">>;
  runtime: RuntimeState;
  nonces?: NonceStore;
  now?: () => Date;
  /** Disable rate limiting (tests). */
  rateLimit?: boolean;
  logger?: boolean;
}

export interface AppContext {
  db: PrismaClient;
  chain: ChainService;
  pricer: UsdPricer;
  config: AppDeps["config"];
  runtime: RuntimeState;
  nonces: NonceStore;
  now: () => Date;
}

declare module "fastify" {
  interface FastifyInstance {
    ctx: AppContext;
  }
}


export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.logger === false ? false : { level: deps.config.LOG_LEVEL },
    // Trust exactly N proxy hops: req.ip is the address N hops from the right of X-Forwarded-For,
    // so a client-supplied X-Forwarded-For cannot change the rate-limit key.
    trustProxy: (_addr: string, hop: number) => hop < (deps.config.TRUST_PROXY_HOPS ?? 1),
    bodyLimit: 64 * 1024,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.decorate("ctx", {
    db: deps.db,
    chain: deps.chain,
    pricer: deps.pricer,
    config: deps.config,
    runtime: deps.runtime,
    nonces: deps.nonces ?? new NonceStore(),
    now: deps.now ?? (() => new Date()),
  });

  await app.register(cors, {
    origin: deps.config.CORS_ORIGIN,
    methods: ["GET", "POST", "OPTIONS"],
    maxAge: 600,
  });

  if (deps.rateLimit !== false) {
    await app.register(rateLimit, {
      max: 120,
      timeWindow: "1 minute",
      errorResponseBuilder: (_req, context) => ({
        statusCode: context.statusCode,
        ok: false,
        error: { code: "RATE_LIMITED", message: `Rate limit exceeded: ${context.max} requests per ${context.after}` },
      }),
    });
  }

  await app.register(swagger, {
    openapi: {
      openapi: "3.0.3",
      info: {
        title: "Orrery API",
        description:
          "Orrery off-chain backend for Robinhood Chain (4663). Every response uses the envelope { ok: true, data } | { ok: false, error: { code, message } }. Raw token quantities are base-10 strings.",
        version: "1.0.0",
      },
      tags: [
        { name: "system" },
        { name: "markets" },
        { name: "credit" },
        { name: "otc" },
        { name: "burns" },
        { name: "rewards" },
        { name: "referrals" },
        { name: "leaderboard" },
      ],
    },
    transform: jsonSchemaTransform,
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      const message = err.validation
        .map((v) => {
          const path = v.instancePath ? v.instancePath.replace(/^\//, "").replace(/\//g, ".") : "";
          return `${err.validationContext ?? "request"}${path ? `.${path}` : ""}: ${v.message}`;
        })
        .join("; ");
      return reply.status(400).send({ ok: false, error: { code: "VALIDATION_ERROR", message } });
    }
    if (err instanceof ApiError) {
      return reply.status(err.statusCode).send({ ok: false, error: { code: err.code, message: err.message } });
    }
    const status = err.statusCode ?? 500;
    if (status === 429) {
      return reply.status(429).send({ ok: false, error: { code: "RATE_LIMITED", message: err.message } });
    }
    if (status >= 400 && status < 500) {
      return reply.status(status).send({ ok: false, error: { code: err.code ?? "BAD_REQUEST", message: err.message } });
    }
    req.log.error({ err }, "Unhandled error");
    return reply.status(500).send({ ok: false, error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
  });

  app.setNotFoundHandler((req, reply) => {
    reply.status(404).send({ ok: false, error: { code: "NOT_FOUND", message: `Route ${req.method} ${req.url} not found` } });
  });

  await app.register(
    async (v1) => {
      const z = v1.withTypeProvider<ZodTypeProvider>();
      await healthRoutes(z);
      await marketsRoutes(z);
      await creditRoutes(z);
      await otcRoutes(z);
      await burnsRoutes(z);
      await rewardsRoutes(z);
      await referralRoutes(z);
      await leaderboardRoutes(z);
      v1.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());
    },
    { prefix: "/v1" },
  );

  return app;
}
