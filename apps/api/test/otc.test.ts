import { Prisma } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { projectEvent } from "../src/indexer/handlers.js";
import type { EventPayload, StoredEvent } from "../src/indexer/types.js";
import { serializeDeal, serializeVesting, vestedAmount } from "../src/routes/otc.js";
import { HAS_DB, resetDb, silentLog, testDb } from "./helpers/db.js";

const OTC = "0x00000000000000000000000000000000000a11ce" as const;
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const MAKER = "0x1111111111111111111111111111111111111111";
const TAKER_A = "0x2222222222222222222222222222222222222222";
const TAKER_B = "0x3333333333333333333333333333333333333333";
const E18 = 10n ** 18n;
const T0 = 1_797_000_000; // unix seconds

let logIndex = 0;
function ev(eventName: string, args: Record<string, string | number>, blockTimeSec = T0): StoredEvent {
  const payload: EventPayload = { contractName: "OrreryOTC", args };
  return {
    chainId: 4663,
    contract: OTC,
    eventName,
    txHash: `0x${(++logIndex).toString(16).padStart(64, "0")}`,
    logIndex,
    blockNumber: BigInt(logIndex),
    blockTime: new Date(blockTimeSec * 1000),
    payload,
  };
}

describe("OTC vesting math (§6.2 claimVested)", () => {
  const pos = { totalRaw: new Prisma.Decimal(1_000), cliffEnd: new Date(2_000_000), endTime: new Date(3_000_000) };
  it("is zero before the cliff, linear (floor) after, and total at the end", () => {
    expect(vestedAmount(pos, new Date(1_999_000))).toBe(0n);
    expect(vestedAmount(pos, new Date(2_000_000))).toBe(0n);
    expect(vestedAmount(pos, new Date(2_333_000))).toBe(333n);
    expect(vestedAmount(pos, new Date(3_000_000))).toBe(1_000n);
    expect(vestedAmount(pos, new Date(9_000_000))).toBe(1_000n);
  });
  it("releases everything at the cliff when vestingDuration is 0", () => {
    expect(vestedAmount({ ...pos, endTime: pos.cliffEnd }, new Date(2_000_000))).toBe(1_000n);
  });
});

describe.skipIf(!HAS_DB)("OTC projection handlers (Postgres)", () => {
  const db = HAS_DB ? testDb() : (null as never);
  beforeEach(async () => resetDb(db));
  afterAll(async () => db?.$disconnect());
  const project = (e: StoredEvent) => db.$transaction((tx) => projectEvent({ tx, event: e, log: silentLog }));

  const created = (dealId: number, extra: Record<string, string> = {}) =>
    ev("OtcDealCreated", {
      dealId: String(dealId),
      maker: MAKER,
      allowedTaker: "0x0000000000000000000000000000000000000000",
      sellToken: WETH,
      totalSellAmount: (10n * E18).toString(),
      minFillAmount: (2n * E18).toString(),
      buyToken: USDG,
      totalBuyAmount: "20000000000",
      expiry: String(T0 + 86_400),
      cliffDuration: "0",
      vestingDuration: "0",
      ...extra,
    });

  it("walks a vested deal through partial fills, vesting claims and completion", async () => {
    await project(created(1, { cliffDuration: "3600", vestingDuration: "7200" }));
    let deal = await db.otcDeal.findUniqueOrThrow({ where: { dealId: 1 } });
    expect(deal).toMatchObject({ status: "OPEN", cliffSeconds: 3600, vestingSeconds: 7200, allowedTaker: null });

    // Partial fill #1 (4 WETH) -> vesting position #1
    await project(ev("OtcDealFilled", { dealId: "1", taker: TAKER_A, referrer: MAKER, fillSellAmount: (4n * E18).toString(), buyAmountPaid: "8000000000", protocolFee: "20000000", remainingSellAmount: (6n * E18).toString(), vestingId: "1" }));
    await project(ev("OtcVestingCreated", { vestingId: "1", dealId: "1", taker: TAKER_A, sellToken: WETH, totalAmount: (4n * E18).toString(), startTime: String(T0), cliffEnd: String(T0 + 3600), endTime: String(T0 + 10_800) }));
    deal = await db.otcDeal.findUniqueOrThrow({ where: { dealId: 1 } });
    expect(deal.status).toBe("OPEN");
    expect(deal.remainingSellRaw.toFixed(0)).toBe((6n * E18).toString());

    const pos1 = await db.otcVestingPosition.findUniqueOrThrow({ where: { vestingId: 1 } });
    // Halfway through the linear segment: 2 WETH vested, nothing claimed yet.
    const mid = serializeVesting(pos1, new Date((T0 + 3600 + 3600) * 1000));
    expect(mid).toMatchObject({ vestedRaw: (2n * E18).toString(), claimableRaw: (2n * E18).toString(), claimedRaw: "0" });

    await project(ev("OtcVestingClaimed", { vestingId: "1", taker: TAKER_A, sellToken: WETH, amount: (2n * E18).toString(), totalClaimed: (2n * E18).toString() }));
    const afterClaim = serializeVesting(await db.otcVestingPosition.findUniqueOrThrow({ where: { vestingId: 1 } }), new Date((T0 + 3600 + 3600) * 1000));
    expect(afterClaim.claimableRaw).toBe("0");

    // Dust completion: final fill takes the full remainder -> FILLED.
    await project(ev("OtcDealFilled", { dealId: "1", taker: TAKER_B, referrer: MAKER, fillSellAmount: (6n * E18).toString(), buyAmountPaid: "12000000000", protocolFee: "30000000", remainingSellAmount: "0", vestingId: "2" }));
    await project(ev("OtcVestingCreated", { vestingId: "2", dealId: "1", taker: TAKER_B, sellToken: WETH, totalAmount: (6n * E18).toString(), startTime: String(T0 + 100), cliffEnd: String(T0 + 3700), endTime: String(T0 + 10_900) }));
    const filled = await db.otcDeal.findUniqueOrThrow({ where: { dealId: 1 }, include: { vestings: true } });
    expect(filled.status).toBe("FILLED");
    expect(filled.vestings).toHaveLength(2);
    // Invariant: remaining + sum(vesting totals) == totalSell (no instant fills in a vested deal).
    const totalVesting = filled.vestings.reduce((s, v) => s + BigInt(v.totalRaw.toFixed(0)), 0n);
    expect(totalVesting + BigInt(filled.remainingSellRaw.toFixed(0))).toBe(BigInt(filled.totalSellRaw.toFixed(0)));

    await project(ev("OtcVestingClaimed", { vestingId: "1", taker: TAKER_A, sellToken: WETH, amount: (2n * E18).toString(), totalClaimed: (4n * E18).toString() }));
    await expect(
      project(ev("OtcVestingClaimed", { vestingId: "1", taker: TAKER_A, sellToken: WETH, amount: "1", totalClaimed: (4n * E18 + 1n).toString() })),
    ).rejects.toThrow(/exceeds/);
  });

  it("cancels the unfilled remainder without touching existing fills, and reports expiry", async () => {
    await project(created(2));
    await project(ev("OtcDealFilled", { dealId: "2", taker: TAKER_A, referrer: MAKER, fillSellAmount: (3n * E18).toString(), buyAmountPaid: "6000000000", protocolFee: "15000000", remainingSellAmount: (7n * E18).toString(), vestingId: "0" }));
    await project(ev("OtcDealCancelled", { dealId: "2", maker: MAKER, refundedSellAmount: (7n * E18).toString() }));
    const deal = await db.otcDeal.findUniqueOrThrow({ where: { dealId: 2 } });
    expect(deal.status).toBe("CANCELLED");
    expect(serializeDeal(deal, new Date(T0 * 1000))).toMatchObject({ filledSellRaw: (3n * E18).toString(), status: "CANCELLED" });

    await project(created(3));
    const open = await db.otcDeal.findUniqueOrThrow({ where: { dealId: 3 } });
    expect(serializeDeal(open, new Date((T0 + 86_401) * 1000)).status).toBe("EXPIRED");
  });

  it("records private deals with their allowed taker", async () => {
    await project(created(4, { allowedTaker: TAKER_B }));
    const deal = await db.otcDeal.findUniqueOrThrow({ where: { dealId: 4 } });
    expect(deal.allowedTaker).toBe(TAKER_B);
    expect(serializeDeal(deal, new Date(T0 * 1000)).isPrivate).toBe(true);
  });
});
