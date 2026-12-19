import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { HL_BUILDER_SNAPSHOT_PREFIX, HL_USDC_TOKEN, syncBuilderFees } from "../src/hyperliquid/builderFees.js";
import { HyperliquidError, HyperliquidInfoClient, parseUsdE6, type FetchLike } from "../src/hyperliquid/client.js";
import { PORTFOLIO_PERIOD, periodStats, syncLeaderboard } from "../src/hyperliquid/leaderboard.js";
import { newJobStatus, runPeriodic } from "../src/lib/jobStatus.js";
import { HAS_DB, resetDb, testDb } from "./helpers/db.js";

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

/** Fake fetch that answers by Info request type and records requests. */
function fakeFetch(handlers: Record<string, (body: Record<string, unknown>) => unknown>, calls: Array<Record<string, unknown>> = []): FetchLike {
  return async (_url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push(body);
    const h = handlers[String(body.type)];
    if (!h) return { ok: false, status: 422, json: async () => ({ error: "unknown type" }) };
    const out = h(body);
    if (out instanceof Error) throw out;
    return { ok: true, status: 200, json: async () => out };
  };
}

describe("Hyperliquid Info client", () => {
  it("POSTs typed requests and validates the referral shape", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const hl = new HyperliquidInfoClient(fakeFetch({ referral: () => fixture("hl-referral.json") }, calls));
    const res = await hl.referral("0xabc");
    expect(res.builderRewards).toBe("12.3456789");
    expect(calls[0]).toEqual({ type: "referral", user: "0xabc" });
  });

  it("surfaces network errors, HTTP errors and malformed payloads as HyperliquidError", async () => {
    await expect(new HyperliquidInfoClient(fakeFetch({ referral: () => new Error("ENOTFOUND api.hyperliquid.xyz") })).referral("0x1")).rejects.toBeInstanceOf(
      HyperliquidError,
    );
    await expect(new HyperliquidInfoClient(fakeFetch({})).referral("0x1")).rejects.toThrow(/HTTP 422/);
    await expect(new HyperliquidInfoClient(fakeFetch({ referral: () => ({ builderRewards: 12 }) })).referral("0x1")).rejects.toThrow(/validation/);
  });

  it("parses USDC decimals into 6-decimal integers (truncating)", () => {
    expect(parseUsdE6("12.3456789")).toBe(12_345_678n);
    expect(parseUsdE6("0")).toBe(0n);
    expect(parseUsdE6("1.5")).toBe(1_500_000n);
    expect(() => parseUsdE6("-1")).toThrow();
  });

  it("derives windowed PnL, volume and ROI from portfolio history", () => {
    const hl = fixture("hl-portfolio.json") as Parameters<typeof periodStats>[0];
    const week = periodStats(hl, PORTFOLIO_PERIOD["7d"])!;
    expect(week.pnlUsd.toFixed(6)).toBe("100.000000");
    expect(week.volumeUsd.toFixed(6)).toBe("20000.123456");
    expect(week.roiPct.toFixed(6)).toBe("12.500000");
    const month = periodStats(hl, PORTFOLIO_PERIOD["30d"])!;
    expect(month.pnlUsd.toFixed(6)).toBe("-50.250000");
    const all = periodStats(hl, PORTFOLIO_PERIOD.all)!;
    expect(all.roiPct.toFixed(6)).toBe("0.000000"); // starting account value 0 => no ROI claimed
    expect(periodStats([], "perpWeek")).toBeNull();
  });

  it("records failures and age in job status without throwing", async () => {
    const status = newJobStatus("hl", 60_000);
    const runner = runPeriodic(status, async () => {
      throw new HyperliquidError("fetch failed");
    }, { error: () => undefined });
    await runner.stop();
    expect(status.lastError).toBe("fetch failed");
    expect(status.consecutiveFailures).toBe(1);
    expect(status.lastSuccessAt).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("Hyperliquid syncers (Postgres)", () => {
  const db = HAS_DB ? testDb() : (null as never);
  beforeEach(async () => resetDb(db));
  afterAll(async () => db?.$disconnect());

  it("writes PERPS_BUILDER snapshots for increases only and re-baselines after claims", async () => {
    let rewards = "12.3456789";
    const hl = new HyperliquidInfoClient(fakeFetch({ referral: () => ({ builderRewards: rewards }) }));
    const builder = "0x54d6a3c2ced47946cd7659c9adc28e6239370d16";
    const t = (m: number) => new Date(Date.UTC(2026, 11, 19, 10, m));

    expect(await syncBuilderFees(db, hl, builder, t(0))).toMatchObject({ recordedDeltaE6: "12345678", snapshotWritten: true });
    expect(await syncBuilderFees(db, hl, builder, t(1))).toMatchObject({ snapshotWritten: false });
    rewards = "20";
    expect(await syncBuilderFees(db, hl, builder, t(2))).toMatchObject({ recordedDeltaE6: "7654322" });
    rewards = "1"; // claimed on Hyperliquid: counter dropped
    expect(await syncBuilderFees(db, hl, builder, t(3))).toMatchObject({ recordedDeltaE6: "0", snapshotWritten: true });
    rewards = "3.5";
    expect(await syncBuilderFees(db, hl, builder, t(4))).toMatchObject({ recordedDeltaE6: "2500000" });

    const rows = await db.revenueEvent.findMany({ where: { txHash: { startsWith: HL_BUILDER_SNAPSHOT_PREFIX } }, orderBy: { blockTime: "asc" } });
    expect(rows.map((r) => r.amountRaw.toFixed(0))).toEqual(["12345678", "7654322", "0", "2500000"]);
    expect(rows.every((r) => r.source === "PERPS_BUILDER" && r.token === HL_USDC_TOKEN)).toBe(true);
  });

  it("does not write anything when Hyperliquid is unreachable", async () => {
    const hl = new HyperliquidInfoClient(fakeFetch({ referral: () => new Error("fetch failed") }));
    await expect(syncBuilderFees(db, hl, "0x54d6a3c2ced47946cd7659c9adc28e6239370d16")).rejects.toBeInstanceOf(HyperliquidError);
    expect(await db.revenueEvent.count()).toBe(0);
  });

  it("populates 7d/30d/all leaderboard rows for opted-in traders only", async () => {
    await db.referralCode.create({ data: { code: "ALPHA", ownerAddress: "0x1111111111111111111111111111111111111111" } });
    await db.referralBinding.create({ data: { userAddress: "0x2222222222222222222222222222222222222222", code: "ALPHA", signature: "0x00" } });
    const asked: string[] = [];
    const hl = new HyperliquidInfoClient(
      fakeFetch({
        portfolio: (b) => {
          asked.push(String(b.user));
          return fixture("hl-portfolio.json");
        },
      }),
    );
    const res = await syncLeaderboard(db, hl, new Date("2026-12-19T10:00:00Z"));
    expect(res).toMatchObject({ traders: 2, updated: 2, failed: 0 });
    expect(asked.sort()).toEqual(["0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222"]);
    const rows = await db.leaderboardEntry.findMany({ where: { userAddress: "0x1111111111111111111111111111111111111111" } });
    expect(rows.map((r) => r.timeframe).sort()).toEqual(["30d", "7d", "all"]);
    expect(rows.find((r) => r.timeframe === "7d")!.realizedPnlUsd.toFixed(2)).toBe("100.00");
  });
});
