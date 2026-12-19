import { Prisma, type PrismaClient } from "@prisma/client";
import type { HyperliquidInfoClient, PortfolioResponse } from "./client.js";

export const TIMEFRAMES = ["7d", "30d", "all"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

/** Hyperliquid portfolio period used for each leaderboard timeframe (perps-only series). */
export const PORTFOLIO_PERIOD: Record<Timeframe, string> = { "7d": "perpWeek", "30d": "perpMonth", all: "perpAllTime" };
const TIMEFRAME_MS: Record<Timeframe, number | null> = { "7d": 7 * 86_400_000, "30d": 30 * 86_400_000, all: null };

const D = (v: string | number) => new Prisma.Decimal(v);

export interface PeriodStats {
  volumeUsd: Prisma.Decimal;
  pnlUsd: Prisma.Decimal;
  roiPct: Prisma.Decimal;
}

/** PnL over the window = last cumulative pnl point minus the first; ROI against starting account value. */
export function periodStats(portfolio: PortfolioResponse, period: string): PeriodStats | null {
  const entry = portfolio.find(([name]) => name === period)?.[1];
  if (!entry) return null;
  const pnlFirst = entry.pnlHistory[0]?.[1];
  const pnlLast = entry.pnlHistory[entry.pnlHistory.length - 1]?.[1];
  const pnl = pnlFirst !== undefined && pnlLast !== undefined ? D(pnlLast).minus(D(pnlFirst)) : D(0);
  const startValue = entry.accountValueHistory[0] ? D(entry.accountValueHistory[0][1]) : D(0);
  const roi = startValue.gt(0) ? pnl.div(startValue).times(100) : D(0);
  return {
    volumeUsd: D(entry.vlm).toDecimalPlaces(6, Prisma.Decimal.ROUND_DOWN),
    pnlUsd: pnl.toDecimalPlaces(6, Prisma.Decimal.ROUND_DOWN),
    roiPct: roi.toDecimalPlaces(6, Prisma.Decimal.ROUND_DOWN),
  };
}

/**
 * Opted-in traders are wallets that proved control with a SIWE signature to Orrery
 * (created a referral code or bound to one). PnL is never accepted from clients.
 */
export async function optedInTraders(db: PrismaClient): Promise<string[]> {
  const [codes, bindings] = await Promise.all([
    db.referralCode.findMany({ select: { ownerAddress: true } }),
    db.referralBinding.findMany({ select: { userAddress: true } }),
  ]);
  return [...new Set([...codes.map((c) => c.ownerAddress), ...bindings.map((b) => b.userAddress)])].sort();
}

async function pointsSince(db: PrismaClient, user: string, sinceMs: number | null): Promise<Prisma.Decimal> {
  const agg = await db.userEpochPoints.aggregate({
    _sum: { totalPts: true },
    where: { userAddress: user, ...(sinceMs !== null ? { epoch: { endTime: { gt: new Date(sinceMs) } } } : {}) },
  });
  return agg._sum.totalPts ?? D(0);
}

export interface LeaderboardSyncResult {
  traders: number;
  updated: number;
  failed: number;
  errors: string[];
}

export async function syncLeaderboard(
  db: PrismaClient,
  hl: HyperliquidInfoClient,
  now: Date = new Date(),
  concurrency = 4,
): Promise<LeaderboardSyncResult> {
  const traders = await optedInTraders(db);
  const result: LeaderboardSyncResult = { traders: traders.length, updated: 0, failed: 0, errors: [] };
  let next = 0;
  const worker = async () => {
    while (next < traders.length) {
      const user = traders[next++]!;
      try {
        const portfolio = await hl.portfolio(user);
        for (const tf of TIMEFRAMES) {
          const stats = periodStats(portfolio, PORTFOLIO_PERIOD[tf]);
          if (!stats) continue;
          const span = TIMEFRAME_MS[tf];
          const points = await pointsSince(db, user, span === null ? null : now.getTime() - span);
          const data = { volumeUsd: stats.volumeUsd, realizedPnlUsd: stats.pnlUsd, roiPct: stats.roiPct, points };
          await db.leaderboardEntry.upsert({
            where: { timeframe_userAddress: { timeframe: tf, userAddress: user } },
            create: { timeframe: tf, userAddress: user, ...data },
            update: data,
          });
        }
        result.updated += 1;
      } catch (err) {
        result.failed += 1;
        if (result.errors.length < 5) result.errors.push(`${user}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, traders.length)) }, worker));
  if (traders.length > 0 && result.updated === 0) {
    throw new Error(`Leaderboard sync failed for all ${traders.length} traders: ${result.errors[0] ?? "unknown error"}`);
  }
  return result;
}
