import { COMPANY_WALLET, RBH_MAINNET } from "@orrery/shared";
import { getAddress, isAddress } from "viem";
import { z } from "zod";

/** Production web origins. The apex is accepted alongside the canonical www host. */
export const DEFAULT_CORS_ORIGINS = ["https://www.orrery.fit", "https://orrery.fit"] as const;

const boolish = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  RBH_MAINNET_RPC_URL: z.string().url().default(RBH_MAINNET.rpcUrl),
  RBH_MAINNET_RPC_FALLBACK_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined))
    .pipe(z.string().url().optional()),
  HL_BUILDER_ADDRESS: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : COMPANY_WALLET))
    .refine((v) => isAddress(v, { strict: false }), "HL_BUILDER_ADDRESS must be an EVM address")
    .transform((v) => v.toLowerCase() as `0x${string}`),
  CORS_ORIGIN: z
    .string()
    .optional()
    .transform((v) =>
      v && v.trim().length > 0
        ? v.split(",").map((o) => o.trim()).filter((o) => o.length > 0)
        : [...DEFAULT_CORS_ORIGINS],
    ),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  RUN_WORKER: boolish.default(true),
  /** Reverse-proxy hops in front of the API. The client IP (rate limiting) is taken this many hops from the right
   *  of X-Forwarded-For, so a client cannot spoof it. 0 = not behind a proxy. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
});

export type AppConfig = z.infer<typeof EnvSchema> & { chainId: 4663 };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  // Normalise checksum-insensitive builder address once.
  getAddress(parsed.data.HL_BUILDER_ADDRESS);
  return { ...parsed.data, chainId: RBH_MAINNET.id };
}
