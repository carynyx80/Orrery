import { PrismaClient, type Prisma } from "@prisma/client";

export type Db = PrismaClient;
/** Either the root client or an interactive-transaction client. */
export type DbTx = Prisma.TransactionClient | PrismaClient;

export function createDb(databaseUrl?: string): PrismaClient {
  return new PrismaClient(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : undefined);
}
