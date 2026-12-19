import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { zAddress, zTokenParam } from "../src/lib/validation.js";
import { stubChain, testConfig } from "./helpers/stubs.js";

// Validation runs before handlers, so no database is needed for these cases.
const noDb = new Proxy({}, { get: () => { throw new Error("database must not be touched by invalid requests"); } }) as PrismaClient;

describe("Zod request validation", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp({ db: noDb, chain: stubChain(), pricer: { usdValueE6: async () => null }, config: testConfig, runtime: { indexer: null, jobs: null }, rateLimit: false, logger: false });
  });
  afterAll(async () => app.close());

  const get = async (url: string) => {
    const res = await app.inject({ method: "GET", url });
    return { status: res.statusCode, body: res.json() as { ok: boolean; error?: { code: string; message: string } } };
  };

  it("rejects malformed addresses with the error envelope", async () => {
    const r = await get("/v1/credit/positions/0x123");
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(r.body.error!.message).toMatch(/address/);
  });

  it("rejects hard-denied and unknown tokens in query params", async () => {
    for (const denied of ["0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101", "0xd3fcec4e6c6bf5d7369a912dd52ab810f9b266d1"]) {
      const r = await get(`/v1/otc/deals?token=${denied}`);
      expect(r.status).toBe(400);
      expect(r.body.error!.message).toMatch(/hard-deny/);
    }
    const unknown = await get("/v1/otc/deals?token=NOTATOKEN");
    expect(unknown.status).toBe(400);
    expect(unknown.body.error!.message).toMatch(/unknown token/);
  });

  it("rejects out-of-range pagination and enum values", async () => {
    expect((await get("/v1/otc/deals?limit=0")).status).toBe(400);
    expect((await get("/v1/otc/deals?limit=1000")).status).toBe(400);
    expect((await get("/v1/otc/deals?status=pending")).status).toBe(400);
    expect((await get("/v1/otc/deals?vestedOnly=maybe")).status).toBe(400);
    expect((await get("/v1/leaderboard?timeframe=1y")).status).toBe(400);
    expect((await get("/v1/leaderboard?sortBy=roi")).status).toBe(400);
    expect((await get("/v1/burns/ledger?limit=-5")).status).toBe(400);
    expect((await get("/v1/otc/deals/abc")).status).toBe(400);
  });

  it("rejects malformed referral bodies", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/referrals/create", payload: { address: "0xnope", code: "a!", nonce: "x", issuedAt: "now", message: "", signature: "zz" } });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { ok: boolean; error: { code: string; message: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message).toMatch(/body/);
  });

  it("returns enveloped 404s and serves the OpenAPI document", async () => {
    expect(await get("/v1/nope")).toMatchObject({ status: 404, body: { ok: false, error: { code: "NOT_FOUND" } } });
    const spec = await app.inject({ method: "GET", url: "/v1/openapi.json" });
    expect(spec.statusCode).toBe(200);
    const doc = spec.json() as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe("3.0.3");
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(["/v1/health", "/v1/otc/deals", "/v1/otc/deals/{dealId}", "/v1/referrals/bind", "/v1/leaderboard", "/v1/burns/ledger"]),
    );
  });

  it("locks CORS to the configured origins", async () => {
    const allowed = await app.inject({ method: "OPTIONS", url: "/v1/health", headers: { origin: "https://www.orrery.fit", "access-control-request-method": "GET" } });
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://www.orrery.fit");
    const denied = await app.inject({ method: "OPTIONS", url: "/v1/health", headers: { origin: "https://evil.example", "access-control-request-method": "GET" } });
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("shared Zod primitives", () => {
  it("lowercases addresses and resolves token symbols", () => {
    expect(zAddress.parse("0x54D6A3C2CED47946CD7659C9ADC28E6239370D16")).toBe("0x54d6a3c2ced47946cd7659c9adc28e6239370d16");
    expect(zTokenParam.parse("usdg")).toBe("0x5fc5360d0400a0fd4f2af552add042d716f1d168");
    expect(zTokenParam.safeParse("0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e").success).toBe(false);
  });
});
