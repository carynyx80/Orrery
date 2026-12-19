import { USDG, TOKENS } from "@orrery/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Indexer, REORG_ROLLBACK_BLOCKS } from "../src/indexer/poller.js";
import { HAS_DB, resetDb, silentLog, testDb } from "./helpers/db.js";
import { FakeChain } from "./helpers/fakeChain.js";
import { fixedPricer } from "./helpers/stubs.js";

const OTC = "0x00000000000000000000000000000000000a11ce" as const;
const ROUTER = "0x00000000000000000000000000000000000b0b00" as const;
const CREDIT = "0x00000000000000000000000000000000000c0c00" as const;
const LP_CREDIT = "0x00000000000000000000000000000000000d0d00" as const;
const BURN_ROUTER = "0x00000000000000000000000000000000000e0e00" as const;
const WETH = TOKENS.find((t) => t.symbol === "WETH")!.address.toLowerCase();
const USDG_ADDR = USDG.address.toLowerCase();
const MAKER = "0x1111111111111111111111111111111111111111";
const TAKER = "0x2222222222222222222222222222222222222222";
const ZERO = "0x0000000000000000000000000000000000000000";

const pricer = fixedPricer({ [USDG_ADDR]: { priceE6: 1_000_000n, decimals: 6 }, [WETH]: { priceE6: 2_000_000_000n, decimals: 18 } });

const dealCreated = (dealId: bigint, overrides: Record<string, unknown> = {}) => ({
  eventName: "OtcDealCreated",
  args: {
    dealId,
    maker: MAKER,
    allowedTaker: ZERO,
    sellToken: WETH,
    totalSellAmount: 10n * 10n ** 18n,
    minFillAmount: 10n ** 18n,
    buyToken: USDG_ADDR,
    totalBuyAmount: 20_000n * 10n ** 6n,
    expiry: 1_900_000_000n,
    cliffDuration: 0n,
    vestingDuration: 0n,
    ...overrides,
  },
});

const dealFilled = (dealId: bigint, fill: bigint, remaining: bigint) => ({
  eventName: "OtcDealFilled",
  args: {
    dealId,
    taker: TAKER,
    referrer: ZERO,
    fillSellAmount: fill,
    buyAmountPaid: (fill * 2_000n) / 10n ** 12n,
    protocolFee: 0n,
    remainingSellAmount: remaining,
    vestingId: 0n,
  },
});

describe.skipIf(!HAS_DB)("reorg-safe indexer (Postgres)", () => {
  const db = HAS_DB ? testDb() : (null as never);
  beforeEach(async () => resetDb(db));
  afterAll(async () => db?.$disconnect());

  const make = (
    chain: FakeChain,
    contracts: Record<string, `0x${string}`> = { OrreryOTC: OTC },
    lpValueUsdWad?: (tokenId: bigint, blockNumber: bigint) => Promise<bigint | null>,
  ) =>
    new Indexer({
      db,
      chain,
      pricer,
      chainId: 4663,
      contracts,
      log: silentLog,
      chunkSize: 2_000n,
      retry: { retries: 0, baseDelayMs: 1, maxDelayMs: 1 },
      ...(lpValueUsdWad ? { lpValueUsdWad } : {}),
    });

  it("idles honestly when no contracts are deployed", async () => {
    const idx = make(new FakeChain(100n), {});
    await idx.tick();
    expect(idx.hasTargets).toBe(false);
    expect(idx.status.state).toBe("idle_no_contracts");
    expect(await db.indexerCursor.count()).toBe(0);
  });

  it("starts at the deployment block, chunks by 2,000 blocks and stores the cursor with events", async () => {
    const chain = new FakeChain(5_500n, 1_000n);
    chain.setLogs(OTC, 1_005n, [dealCreated(1n)]);
    chain.setLogs(OTC, 4_999n, [dealFilled(1n, 4n * 10n ** 18n, 6n * 10n ** 18n)]);
    const idx = make(chain);
    await idx.tick();

    expect(chain.getLogsCalls).toEqual([
      { from: 1_000n, to: 2_999n },
      { from: 3_000n, to: 4_999n },
      { from: 5_000n, to: 5_500n },
    ]);
    const cursor = await db.indexerCursor.findFirstOrThrow();
    expect(cursor.lastBlock).toBe(5_500n);
    expect(cursor.lastBlockHash).toBe(chain.hashOf(5_500n));
    expect(await db.protocolEvent.count()).toBe(2);
    const deal = await db.otcDeal.findFirstOrThrow();
    expect(deal.remainingSellRaw.toFixed(0)).toBe((6n * 10n ** 18n).toString());
    const fill = await db.protocolEvent.findFirstOrThrow({ where: { eventName: "OtcDealFilled" } });
    expect((fill.payloadJson as { usdValueE6: string }).usdValueE6).toBe((8_000n * 10n ** 6n).toString());
    expect(idx.status.indexedBlock).toBe("5500");
  });

  it("rolls back the last 12 blocks on a parentHash mismatch and re-indexes the new branch deterministically", async () => {
    const chain = new FakeChain(200n, 100n);
    chain.setLogs(OTC, 150n, [dealCreated(1n)]);
    chain.setLogs(OTC, 195n, [dealFilled(1n, 10n * 10n ** 18n, 0n)]); // fully filled on the old branch
    chain.setLogs(OTC, 198n, [dealCreated(2n)]);
    const idx = make(chain);
    await idx.tick();
    expect((await db.otcDeal.findUniqueOrThrow({ where: { dealId: 1 } })).status).toBe("FILLED");
    expect(await db.otcDeal.count()).toBe(2);

    // Reorg replaces blocks >= 193: the fill moves to block 201 and is partial; deal 2 disappears.
    chain.reorgFrom(193n, "fork-b");
    chain.setLogs(OTC, 201n, [dealFilled(1n, 3n * 10n ** 18n, 7n * 10n ** 18n)], "fork-b");
    chain.head = 205n;
    await idx.tick();

    expect(idx.status.reorgsHandled).toBe(1);
    const events = await db.protocolEvent.findMany({ orderBy: { blockNumber: "asc" } });
    expect(events.map((e) => [e.eventName, e.blockNumber])).toEqual([
      ["OtcDealCreated", 150n],
      ["OtcDealFilled", 201n],
    ]);
    const deal1 = await db.otcDeal.findUniqueOrThrow({ where: { dealId: 1 } });
    expect(deal1.status).toBe("OPEN");
    expect(deal1.remainingSellRaw.toFixed(0)).toBe((7n * 10n ** 18n).toString());
    expect(await db.otcDeal.findUnique({ where: { dealId: 2 } })).toBeNull();
    const cursor = await db.indexerCursor.findFirstOrThrow();
    expect(cursor.lastBlock).toBe(205n);
    expect(cursor.lastBlockHash).toBe(chain.hashOf(205n));
    expect(REORG_ROLLBACK_BLOCKS).toBe(12n);
  });

  it("quarantines events that reference hard-denied tokens", async () => {
    const chain = new FakeChain(120n, 100n);
    chain.setLogs(OTC, 110n, [dealCreated(9n, { sellToken: "0x6a45e05b82fe3ca90e92a8b6801e27d38f41d101" })]);
    chain.setLogs(OTC, 111n, [dealFilled(9n, 10n ** 18n, 9n * 10n ** 18n)]);
    chain.setLogs(ROUTER, 112n, [
      {
        eventName: "OrrerySwap",
        args: { trader: TAKER, tokenIn: "0x1c8a973a8788c4a57371bed1611830a83fd580f4", tokenOut: USDG_ADDR, amountIn: 1n, amountOut: 1n, feeAmount: 0n, referrer: ZERO },
      },
    ]);
    await make(chain, { OrreryOTC: OTC, OrrerySwapRouter: ROUTER }).tick();
    expect(await db.otcDeal.count()).toBe(0);
    const created = await db.protocolEvent.findFirstOrThrow({ where: { eventName: "OtcDealCreated" } });
    expect((created.payloadJson as { hardDenied: string[] }).hardDenied).toEqual(["0x6a45e05b82fe3ca90e92a8b6801e27d38f41d101"]);
    const swap = await db.protocolEvent.findFirstOrThrow({ where: { eventName: "OrrerySwap" } });
    expect((swap.payloadJson as { usdValueE6?: string }).usdValueE6).toBeUndefined();
  });

  it("decodes credit, LP credit and burn-router events with their real ABIs, keyed by contract", async () => {
    const chain = new FakeChain(130n, 100n);
    const RAY = 10n ** 27n;
    chain.setLogs(CREDIT, 110n, [
      { eventName: "Borrowed", args: { user: TAKER, to: TAKER, usdgAmount: 500n, scaledDebtAdded: 500n, newScaledDebt: 500n, borrowIndex: RAY } },
      { eventName: "BadDebtRealized", args: { borrower: TAKER, residualDebtUsdg: 7n } },
    ]);
    chain.setLogs(LP_CREDIT, 111n, [
      { eventName: "LPLocked", args: { owner: MAKER, tokenId: 42n, poolId: `0x${"ab".repeat(32)}`, liquidity: 10_000n } },
      { eventName: "BadDebtRealized", args: { owner: MAKER, tokenId: 42n, residualDebtUsdg: 3n } },
    ]);
    chain.setLogs(BURN_ROUTER, 112n, [
      { eventName: "ProtocolFeeReceived", args: { token: USDG_ADDR, amount: 1_000_000n, source: 1, timestamp: 1n } },
      { eventName: "ExternalRevenueDeposited", args: { depositor: MAKER, usdgAmount: 2_000_000n, hlBatchRef: `0x${"cd".repeat(32)}`, timestamp: 1n } },
      { eventName: "BuybackAndBurnExecuted", args: { caller: TAKER, usdgSpent: 2_985_000n, orryBurned: 10n ** 21n, bountyUsdg: 15_000n, cumulativeOrryBurned: 10n ** 21n, timestamp: 1n } },
      { eventName: "AccruedOrryBurned", args: { caller: TAKER, orryBurned: 5n, cumulativeOrryBurned: 10n ** 21n + 5n } },
    ]);
    const valued: Array<[bigint, bigint]> = [];
    await make(chain, { OrreryCredit: CREDIT, OrreryLPCredit: LP_CREDIT, FeeBurnRouter: BURN_ROUTER }, async (tokenId, block) => {
      valued.push([tokenId, block]);
      return 1_234n * 10n ** 18n;
    }).tick();

    const bad = await db.protocolEvent.findMany({ where: { eventName: "BadDebtRealized" }, orderBy: { blockNumber: "asc" } });
    expect(bad.map((b) => [b.contract, (b.payloadJson as { args: Record<string, string> }).args])).toEqual([
      [CREDIT, { borrower: TAKER, residualDebtUsdg: "7" }],
      [LP_CREDIT, { owner: MAKER, tokenId: "42", residualDebtUsdg: "3" }],
    ]);
    const locked = await db.protocolEvent.findFirstOrThrow({ where: { eventName: "LPLocked" } });
    expect(valued).toEqual([[42n, 111n]]);
    expect((locked.payloadJson as { usdValueE6: string }).usdValueE6).toBe((1_234n * 10n ** 6n).toString());

    const revenue = await db.revenueEvent.findMany({ orderBy: { logIndex: "asc" } });
    expect(revenue.map((r) => [r.source, r.usdgEquivRaw.toFixed(0)])).toEqual([
      ["SWAP", "1000000"],
      ["PERPS_BUILDER", "2000000"],
    ]);
    const burn = await db.burnExecution.findFirstOrThrow();
    expect(burn).toMatchObject({ caller: TAKER });
    expect([burn.usdgSpentRaw.toFixed(0), burn.bountyUsdgRaw.toFixed(0)]).toEqual(["2985000", "15000"]);
    expect(await db.burnExecution.count()).toBe(1);
  });
});
