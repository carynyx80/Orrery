import { PrismaClient } from "@prisma/client";

export const HAS_DB = Boolean(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL);

export function testDb(): PrismaClient {
  return new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL! } } });
}

export async function resetDb(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `TRUNCATE "OtcVestingPosition", "OtcDeal", "ProtocolEvent", "IndexerCursor", "RevenueEvent", "BurnExecution",
      "ReferralBinding", "ReferralCode", "UserEpochPoints", "PointsEpoch", "LeaderboardEntry" CASCADE`,
  );
}

export const silentLog = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
