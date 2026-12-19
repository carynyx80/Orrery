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
import { builderRoutedVolumeE6, creditDebtChanges, integrateBalances } from "../src/points/gather.js";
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

describe("time-weighted balances", () => {
  it("integrates principal over the epoch window, clamping at zero", () => {
    const start = 1_000;
    const end = 1_000 + 86_400;
    const changes = creditDebtChanges([
      { eventName: "Borrowed", blockTime: new Date(500 * 1000), payload: { contractName: "OrreryCredit", args: { user: "0xa", usdgAmount: "100" } } },
      { eventName: "Repaid", blockTime: new Date((1_000 + 43_200) * 1000), payload: { contractName: "OrreryCredit", args: { borrower: "0xa", usdgAmount: "50" } } },
      { eventName: "Borrowed", blockTime: new Date((1_000 + 43_200) * 1000), payload: { contractName: "OrreryCredit", args: { user: "0xb", usdgAmount: "10" } } },
      { eventName: "Repaid", blockTime: new Date((1_000 + 50_000) * 1000), payload: { contractName: "OrreryCredit", args: { borrower: "0xb", usdgAmount: "999" } } },
      { eventName: "Borrowed", blockTime: new Date((end + 10) * 1000), payload: { contractName: "OrreryCredit", args: { user: "0xa", usdgAmount: "1000000" } } },
    ]);
    const out = integrateBalances(changes, start, end);
    expect(out.get("0xa")).toBe(100n * 43_200n + 50n * 43_200n);
    expect(out.get("0xb")).toBe(10n * (50_000n - 43_200n));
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
