import { Prisma, type PrismaClient } from "@prisma/client";
import type { ContractMap } from "../chain/deployments.js";
import type { HyperliquidInfoClient } from "../hyperliquid/client.js";
import type { EventPayload } from "../indexer/types.js";
import { emptyActivity, type UserActivity } from "./calculator.js";

export interface BalanceChange {
  timeSec: number;
  user: string;
  delta: bigint;
  /** When set, the balance is reset to this value instead of applying `delta`. */
  set?: bigint;
}

/** Integrates balances over [startSec, endSec): returns sum(balance * seconds) per user. Balances never go negative. */
export function integrateBalances(changes: BalanceChange[], startSec: number, endSec: number): Map<string, bigint> {
  const balance = new Map<string, bigint>();
  const since = new Map<string, number>();
  const acc = new Map<string, bigint>();
  const accrue = (user: string, upTo: number) => {
    const bal = balance.get(user) ?? 0n;
    const from = Math.max(since.get(user) ?? startSec, startSec);
    const to = Math.min(upTo, endSec);
    if (bal > 0n && to > from) acc.set(user, (acc.get(user) ?? 0n) + bal * BigInt(to - from));
    since.set(user, Math.max(upTo, since.get(user) ?? upTo));
  };
  const sorted = [...changes].sort((a, b) => a.timeSec - b.timeSec);
  for (const c of sorted) {
    if (c.timeSec >= endSec) break;
    accrue(c.user, c.timeSec);
    const next = c.set !== undefined ? c.set : (balance.get(c.user) ?? 0n) + c.delta;
    balance.set(c.user, next < 0n ? 0n : next);
  }
  for (const user of balance.keys()) accrue(user, endSec);
  for (const [u, v] of acc) if (v === 0n) acc.delete(u);
  return acc;
}

export interface EventRow {
  eventName: string;
  blockTime: Date;
  payload: EventPayload;
}

async function loadEvents(db: PrismaClient, contract: string | undefined, names: string[], before: Date, after?: Date): Promise<EventRow[]> {
  if (!contract) return [];
  const rows = await db.protocolEvent.findMany({
    where: {
      contract: contract.toLowerCase(),
      eventName: { in: names },
      blockTime: { lt: before, ...(after ? { gte: after } : {}) },
    },
    orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
    select: { eventName: true, blockTime: true, payloadJson: true },
  });
  return rows
    .map((r) => ({ eventName: r.eventName, blockTime: r.blockTime, payload: r.payloadJson as unknown as EventPayload }))
    .filter((r) => !r.payload.hardDenied || r.payload.hardDenied.length === 0);
}

const big = (v: unknown) => BigInt(String(v ?? "0"));
const sec = (d: Date) => Math.floor(d.getTime() / 1000);
const RAY = 10n ** 27n;

/** OrreryCredit debt = ceil(scaledDebt * borrowIndex / RAY), as the contract computes it. */
const debtFromScaled = (scaled: bigint, index: bigint) => (scaled * index + RAY - 1n) / RAY;

/** OrreryCredit events that change a borrower's debt. */
export const CREDIT_DEBT_EVENTS = ["Borrowed", "Repaid", "BadDebtRealized"] as const;

/**
 * OrreryCredit debt per borrower in USDG raw (6-decimal USD at par), including accrued interest
 * at each event. Borrowed and Repaid carry the account's new scaled debt and the vault borrow
 * index, so the balance is reset to the exact on-chain debt; BorrowedAndSwapped emits Borrowed,
 * and a liquidation emits Repaid before Liquidated, so neither is counted twice.
 * BadDebtRealized zeroes the residual.
 */
export function creditDebtChanges(rows: EventRow[]): BalanceChange[] {
  const out: BalanceChange[] = [];
  for (const r of rows) {
    const a = r.payload.args;
    const t = sec(r.blockTime);
    if (r.eventName === "Borrowed") {
      out.push({ timeSec: t, user: String(a.user), delta: 0n, set: debtFromScaled(big(a.newScaledDebt), big(a.borrowIndex)) });
    } else if (r.eventName === "Repaid") {
      out.push({ timeSec: t, user: String(a.borrower), delta: 0n, set: debtFromScaled(big(a.newScaledDebt), big(a.borrowIndex)) });
    } else if (r.eventName === "BadDebtRealized") {
      out.push({ timeSec: t, user: String(a.borrower), delta: 0n, set: 0n });
    }
  }
  return out;
}

/** orUSDG Earn principal per owner from ERC-4626 Deposit/Withdraw assets. */
export function vaultPrincipalChanges(rows: EventRow[]): BalanceChange[] {
  const out: BalanceChange[] = [];
  for (const r of rows) {
    const a = r.payload.args;
    const t = sec(r.blockTime);
    if (r.eventName === "Deposit") out.push({ timeSec: t, user: String(a.owner), delta: big(a.assets) });
    else if (r.eventName === "Withdraw") out.push({ timeSec: t, user: String(a.owner), delta: -big(a.assets) });
  }
  return out;
}

/** OrreryLPCredit events that change locked LP collateral. */
export const LP_COLLATERAL_EVENTS = ["LPLocked", "LPLiquidated", "LPUnlocked"] as const;

/**
 * LP NFT collateral value per owner in 6-decimal USD. Each position is valued at its lock block
 * (OrreryLPCredit.lpValueUsdWad, stored by the indexer as the LPLocked payload's usdValueE6);
 * a liquidation removes value pro rata to liquidityRemoved / liquidity, and LPUnlocked removes
 * the rest. Positions whose lock-time valuation is unavailable earn no LP points.
 */
export function lpCollateralChanges(rows: EventRow[]): BalanceChange[] {
  const out: BalanceChange[] = [];
  const locked = new Map<string, { owner: string; valueE6: bigint; liquidity: bigint }>();
  for (const r of rows) {
    const a = r.payload.args;
    const t = sec(r.blockTime);
    const tokenId = String(a.tokenId);
    if (r.eventName === "LPLocked") {
      if (r.payload.usdValueE6 == null) continue;
      const valueE6 = BigInt(r.payload.usdValueE6);
      locked.set(tokenId, { owner: String(a.owner), valueE6, liquidity: big(a.liquidity) });
      out.push({ timeSec: t, user: String(a.owner), delta: valueE6 });
    } else if (r.eventName === "LPLiquidated") {
      const pos = locked.get(tokenId);
      if (!pos) continue;
      const removed = big(a.liquidityRemoved);
      const cut = pos.liquidity === 0n || removed >= pos.liquidity ? pos.valueE6 : (pos.valueE6 * removed) / pos.liquidity;
      pos.valueE6 -= cut;
      pos.liquidity = removed >= pos.liquidity ? 0n : pos.liquidity - removed;
      out.push({ timeSec: t, user: pos.owner, delta: -cut });
    } else if (r.eventName === "LPUnlocked") {
      const pos = locked.get(tokenId);
      if (pos) {
        out.push({ timeSec: t, user: pos.owner, delta: -pos.valueE6 });
        locked.delete(tokenId);
      }
    }
  }
  return out;
}

/** Sums notional (px * sz) of fills that carried a builder fee, as 6-decimal USD. */
export function builderRoutedVolumeE6(fills: Array<{ px: string; sz: string; builderFee?: string | undefined }>): bigint {
  let total = new Prisma.Decimal(0);
  for (const f of fills) {
    if (!f.builderFee || !new Prisma.Decimal(f.builderFee).gt(0)) continue;
    total = total.plus(new Prisma.Decimal(f.px).times(new Prisma.Decimal(f.sz).abs()));
  }
  return BigInt(total.times(1_000_000).toDecimalPlaces(0, Prisma.Decimal.ROUND_DOWN).toFixed(0));
}

export interface GatherDeps {
  db: PrismaClient;
  contracts: ContractMap;
  hl: HyperliquidInfoClient | null;
  perpsTraders: string[];
}

/** Collects every user's epoch activity from indexed events and Hyperliquid fills. */
export async function gatherEpochActivity(deps: GatherDeps, start: Date, end: Date): Promise<Map<string, UserActivity>> {
  const { db, contracts } = deps;
  const activity = new Map<string, UserActivity>();
  const get = (u: string) => {
    const key = u.toLowerCase();
    let a = activity.get(key);
    if (!a) {
      a = emptyActivity();
      activity.set(key, a);
    }
    return a;
  };

  for (const r of await loadEvents(db, contracts.OrrerySwapRouter, ["OrrerySwap"], end, start)) {
    if (r.payload.usdValueE6) get(String(r.payload.args.trader)).swapVolE6 += BigInt(r.payload.usdValueE6);
  }
  for (const r of await loadEvents(db, contracts.OrreryOTC, ["OtcDealFilled"], end, start)) {
    if (r.payload.usdValueE6) get(String(r.payload.args.taker)).otcVolE6 += BigInt(r.payload.usdValueE6);
  }

  const startSec = sec(start);
  const endSec = sec(end);
  const credit = integrateBalances(
    creditDebtChanges(await loadEvents(db, contracts.OrreryCredit, [...CREDIT_DEBT_EVENTS], end)),
    startSec,
    endSec,
  );
  const earn = integrateBalances(vaultPrincipalChanges(await loadEvents(db, contracts.OrreryVault, ["Deposit", "Withdraw"], end)), startSec, endSec);
  const lp = integrateBalances(
    lpCollateralChanges(await loadEvents(db, contracts.OrreryLPCredit, [...LP_COLLATERAL_EVENTS], end)),
    startSec,
    endSec,
  );
  for (const [u, v] of credit) get(u).creditEarnUsdSecondsE6 += v;
  for (const [u, v] of earn) get(u).creditEarnUsdSecondsE6 += v;
  for (const [u, v] of lp) get(u).lpCreditUsdSecondsE6 += v;

  if (deps.hl) {
    for (const user of deps.perpsTraders) {
      let cursor = start.getTime();
      const endMs = end.getTime() - 1;
      const fills: Array<{ px: string; sz: string; builderFee?: string | undefined; time: number }> = [];
      // userFillsByTime returns at most 2000 fills per call: page forward by time.
      for (let page = 0; page < 50 && cursor <= endMs; page++) {
        const batch = await deps.hl.userFillsByTime(user, cursor, endMs);
        fills.push(...batch);
        if (batch.length < 2000) break;
        cursor = Math.max(...batch.map((f) => f.time)) + 1;
      }
      const vol = builderRoutedVolumeE6(fills);
      if (vol > 0n) get(user).perpsVolE6 += vol;
    }
  }
  return activity;
}
