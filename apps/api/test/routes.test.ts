import { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { HAS_DB, resetDb, testDb } from "./helpers/db.js";
import { stubChain, testConfig } from "./helpers/stubs.js";

const NOW = new Date("2026-12-19T10:00:00.000Z");
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const MAKER = "0x1111111111111111111111111111111111111111";
const TAKER = "0x2222222222222222222222222222222222222222";

describe.skipIf(!HAS_DB)("read endpoints (Postgres)", () => {
  const db = HAS_DB ? testDb() : (null as never);
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp({ db, chain: stubChain(), pricer: { usdValueE6: async () => null }, config: testConfig, runtime: { indexer: null, jobs: null }, now: () => NOW, rateLimit: false, logger: false });
  });
  beforeEach(async () => resetDb(db));
  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });
  const get = async (url: string) => (await app.inject({ method: "GET", url })).json() as { ok: boolean; data: Record<string, any> };

  const deal = (dealId: number, extra: Partial<Prisma.OtcDealCreateInput> = {}) =>
    db.otcDeal.create({
      data: {
        dealId: new Prisma.Decimal(dealId),
        maker: MAKER,
        sellToken: WETH,
        buyToken: USDG,
        totalSellRaw: new Prisma.Decimal("10000000000000000000"),
        remainingSellRaw: new Prisma.Decimal("10000000000000000000"),
        minFillRaw: new Prisma.Decimal("1000000000000000000"),
        totalBuyRaw: new Prisma.Decimal("20000000000"),
        cliffSeconds: 0,
        vestingSeconds: 0,
        expiry: new Date(NOW.getTime() + 86_400_000),
        createdTxHash: `0x${dealId.toString(16).padStart(64, "0")}`,
        createdAt: NOW,
        ...extra,
      },
    });

  it("returns honest zero states when nothing is deployed", async () => {
    const health = await get("/v1/health");
    expect(health.data).toMatchObject({ status: "ok", dbOk: true, rbhHeadBlock: "1000", deployed: false, indexedBlock: null, indexer: { state: "idle_no_contracts" } });
    const overview = await get("/v1/markets/overview");
    expect(overview.data).toMatchObject({ deployed: { vault: false, feeBurnRouter: false }, tvlUsdgRaw: "0", pendingBurnUsdgRaw: "0", cumulativeOrryBurnedRaw: "0" });
    const burns = await get("/v1/burns/ledger");
    expect(burns.data).toMatchObject({ deployed: false, burns: [], pending: { paramsSource: "default-params", estimatedBountyUsdgRaw: "0" } });
    expect((await get(`/v1/credit/positions/${MAKER}`)).data).toMatchObject({ collateral: [], debtUsdgRaw: "0", healthFactorWad: null });
  });

  it("lists public OTC deals only, paginates by dealId and filters by status/token/vesting", async () => {
    await deal(1);
    await deal(2, { allowedTaker: TAKER });
    await deal(3, { cliffSeconds: 3600, vestingSeconds: 86_400 });
    await deal(4, { expiry: new Date(NOW.getTime() - 1) });
    await deal(5, { status: "FILLED", remainingSellRaw: new Prisma.Decimal(0) });

    const open = await get("/v1/otc/deals");
    expect(open.data.deals.map((d: { dealId: string }) => d.dealId)).toEqual(["3", "1"]);
    expect(open.data.deals[0]).toMatchObject({ totalSellRaw: "10000000000000000000", sellToken: { symbol: "WETH", decimals: 18 }, isVested: true });

    const page1 = await get("/v1/otc/deals?status=all&limit=2");
    expect(page1.data.deals.map((d: { dealId: string }) => d.dealId)).toEqual(["5", "4"]);
    const page2 = await get(`/v1/otc/deals?status=all&limit=2&cursor=${page1.data.nextCursor}`);
    expect(page2.data.deals.map((d: { dealId: string }) => d.dealId)).toEqual(["3", "1"]);

    expect((await get("/v1/otc/deals?status=expired")).data.deals.map((d: { dealId: string }) => d.dealId)).toEqual(["4"]);
    expect((await get("/v1/otc/deals?vestedOnly=true")).data.deals.map((d: { dealId: string }) => d.dealId)).toEqual(["3"]);
    expect((await get("/v1/otc/deals?token=TSLA")).data.deals).toEqual([]);
    expect((await get("/v1/otc/deals?token=usdg")).data.deals).toHaveLength(2);

    const priv = await get(`/v1/otc/deals/2?wallet=${TAKER}`);
    expect(priv.data).toMatchObject({ deal: { dealId: "2", isPrivate: true, allowedTaker: TAKER }, canFill: true });
    expect((await get(`/v1/otc/deals/2?wallet=${MAKER}`)).data.canFill).toBe(false);
    const missing = await app.inject({ method: "GET", url: "/v1/otc/deals/999" });
    expect(missing.statusCode).toBe(404);
  });

  it("serves the burn ledger and leaderboard from indexed rows", async () => {
    await db.burnExecution.create({
      data: { txHash: "0xaa", blockTime: NOW, caller: TAKER, usdgSpentRaw: new Prisma.Decimal(300_000_000), orryBurnedRaw: new Prisma.Decimal("1000000000000000000000"), bountyUsdgRaw: new Prisma.Decimal(1_500_000), totalOrryBurnedRaw: new Prisma.Decimal("1000000000000000000000") },
    });
    await db.revenueEvent.create({ data: { txHash: "0xbb", logIndex: 1, blockTime: NOW, source: "SWAP", token: USDG, amountRaw: new Prisma.Decimal(42), usdgEquivRaw: new Prisma.Decimal(42) } });
    const ledger = await get("/v1/burns/ledger");
    expect(ledger.data.cumulative).toMatchObject({ burnCount: 1, usdgSpentRaw: "300000000", orryBurnedRaw: "1000000000000000000000", bountiesPaidUsdgRaw: "1500000" });
    expect(ledger.data.revenueBySource.find((r: { source: string }) => r.source === "SWAP")).toMatchObject({ events: 1, usdgEquivRaw: "42" });
    expect(ledger.data.burns[0]).toMatchObject({ txHash: "0xaa", caller: TAKER });

    for (const [user, pnl, vol] of [[MAKER, "10", "500"], [TAKER, "-5", "900"]] as const) {
      await db.leaderboardEntry.create({ data: { timeframe: "7d", userAddress: user, volumeUsd: new Prisma.Decimal(vol), realizedPnlUsd: new Prisma.Decimal(pnl), roiPct: new Prisma.Decimal(1), points: new Prisma.Decimal(0) } });
    }
    expect((await get("/v1/leaderboard")).data.entries.map((e: { userAddress: string }) => e.userAddress)).toEqual([MAKER, TAKER]);
    expect((await get("/v1/leaderboard?sortBy=volume")).data.entries[0]).toMatchObject({ rank: 1, userAddress: TAKER, volumeUsd: "900.000000" });
  });
});
