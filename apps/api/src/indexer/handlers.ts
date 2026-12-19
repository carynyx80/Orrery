import { FeeSource as SharedFeeSource, USDG, isHardDenied } from "@orrery/shared";
import { FeeSource, OtcStatus, Prisma } from "@prisma/client";
import type { DbTx } from "../lib/db.js";
import type { UsdPricer } from "../chain/pricer.js";
import type { IndexedContractName } from "./abis.js";
import type { EventPayload, RawDecodedLog, StoredEvent } from "./types.js";

/** Synthetic tx-hash prefix for off-chain Hyperliquid snapshots stored in RevenueEvent. */
export const HL_SNAPSHOT_PREFIX = "hl:";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const INT4_MAX = 2_147_483_647;

/**
 * Arg names that carry token addresses in the indexed contract ABIs; any hard-denied value
 * quarantines the event. Covers OrreryCredit (token, collateralToken, tokenOut), OrrerySwapRouter
 * (tokenIn, tokenOut), OrreryOTC (sellToken, buyToken), OrreryFixedCredit (collateralToken) and
 * FeeBurnRouter (token).
 */
const TOKEN_ARG_NAMES = ["token", "tokenIn", "tokenOut", "sellToken", "buyToken", "collateralToken"] as const;

export const FEE_SOURCE_BY_INDEX: Record<number, FeeSource> = {
  [SharedFeeSource.PERPS_BUILDER]: FeeSource.PERPS_BUILDER,
  [SharedFeeSource.SWAP]: FeeSource.SWAP,
  [SharedFeeSource.CREDIT]: FeeSource.CREDIT,
  [SharedFeeSource.FIXED_CREDIT]: FeeSource.FIXED_CREDIT,
  [SharedFeeSource.OTC]: FeeSource.OTC,
};

export interface ProjectionLogger {
  warn(obj: object, msg: string): void;
}

export interface ProjectionCtx {
  tx: DbTx;
  event: StoredEvent;
  log: ProjectionLogger;
}

type Handler = (ctx: ProjectionCtx) => Promise<void>;

// ------------------------------------------------------------------ arg helpers

function argBig(ev: StoredEvent, name: string): bigint {
  const v = ev.payload.args[name];
  if (typeof v !== "string" && typeof v !== "number") throw new Error(`${ev.eventName}: missing numeric arg "${name}"`);
  return BigInt(v);
}

function argAddr(ev: StoredEvent, name: string): string {
  const v = ev.payload.args[name];
  if (typeof v !== "string" || !/^0x[0-9a-f]{40}$/.test(v)) throw new Error(`${ev.eventName}: missing address arg "${name}"`);
  return v;
}

const dec = (v: bigint) => new Prisma.Decimal(v.toString());
const secondsToDate = (s: bigint) => new Date(Number(s) * 1000);
const clampInt4 = (v: bigint) => (v > BigInt(INT4_MAX) ? INT4_MAX : Number(v));

// ------------------------------------------------------------------ OTC (§6.2)
// Deal and vesting ids are 1-indexed on-chain; OtcDealFilled.vestingId == 0 marks an instant fill.

const otcHandlers: Record<string, Handler> = {
  async OtcDealCreated({ tx, event }) {
    const dealId = argBig(event, "dealId");
    const allowedTaker = argAddr(event, "allowedTaker");
    const totalSell = argBig(event, "totalSellAmount");
    const data = {
      maker: argAddr(event, "maker"),
      allowedTaker: allowedTaker === ZERO_ADDRESS ? null : allowedTaker,
      sellToken: argAddr(event, "sellToken"),
      buyToken: argAddr(event, "buyToken"),
      totalSellRaw: dec(totalSell),
      remainingSellRaw: dec(totalSell),
      minFillRaw: dec(argBig(event, "minFillAmount")),
      totalBuyRaw: dec(argBig(event, "totalBuyAmount")),
      cliffSeconds: clampInt4(argBig(event, "cliffDuration")),
      vestingSeconds: clampInt4(argBig(event, "vestingDuration")),
      expiry: secondsToDate(argBig(event, "expiry")),
      status: OtcStatus.OPEN,
      createdTxHash: event.txHash,
      createdAt: event.blockTime,
    };
    await tx.otcDeal.upsert({ where: { dealId: dec(dealId) }, create: { dealId: dec(dealId), ...data }, update: data });
  },

  async OtcDealFilled({ tx, event, log }) {
    const dealId = dec(argBig(event, "dealId"));
    const deal = await tx.otcDeal.findUnique({ where: { dealId } });
    if (!deal) {
      log.warn({ dealId: dealId.toFixed(0), txHash: event.txHash }, "OtcDealFilled for unknown/quarantined deal; skipped");
      return;
    }
    const fill = argBig(event, "fillSellAmount");
    const remaining = argBig(event, "remainingSellAmount");
    const expected = BigInt(deal.remainingSellRaw.toFixed(0)) - fill;
    if (expected !== remaining) {
      log.warn(
        { dealId: dealId.toFixed(0), expected: expected.toString(), emitted: remaining.toString() },
        "OTC remaining mismatch; trusting emitted remainingSellAmount",
      );
    }
    await tx.otcDeal.update({
      where: { dealId },
      data: {
        remainingSellRaw: dec(remaining),
        status: remaining === 0n ? OtcStatus.FILLED : deal.status === OtcStatus.EXPIRED ? OtcStatus.OPEN : deal.status,
      },
    });
  },

  async OtcVestingCreated({ tx, event, log }) {
    const dealId = dec(argBig(event, "dealId"));
    const deal = await tx.otcDeal.findUnique({ where: { dealId }, select: { dealId: true } });
    if (!deal) {
      log.warn({ dealId: dealId.toFixed(0), txHash: event.txHash }, "OtcVestingCreated for unknown/quarantined deal; skipped");
      return;
    }
    const vestingId = dec(argBig(event, "vestingId"));
    const data = {
      dealId,
      taker: argAddr(event, "taker"),
      sellToken: argAddr(event, "sellToken"),
      totalRaw: dec(argBig(event, "totalAmount")),
      claimedRaw: dec(0n),
      startTime: secondsToDate(argBig(event, "startTime")),
      cliffEnd: secondsToDate(argBig(event, "cliffEnd")),
      endTime: secondsToDate(argBig(event, "endTime")),
    };
    await tx.otcVestingPosition.upsert({ where: { vestingId }, create: { vestingId, ...data }, update: data });
  },

  async OtcVestingClaimed({ tx, event, log }) {
    const vestingId = dec(argBig(event, "vestingId"));
    const pos = await tx.otcVestingPosition.findUnique({ where: { vestingId } });
    if (!pos) {
      log.warn({ vestingId: vestingId.toFixed(0) }, "OtcVestingClaimed for unknown vesting position; skipped");
      return;
    }
    const totalClaimed = argBig(event, "totalClaimed");
    if (totalClaimed > BigInt(pos.totalRaw.toFixed(0))) {
      throw new Error(`OtcVestingClaimed: totalClaimed exceeds totalAmount for vesting ${vestingId.toFixed(0)}`);
    }
    await tx.otcVestingPosition.update({ where: { vestingId }, data: { claimedRaw: dec(totalClaimed) } });
  },

  async OtcDealCancelled({ tx, event, log }) {
    const dealId = dec(argBig(event, "dealId"));
    const deal = await tx.otcDeal.findUnique({ where: { dealId }, select: { dealId: true } });
    if (!deal) {
      log.warn({ dealId: dealId.toFixed(0) }, "OtcDealCancelled for unknown/quarantined deal; skipped");
      return;
    }
    // The unfilled remainder (kept in remainingSellRaw for history) is refunded to the maker;
    // existing fills and vesting positions are untouched.
    await tx.otcDeal.update({ where: { dealId }, data: { status: OtcStatus.CANCELLED } });
  },
};

// ------------------------------------------------------------------ FeeBurnRouter (§7.3)
// FeeTokenConverted and AccruedOrryBurned stay in ProtocolEvent only: conversions move already
// recorded revenue from a fee token into USDG, and the burns ledger reads accrued $ORRY burns
// from ProtocolEvent alongside BurnExecution.

const feeBurnRouterHandlers: Record<string, Handler> = {
  async ProtocolFeeReceived({ tx, event, log }) {
    const sourceIdx = Number(argBig(event, "source"));
    const source = FEE_SOURCE_BY_INDEX[sourceIdx];
    if (!source) {
      log.warn({ source: sourceIdx, txHash: event.txHash }, "Unknown FeeSource index; skipped");
      return;
    }
    const amount = argBig(event, "amount");
    const usdg = event.payload.usdValueE6 != null ? BigInt(event.payload.usdValueE6) : 0n;
    await tx.revenueEvent.upsert({
      where: { txHash_logIndex: { txHash: event.txHash, logIndex: event.logIndex } },
      create: {
        txHash: event.txHash,
        logIndex: event.logIndex,
        blockTime: event.blockTime,
        source,
        token: argAddr(event, "token"),
        amountRaw: dec(amount),
        usdgEquivRaw: dec(usdg),
      },
      update: {},
    });
  },

  async ExternalRevenueDeposited({ tx, event }) {
    const amount = argBig(event, "usdgAmount");
    await tx.revenueEvent.upsert({
      where: { txHash_logIndex: { txHash: event.txHash, logIndex: event.logIndex } },
      create: {
        txHash: event.txHash,
        logIndex: event.logIndex,
        blockTime: event.blockTime,
        source: FeeSource.PERPS_BUILDER,
        token: USDG.address.toLowerCase(),
        amountRaw: dec(amount),
        usdgEquivRaw: dec(amount),
      },
      update: {},
    });
  },

  async BuybackAndBurnExecuted({ tx, event }) {
    // usdgSpent is the amount swapped into $ORRY, i.e. after the caller bounty was paid out.
    const data = {
      blockTime: event.blockTime,
      caller: argAddr(event, "caller"),
      usdgSpentRaw: dec(argBig(event, "usdgSpent")),
      orryBurnedRaw: dec(argBig(event, "orryBurned")),
      bountyUsdgRaw: dec(argBig(event, "bountyUsdg")),
      totalOrryBurnedRaw: dec(argBig(event, "cumulativeOrryBurned")),
    };
    await tx.burnExecution.upsert({ where: { txHash: event.txHash }, create: { txHash: event.txHash, ...data }, update: data });
  },
};

/**
 * Projection handlers keyed by (contract, eventName). Events without a handler are kept in
 * ProtocolEvent only: credit, vault, LP credit, fixed credit and rewards history (including the
 * two different BadDebtRealized events) is read from there by the points engine and routes.
 */
export const PROJECTION_HANDLERS: Partial<Record<IndexedContractName, Record<string, Handler>>> = {
  OrreryOTC: otcHandlers,
  FeeBurnRouter: feeBurnRouterHandlers,
};

/** Clears domain tables derived from a contract before a deterministic replay (reorg rollback). */
export async function resetProjections(tx: DbTx, contractName: IndexedContractName): Promise<void> {
  if (contractName === "OrreryOTC") {
    await tx.otcVestingPosition.deleteMany({});
    await tx.otcDeal.deleteMany({});
  } else if (contractName === "FeeBurnRouter") {
    await tx.revenueEvent.deleteMany({ where: { NOT: { txHash: { startsWith: HL_SNAPSHOT_PREFIX } } } });
    await tx.burnExecution.deleteMany({});
  }
}

export async function projectEvent(ctx: ProjectionCtx): Promise<void> {
  const { event, log } = ctx;
  if (event.payload.hardDenied && event.payload.hardDenied.length > 0) {
    log.warn({ txHash: event.txHash, eventName: event.eventName, denied: event.payload.hardDenied }, "Hard-denied token in event; not projected");
    return;
  }
  const handler = PROJECTION_HANDLERS[event.payload.contractName]?.[event.eventName];
  if (handler) await handler(ctx);
}

// ------------------------------------------------------------------ enrichment (pre-transaction)

export function toJsonArgs(args: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === "bigint") out[k] = v.toString();
    else if (typeof v === "string") out[k] = /^0x[0-9a-fA-F]{40}$/.test(v) ? v.toLowerCase() : v;
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else out[k] = String(v);
  }
  return out;
}

export function hardDeniedTokens(args: Record<string, string | number | boolean>): string[] {
  const hits: string[] = [];
  for (const name of TOKEN_ARG_NAMES) {
    const v = args[name];
    if (typeof v === "string" && isHardDenied(v)) hits.push(v);
  }
  return hits;
}

export interface EnrichDeps {
  pricer: UsdPricer;
  /** Returns the buy token of a deal already projected in the DB. */
  findDealBuyToken(dealId: string): Promise<string | null>;
  /** OrreryLPCredit.lpValueUsdWad(tokenId) at a block; values LP collateral at lock time. */
  lpValueUsdWad?(tokenId: bigint, blockNumber: bigint): Promise<bigint | null>;
}

const WAD_TO_E6 = 10n ** 12n;

/**
 * Builds persisted payloads for a chunk of logs, attaching USD valuations read at the event
 * block (RPC calls happen here, outside the DB transaction) and the hard-deny quarantine flag.
 */
export async function buildPayloads(
  contractName: IndexedContractName,
  logs: RawDecodedLog[],
  deps: EnrichDeps,
): Promise<EventPayload[]> {
  const chunkDealBuyToken = new Map<string, string>();
  const out: EventPayload[] = [];
  for (const l of logs) {
    const args = toJsonArgs(l.args);
    const payload: EventPayload = { contractName, args };
    const denied = hardDeniedTokens(args);
    if (denied.length > 0) payload.hardDenied = denied;

    if (denied.length === 0) {
      if (l.eventName === "OrrerySwap") {
        const inUsd = await deps.pricer.usdValueE6(String(args.tokenIn), BigInt(String(args.amountIn)), l.blockNumber);
        const usd = inUsd ?? (await deps.pricer.usdValueE6(String(args.tokenOut), BigInt(String(args.amountOut)), l.blockNumber));
        payload.usdValueE6 = usd === null ? null : usd.toString();
      } else if (l.eventName === "OtcDealCreated") {
        chunkDealBuyToken.set(String(args.dealId), String(args.buyToken));
      } else if (l.eventName === "OtcDealFilled") {
        const dealId = String(args.dealId);
        const buyToken = chunkDealBuyToken.get(dealId) ?? (await deps.findDealBuyToken(dealId));
        const usd = buyToken ? await deps.pricer.usdValueE6(buyToken, BigInt(String(args.buyAmountPaid)), l.blockNumber) : null;
        payload.usdValueE6 = usd === null ? null : usd.toString();
      } else if (contractName === "OrreryLPCredit" && l.eventName === "LPLocked") {
        const wad = deps.lpValueUsdWad ? await deps.lpValueUsdWad(BigInt(String(args.tokenId)), l.blockNumber) : null;
        payload.usdValueE6 = wad === null ? null : (wad / WAD_TO_E6).toString();
      } else if (l.eventName === "ProtocolFeeReceived") {
        const usd = await deps.pricer.usdValueE6(String(args.token), BigInt(String(args.amount)), l.blockNumber);
        payload.usdValueE6 = usd === null ? null : usd.toString();
      } else if (l.eventName === "ExternalRevenueDeposited") {
        payload.usdValueE6 = String(args.usdgAmount);
      }
    }
    out.push(payload);
  }
  return out;
}
