import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { TIMEFRAMES } from "../hyperliquid/leaderboard.js";
import { ok } from "../lib/envelope.js";
import { zLimit } from "../lib/validation.js";
import type { ZApp } from "./types.js";

const ORDER: Record<"pnl" | "volume" | "points", Prisma.LeaderboardEntryOrderByWithRelationInput> = {
  pnl: { realizedPnlUsd: "desc" },
  volume: { volumeUsd: "desc" },
  points: { points: "desc" },
};

export async function leaderboardRoutes(app: ZApp): Promise<void> {
  app.get(
    "/leaderboard",
    {
      schema: {
        tags: ["leaderboard"],
        summary: "Verifiable leaderboard from Hyperliquid portfolio data of opted-in traders",
        querystring: z.object({
          timeframe: z.enum(TIMEFRAMES).default("7d"),
          sortBy: z.enum(["pnl", "volume", "points"]).default("pnl"),
          limit: zLimit(50, 100),
          offset: z.coerce.number().int().min(0).max(100_000).default(0),
        }),
      },
    },
    async (req) => {
      const { db } = app.ctx;
      const { timeframe, sortBy, limit, offset } = req.query;
      const [total, rows] = await Promise.all([
        db.leaderboardEntry.count({ where: { timeframe } }),
        db.leaderboardEntry.findMany({
          where: { timeframe },
          orderBy: [ORDER[sortBy], { userAddress: "asc" }],
          skip: offset,
          take: limit,
        }),
      ]);
      return ok({
        timeframe,
        sortBy,
        total,
        offset,
        entries: rows.map((r, i) => ({
          rank: offset + i + 1,
          userAddress: r.userAddress,
          volumeUsd: r.volumeUsd.toFixed(6),
          pnlUsd: r.realizedPnlUsd.toFixed(6),
          roiPct: r.roiPct.toFixed(6),
          points: r.points.toFixed(6),
          updatedAt: r.updatedAt.toISOString(),
        })),
        nextOffset: offset + rows.length < total ? offset + rows.length : null,
      });
    },
  );
}
