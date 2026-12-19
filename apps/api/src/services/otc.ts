import { OtcStatus, type PrismaClient } from "@prisma/client";

/** Marks OPEN deals past expiry as EXPIRED (fills are impossible after expiry on-chain). */
export async function markExpiredDeals(db: PrismaClient, now: Date = new Date()): Promise<number> {
  const res = await db.otcDeal.updateMany({ where: { status: OtcStatus.OPEN, expiry: { lte: now } }, data: { status: OtcStatus.EXPIRED } });
  return res.count;
}
