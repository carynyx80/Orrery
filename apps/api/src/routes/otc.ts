import { tokenByAddress } from "@orrery/shared";
import { OtcStatus, Prisma, type OtcDeal, type OtcVestingPosition } from "@prisma/client";
import { z } from "zod";
import { ok } from "../lib/envelope.js";
import { notFound } from "../lib/errors.js";
import { zAddress, zLimit, zTokenParam, zUintString } from "../lib/validation.js";
import type { ZApp } from "./types.js";

const tokenMeta = (address: string) => {
  const t = tokenByAddress(address);
  return { address, symbol: t?.symbol ?? null, decimals: t?.decimals ?? null, verified: t !== undefined };
};

export function effectiveStatus(d: Pick<OtcDeal, "status" | "expiry">, now: Date): OtcStatus {
  return d.status === OtcStatus.OPEN && d.expiry.getTime() <= now.getTime() ? OtcStatus.EXPIRED : d.status;
}

/** §6.2 claimVested math: 0 before cliff, linear (floor) until endTime, total afterwards. */
export function vestedAmount(p: Pick<OtcVestingPosition, "totalRaw" | "cliffEnd" | "endTime">, now: Date): bigint {
  const total = BigInt(p.totalRaw.toFixed(0));
  const t = BigInt(Math.floor(now.getTime() / 1000));
  const cliff = BigInt(Math.floor(p.cliffEnd.getTime() / 1000));
  const end = BigInt(Math.floor(p.endTime.getTime() / 1000));
  if (t < cliff) return 0n;
  if (t >= end || end === cliff) return total;
  return (total * (t - cliff)) / (end - cliff);
}

export function serializeDeal(d: OtcDeal, now: Date) {
  const total = BigInt(d.totalSellRaw.toFixed(0));
  const remaining = BigInt(d.remainingSellRaw.toFixed(0));
  return {
    dealId: d.dealId.toFixed(0),
    maker: d.maker,
    allowedTaker: d.allowedTaker,
    isPrivate: d.allowedTaker !== null,
    sellToken: tokenMeta(d.sellToken),
    buyToken: tokenMeta(d.buyToken),
    totalSellRaw: total.toString(),
    remainingSellRaw: remaining.toString(),
    filledSellRaw: (total - remaining).toString(),
    minFillRaw: d.minFillRaw.toFixed(0),
    totalBuyRaw: d.totalBuyRaw.toFixed(0),
    cliffSeconds: d.cliffSeconds,
    vestingSeconds: d.vestingSeconds,
    isVested: d.cliffSeconds > 0 || d.vestingSeconds > 0,
    expiry: d.expiry.toISOString(),
    status: effectiveStatus(d, now),
    createdTxHash: d.createdTxHash,
    createdAt: d.createdAt.toISOString(),
  };
}

export function serializeVesting(p: OtcVestingPosition, now: Date) {
  const vested = vestedAmount(p, now);
  const claimed = BigInt(p.claimedRaw.toFixed(0));
  return {
    vestingId: p.vestingId.toFixed(0),
    dealId: p.dealId.toFixed(0),
    taker: p.taker,
    sellToken: tokenMeta(p.sellToken),
    totalRaw: p.totalRaw.toFixed(0),
    claimedRaw: claimed.toString(),
    vestedRaw: vested.toString(),
    claimableRaw: (vested > claimed ? vested - claimed : 0n).toString(),
    startTime: p.startTime.toISOString(),
    cliffEnd: p.cliffEnd.toISOString(),
    endTime: p.endTime.toISOString(),
  };
}

const booleanString = z.enum(["true", "false"]).transform((v) => v === "true");

const DealsQuery = z.object({
  status: z.enum(["open", "filled", "cancelled", "expired", "all"]).default("open"),
  vestedOnly: booleanString.default(false),
  token: zTokenParam.optional(),
  maker: zAddress.optional(),
  limit: zLimit(25, 100),
  cursor: zUintString.optional(),
});

export async function otcRoutes(app: ZApp): Promise<void> {
  app.get(
    "/otc/deals",
    {
      schema: {
        tags: ["otc"],
        summary: "Paginated public OTC deals (private allowedTaker deals are never listed)",
        querystring: DealsQuery,
      },
    },
    async (req) => {
      const { db, chain, now } = app.ctx;
      const q = req.query;
      const at = now();
      const where: Prisma.OtcDealWhereInput = { allowedTaker: null };
      const and: Prisma.OtcDealWhereInput[] = [];
      if (q.status === "open") and.push({ status: OtcStatus.OPEN, expiry: { gt: at } });
      else if (q.status === "expired") and.push({ OR: [{ status: OtcStatus.EXPIRED }, { status: OtcStatus.OPEN, expiry: { lte: at } }] });
      else if (q.status === "filled") and.push({ status: OtcStatus.FILLED });
      else if (q.status === "cancelled") and.push({ status: OtcStatus.CANCELLED });
      if (q.vestedOnly) and.push({ OR: [{ cliffSeconds: { gt: 0 } }, { vestingSeconds: { gt: 0 } }] });
      if (q.token) and.push({ OR: [{ sellToken: q.token }, { buyToken: q.token }] });
      if (q.maker) and.push({ maker: q.maker });
      if (q.cursor) and.push({ dealId: { lt: new Prisma.Decimal(q.cursor) } });
      if (and.length > 0) where.AND = and;

      const rows = await db.otcDeal.findMany({ where, orderBy: { dealId: "desc" }, take: q.limit + 1 });
      const page = rows.slice(0, q.limit);
      return ok({
        deployed: chain.contracts.OrreryOTC !== undefined,
        deals: page.map((d) => serializeDeal(d, at)),
        nextCursor: rows.length > q.limit ? page[page.length - 1]!.dealId.toFixed(0) : null,
      });
    },
  );

  app.get(
    "/otc/deals/:dealId",
    {
      schema: {
        tags: ["otc"],
        summary: "Full deal payload (including private invite-link deals) with vesting schedules",
        params: z.object({ dealId: zUintString }),
        querystring: z.object({ wallet: zAddress.optional() }),
      },
    },
    async (req) => {
      const { db, now } = app.ctx;
      const at = now();
      const deal = await db.otcDeal.findUnique({
        where: { dealId: new Prisma.Decimal(req.params.dealId) },
        include: { vestings: { orderBy: { vestingId: "asc" } } },
      });
      if (!deal) throw notFound(`OTC deal ${req.params.dealId} not found`);
      const wallet = req.query.wallet;
      const vestings = wallet ? deal.vestings.filter((v) => v.taker === wallet) : deal.vestings;
      const { vestings: _all, ...rest } = deal;
      return ok({
        deal: serializeDeal(rest, at),
        canFill: wallet ? deal.allowedTaker === null || deal.allowedTaker === wallet : null,
        vestings: vestings.map((v) => serializeVesting(v, at)),
      });
    },
  );
}
