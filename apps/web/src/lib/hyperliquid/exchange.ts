/** Agent-signed L1 exchange actions: orders (with Orrery builder code), cancels, leverage updates. */
import type { LocalAccount } from "viem";
import { HL_BUILDER_ADDRESS, HL_BUILDER_FEE_BPS } from "@/config/env";
import { nextNonce, postExchange, signL1Action, HlExchangeError } from "./signing";
import { bpsOf, dec, roundPx, roundSz, toStr } from "./decimal";
import type { HlMarket } from "./info";

export type Tif = "Gtc" | "Ioc" | "Alo";
export type OrderKind = "market" | "limit" | "stopMarket" | "stopLimit";

export interface WireOrder {
  a: number;
  b: boolean;
  p: string;
  s: string;
  r: boolean;
  t: { limit: { tif: Tif | "FrontendMarket" } } | { trigger: { isMarket: boolean; triggerPx: string; tpsl: "tp" | "sl" } };
}

export interface TicketInput {
  market: HlMarket;
  isBuy: boolean;
  kind: OrderKind;
  size: string;
  limitPx?: string;
  triggerPx?: string;
  tif: Tif;
  reduceOnly: boolean;
  tp?: string;
  sl?: string;
  /** Reference price (mid / mark) for market-style orders. */
  refPx: string;
  slippageBps: number;
}

/** Builder attribution attached to every order: f is in tenths of a basis point (15 = 0.015%). */
export const ORRERY_BUILDER = { b: HL_BUILDER_ADDRESS.toLowerCase(), f: Math.round(HL_BUILDER_FEE_BPS * 10) }
/** maxFeeRate string for ApproveBuilderFee, e.g. 1.5 bps -> "0.015%". */
export const BUILDER_MAX_FEE_RATE = `${HL_BUILDER_FEE_BPS / 100}%`;

function slipPx(px: bigint, isBuy: boolean, slippageBps: number, szDecimals: number): string {
  const adj = isBuy ? px + bpsOf(px, slippageBps) : px - bpsOf(px, slippageBps);
  return toStr(roundPx(adj, szDecimals, isBuy ? "up" : "down"));
}

export function buildOrders(t: TicketInput): { orders: WireOrder[]; grouping: "na" | "normalTpsl" } {
  const { market: m, isBuy } = t;
  const sz = dec(t.size);
  if (sz === null || sz <= 0n) throw new HlExchangeError("Enter a valid size.");
  const size = toStr(roundSz(sz, m.szDecimals));
  if (dec(size) === 0n) throw new HlExchangeError(`Size is below the ${m.coin} lot size (${m.szDecimals} decimals).`);
  const ref = dec(t.refPx);
  if (ref === null || ref <= 0n) throw new HlExchangeError("No live reference price.");

  let main: WireOrder;
  if (t.kind === "market") {
    main = { a: m.assetId, b: isBuy, p: slipPx(ref, isBuy, t.slippageBps, m.szDecimals), s: size, r: t.reduceOnly, t: { limit: { tif: "Ioc" } } };
  } else if (t.kind === "limit") {
    const px = dec(t.limitPx);
    if (px === null || px <= 0n) throw new HlExchangeError("Enter a valid limit price.");
    main = { a: m.assetId, b: isBuy, p: toStr(roundPx(px, m.szDecimals)), s: size, r: t.reduceOnly, t: { limit: { tif: t.tif } } };
  } else {
    const trig = dec(t.triggerPx);
    if (trig === null || trig <= 0n) throw new HlExchangeError("Enter a valid trigger price.");
    const trigStr = toStr(roundPx(trig, m.szDecimals));
    const isMarket = t.kind === "stopMarket";
    let p: string;
    if (isMarket) p = slipPx(trig, isBuy, t.slippageBps, m.szDecimals);
    else {
      const lp = dec(t.limitPx);
      if (lp === null || lp <= 0n) throw new HlExchangeError("Enter a valid limit price.");
      p = toStr(roundPx(lp, m.szDecimals));
    }
    main = { a: m.assetId, b: isBuy, p, s: size, r: t.reduceOnly, t: { trigger: { isMarket, triggerPx: trigStr, tpsl: "sl" } } };
  }

  const orders: WireOrder[] = [main];
  const exits: Array<["tp" | "sl", string | undefined]> = [
    ["tp", t.tp],
    ["sl", t.sl],
  ];
  for (const [tpsl, val] of exits) {
    if (!val) continue;
    const px = dec(val);
    if (px === null || px <= 0n) throw new HlExchangeError(`Enter a valid ${tpsl.toUpperCase()} price.`);
    const trig = toStr(roundPx(px, m.szDecimals));
    orders.push({
      a: m.assetId,
      b: !isBuy,
      p: slipPx(px, !isBuy, t.slippageBps, m.szDecimals),
      s: size,
      r: true,
      t: { trigger: { isMarket: true, triggerPx: trig, tpsl } },
    });
  }
  return { orders, grouping: orders.length > 1 ? "normalTpsl" : "na" };
}

export type OrderStatus = { resting: { oid: number } } | { filled: { totalSz: string; avgPx: string; oid: number } } | { error: string } | string;

export async function placeOrders(agent: LocalAccount, orders: WireOrder[], grouping: "na" | "normalTpsl"): Promise<OrderStatus[]> {
  // Key order matters for the msgpack action hash: type, orders, grouping, builder.
  const action = {
    type: "order",
    orders: orders.map((o) => ({ a: o.a, b: o.b, p: o.p, s: o.s, r: o.r, t: o.t })),
    grouping,
    builder: { b: ORRERY_BUILDER.b, f: ORRERY_BUILDER.f },
  };
  const nonce = nextNonce();
  const signature = await signL1Action(agent, action, nonce);
  const res = await postExchange<{ statuses: OrderStatus[] }>({ action, nonce, signature });
  const statuses = res.response.data?.statuses ?? [];
  const err = statuses.find((s): s is { error: string } => typeof s === "object" && "error" in s);
  if (err) throw new HlExchangeError(err.error);
  return statuses;
}

export async function cancelOrder(agent: LocalAccount, asset: number, oid: number): Promise<void> {
  const action = { type: "cancel", cancels: [{ a: asset, o: oid }] };
  const nonce = nextNonce();
  const signature = await signL1Action(agent, action, nonce);
  const res = await postExchange<{ statuses: Array<string | { error: string }> }>({ action, nonce, signature });
  const err = res.response.data?.statuses.find((s): s is { error: string } => typeof s === "object" && "error" in s);
  if (err) throw new HlExchangeError(err.error);
}

export async function updateLeverage(agent: LocalAccount, asset: number, isCross: boolean, leverage: number): Promise<void> {
  const action = { type: "updateLeverage", asset, isCross, leverage };
  const nonce = nextNonce();
  const signature = await signL1Action(agent, action, nonce);
  await postExchange({ action, nonce, signature });
}
