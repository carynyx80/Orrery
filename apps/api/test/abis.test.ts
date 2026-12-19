import type { Abi } from "viem";
import { describe, expect, it } from "vitest";
import { INDEXED_CONTRACTS, eventNamesOf, type IndexedContractName } from "../src/indexer/abis.js";
import { PROJECTION_HANDLERS, toJsonArgs } from "../src/indexer/handlers.js";
import { CREDIT_DEBT_EVENTS, LP_COLLATERAL_EVENTS } from "../src/points/gather.js";
import { roundTripLog } from "./helpers/fakeChain.js";

const ADDR = "0x1111111111111111111111111111111111111111";
const TOKEN = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";

/** Every (contract, event) pair the API reads by name, outside the projection handlers. */
const READ_BY_NAME: Record<IndexedContractName, string[]> = {
  OrreryVault: ["Deposit", "Withdraw"],
  OrreryCredit: [...CREDIT_DEBT_EVENTS],
  OrreryLPCredit: [...LP_COLLATERAL_EVENTS],
  OrreryFixedCredit: ["LenderOfferCreated", "BorrowerRequestCreated", "FixedLoanStarted", "FixedLoanRepaid", "DefaultCollateralClaimed"],
  OrrerySwapRouter: ["OrrerySwap"],
  OrreryOTC: ["OtcDealFilled"],
  FeeBurnRouter: ["AccruedOrryBurned"],
  OrreryRewardsDistributor: ["Claimed"],
};

describe("indexer ABIs are the generated contract ABIs", () => {
  it("has a projection handler only for events the contract actually emits", () => {
    for (const [contract, handlers] of Object.entries(PROJECTION_HANDLERS)) {
      const names = eventNamesOf(contract as IndexedContractName);
      for (const eventName of Object.keys(handlers)) expect(names, `${contract}.${eventName}`).toContain(eventName);
    }
  });

  it("reads only events declared by each contract", () => {
    for (const [contract, events] of Object.entries(READ_BY_NAME)) {
      const names = eventNamesOf(contract as IndexedContractName);
      for (const e of events) expect(names, `${contract}.${e}`).toContain(e);
    }
  });

  it("keeps the two BadDebtRealized events apart by contract", () => {
    const args = (c: IndexedContractName) =>
      (INDEXED_CONTRACTS[c] as Abi)
        .flatMap((e) => (e.type === "event" && e.name === "BadDebtRealized" ? [e.inputs.map((i) => i.name)] : []))
        .flat();
    expect(args("OrreryCredit")).toEqual(["borrower", "residualDebtUsdg"]);
    expect(args("OrreryLPCredit")).toEqual(["owner", "tokenId", "residualDebtUsdg"]);
  });

  it("round-trips the OTC event shapes the projections consume", () => {
    const otc = INDEXED_CONTRACTS.OrreryOTC as Abi;
    const vesting = roundTripLog(otc, {
      eventName: "OtcVestingCreated",
      args: { vestingId: 1n, dealId: 1n, taker: ADDR, sellToken: TOKEN, totalAmount: 10n, startTime: 1n, cliffEnd: 2n, endTime: 3n },
    });
    expect(toJsonArgs(vesting.args)).toMatchObject({ vestingId: "1", dealId: "1", sellToken: TOKEN, totalAmount: "10", endTime: "3" });
    const claim = roundTripLog(otc, { eventName: "OtcVestingClaimed", args: { vestingId: 1n, taker: ADDR, sellToken: TOKEN, amount: 4n, totalClaimed: 4n } });
    expect(toJsonArgs(claim.args)).toMatchObject({ taker: ADDR, sellToken: TOKEN, totalClaimed: "4" });
    const cancel = roundTripLog(otc, { eventName: "OtcDealCancelled", args: { dealId: 3n, maker: ADDR, refundedSellAmount: 9n } });
    expect(toJsonArgs(cancel.args)).toEqual({ dealId: "3", maker: ADDR, refundedSellAmount: "9" });
    expect(() => roundTripLog(otc, { eventName: "OtcDealFilled", args: { dealId: 1n } })).toThrow(/missing arg/);
    expect(() => roundTripLog(otc, { eventName: "OtcDealSettled", args: {} })).toThrow(/not in the contract ABI/);
  });
});
