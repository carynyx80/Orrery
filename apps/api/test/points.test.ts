import { describe, expect, it } from "vitest";
import {
  PTS_SCALE,
  allocateRewards,
  computeEpochPoints,
  emptyActivity,
  volumeE6FromPoints,
  type UserActivity,
} from "../src/points/calculator.js";
import { EPOCH_SECONDS, epochBounds, epochIdAt } from "../src/points/epoch.js";
import { builderRoutedVolumeE6, creditDebtChanges, integrateBalances, lpCollateralChanges, type EventRow } from "../src/points/gather.js";
import { tierForVolumeE6 } from "../src/points/referralTiers.js";

const USD = (n: number) => BigInt(n) * 1_000_000n;
const act = (p: Partial<UserActivity>): UserActivity => ({ ...emptyActivity(), ...p });
const noRefs = { referrerOf: new Map<string, string>(), rebateBpsOf: new Map<string, number>() };

describe("§9.3 points weights", () => {
  it("awards 1.0 pt/$10 perps, 1.5 pt/$10 swap & OTC, 2.0 pt/$10/day credit, 3.0 pt/$10/day LP", () => {
    const pts = computeEpochPoints(
      new Map([
        [
          "0xa",
          act({
            perpsVolE6: USD(1_000),
            swapVolE6: USD(1_000),
            otcVolE6: USD(100),
            creditEarnUsdSecondsE6: USD(500) * 86_400n * 2n, // $500 for 2 days
            lpCreditUsdSecondsE6: USD(100) * 86_400n, // $100 for 1 day
          }),
        ],
      ]),
      noRefs,
    ).get("0xa")!;
    expect(pts.perps).toBe(100n * PTS_SCALE);
    expect(pts.swap).toBe(150n * PTS_SCALE);
    expect(pts.otc).toBe(15n * PTS_SCALE);
    expect(pts.credit).toBe(200n * PTS_SCALE + 30n * PTS_SCALE);
    expect(pts.total).toBe(495n * PTS_SCALE);
  });

  it("gives referrers their tier share (10/15/25%) of referee base points without cascading", () => {
    const activity = new Map([
      ["0xref", act({ swapVolE6: USD(0) })],
      ["0xuser1", act({ perpsVolE6: USD(10_000) })], // 1000 pts
      ["0xuser2", act({ perpsVolE6: USD(20_000) })], // 2000 pts
    ]);
    const refs = {
      referrerOf: new Map([
        ["0xuser1", "0xref"],
        ["0xuser2", "0xuser1"],
      ]),
      rebateBpsOf: new Map([
        ["0xref", 2500],
        ["0xuser1", 1000],
      ]),
    };
    const pts = computeEpochPoints(activity, refs);
    expect(pts.get("0xref")!.referral).toBe(250n * PTS_SCALE);
    expect(pts.get("0xuser1")!.referral).toBe(200n * PTS_SCALE);
    expect(pts.get("0xuser1")!.total).toBe(1_200n * PTS_SCALE);
    expect(pts.get("0xuser2")!.referral).toBe(0n);
  });

  it("allocates pro-rata, never exceeding the epoch allocation", () => {
    const pts = computeEpochPoints(
      new Map([
        ["0xa", act({ perpsVolE6: USD(1) })],
        ["0xb", act({ perpsVolE6: USD(2) })],
        ["0xc", act({ perpsVolE6: USD(3) })],
      ]),
      noRefs,
    );
    const alloc = 1_000_000_000_000_000_001n;
    const rewards = allocateRewards(pts, alloc);
    const sum = [...rewards.values()].reduce((s, v) => s + v, 0n);
    expect(sum).toBeLessThanOrEqual(alloc);
    expect(alloc - sum).toBeLessThan(3n);
    expect(rewards.get("0xc")! > rewards.get("0xa")!).toBe(true);
    expect(allocateRewards(pts, 0n).size).toBe(0);
  });

  it("recovers referred volume from stored points", () => {
    const perps = 100n * PTS_SCALE; // $1,000
    const swap = 150n * PTS_SCALE; // $1,000
    expect(volumeE6FromPoints(perps, swap, 0n)).toBe(USD(2_000));
  });
});

describe("referral tiers", () => {
  it("upgrades at $500k and $5M referred volume", () => {
    expect(tierForVolumeE6(0n)).toMatchObject({ tier: 1, rebateBps: 1000 });
    expect(tierForVolumeE6(USD(499_999))).toMatchObject({ tier: 1 });
    expect(tierForVolumeE6(USD(500_000))).toMatchObject({ tier: 2, rebateBps: 1500 });
    expect(tierForVolumeE6(USD(4_999_999))).toMatchObject({ tier: 2 });
    expect(tierForVolumeE6(USD(5_000_000))).toMatchObject({ tier: 3, rebateBps: 2500 });
  });
});

describe("epochs", () => {
  it("are Monday-aligned 7-day windows", () => {
    const id = epochIdAt(new Date("2026-12-19T10:00:00Z"));
    const { start, end } = epochBounds(id);
    expect(start.toISOString()).toBe("2026-12-14T00:00:00.000Z");
    expect(start.getUTCDay()).toBe(1);
    expect((end.getTime() - start.getTime()) / 1000).toBe(EPOCH_SECONDS);
    expect(epochIdAt(end)).toBe(id + 1);
  });
});

const RAY = 10n ** 27n;
const credit = (eventName: string, sec: number, args: Record<string, string>): EventRow => ({
  eventName,
  blockTime: new Date(sec * 1000),
  payload: { contractName: "OrreryCredit", args },
});

describe("time-weighted balances", () => {
  it("integrates OrreryCredit debt (newScaledDebt x borrowIndex) over the epoch window", () => {
    const start = 1_000;
    const end = 1_000 + 86_400;
    const idx = RAY.toString();
    const changes = creditDebtChanges([
      credit("Borrowed", 500, { user: "0xa", to: "0xa", usdgAmount: "100", scaledDebtAdded: "100", newScaledDebt: "100", borrowIndex: idx }),
      credit("Repaid", 1_000 + 43_200, { payer: "0xa", borrower: "0xa", usdgAmount: "50", scaledDebtRemoved: "50", newScaledDebt: "50", borrowIndex: idx }),
      credit("Borrowed", 1_000 + 43_200, { user: "0xb", to: "0xb", usdgAmount: "10", scaledDebtAdded: "10", newScaledDebt: "10", borrowIndex: idx }),
      credit("Repaid", 1_000 + 50_000, { payer: "0xc", borrower: "0xb", usdgAmount: "10", scaledDebtRemoved: "10", newScaledDebt: "0", borrowIndex: idx }),
      credit("Borrowed", end + 10, { user: "0xa", to: "0xa", usdgAmount: "1000000", scaledDebtAdded: "1000000", newScaledDebt: "1000050", borrowIndex: idx }),
    ]);
    const out = integrateBalances(changes, start, end);
    expect(out.get("0xa")).toBe(100n * 43_200n + 50n * 43_200n);
    expect(out.get("0xb")).toBe(10n * (50_000n - 43_200n));
  });

  it("rounds debt up like the contract, ignores Liquidated (its Repaid carries the debt) and zeroes bad debt", () => {
    const idx = ((RAY * 11n) / 10n).toString(); // borrow index 1.1
    const changes = creditDebtChanges([
      credit("Borrowed", 0, { user: "0xa", to: "0xa", usdgAmount: "1000", scaledDebtAdded: "909", newScaledDebt: "909", borrowIndex: idx }),
      credit("Repaid", 100, { payer: "0xl", borrower: "0xa", usdgAmount: "500", scaledDebtRemoved: "454", newScaledDebt: "455", borrowIndex: idx }),
      credit("Liquidated", 100, { liquidator: "0xl", borrower: "0xa", collateralToken: "0xt", repaidUsdg: "500", seizedRaw: "1", healthFactorBeforeWad: "1", closeFactorBps: "5000" }),
      credit("BadDebtRealized", 200, { borrower: "0xa", residualDebtUsdg: "501" }),
    ]);
    expect(changes.map((c) => c.set)).toEqual([1_000n, 501n, 0n]); // ceil(909*1.1)=1000, ceil(455*1.1)=501
    expect(integrateBalances(changes, 0, 300).get("0xa")).toBe(1_000n * 100n + 501n * 100n);
  });

  it("values LP collateral at lock, cuts it pro rata on liquidation and removes it on unlock", () => {
    const lp = (eventName: string, sec: number, args: Record<string, string>, usdValueE6?: string | null): EventRow => ({
      eventName,
      blockTime: new Date(sec * 1000),
      payload: { contractName: "OrreryLPCredit", args, ...(usdValueE6 !== undefined ? { usdValueE6 } : {}) },
    });
    const changes = lpCollateralChanges([
      lp("LPLocked", 0, { owner: "0xa", tokenId: "7", poolId: "0x01", liquidity: "1000" }, "2000"),
      lp("LPLocked", 0, { owner: "0xb", tokenId: "8", poolId: "0x01", liquidity: "1000" }, null),
      lp("LPLiquidated", 100, { liquidator: "0xl", owner: "0xa", tokenId: "7", repaidUsdg: "1", liquidityRemoved: "250", amount0: "0", amount1: "0" }),
      lp("LPUnlocked", 200, { owner: "0xa", tokenId: "7" }),
      lp("LPUnlocked", 200, { owner: "0xb", tokenId: "8" }),
    ]);
    expect(changes.map((c) => [c.user, c.delta])).toEqual([
      ["0xa", 2_000n],
      ["0xa", -500n],
      ["0xa", -1_500n],
    ]);
    expect(integrateBalances(changes, 0, 300).get("0xa")).toBe(2_000n * 100n + 1_500n * 100n);
  });
});

describe("perps builder-routed volume", () => {
  it("only counts fills that paid a builder fee", () => {
    expect(
      builderRoutedVolumeE6([
        { px: "95000.0", sz: "0.1", builderFee: "1.425" },
        { px: "1500.5", sz: "2", builderFee: "0.45" },
        { px: "200", sz: "10" },
        { px: "95100", sz: "0.1", builderFee: "0.0" },
      ]),
    ).toBe(USD(9_500) + USD(3_001));
  });
});
