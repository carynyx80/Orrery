import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { testConfig } from "./helpers/stubs.js";

/** The rate limiter keys on req.ip; a client must not be able to choose it via X-Forwarded-For. */
describe("trust proxy hops", () => {
  const build = async (hops: number) => {
    const app = await buildApp({
      db: {} as never, chain: {} as never, pricer: { usdValueE6: async () => null },
      config: { ...testConfig, TRUST_PROXY_HOPS: hops }, runtime: { indexer: null, jobs: null },
      rateLimit: false, logger: false,
    });
    app.get("/__ip", async (req) => ({ ip: req.ip }));
    return app;
  };

  it("uses the address one hop from the right behind a single proxy", async () => {
    const app = await build(1);
    const res = await app.inject({
      method: "GET", url: "/__ip", remoteAddress: "10.0.0.1",
      headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.7" },
    });
    expect(res.json().ip).toBe("203.0.113.7");
    await app.close();
  });

  it("ignores X-Forwarded-For when not behind a proxy", async () => {
    const app = await build(0);
    const res = await app.inject({
      method: "GET", url: "/__ip", remoteAddress: "198.51.100.9", headers: { "x-forwarded-for": "6.6.6.6" },
    });
    expect(res.json().ip).toBe("198.51.100.9");
    await app.close();
  });
});
