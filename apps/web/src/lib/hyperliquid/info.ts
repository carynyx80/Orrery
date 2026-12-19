/** Hyperliquid public Info API (https://api.hyperliquid.xyz/info). */
export const HL_API_URL = process.env.NEXT_PUBLIC_HL_API_URL || "https://api.hyperliquid.xyz";
export const HL_WS_URL = process.env.NEXT_PUBLIC_HL_WS_URL || "wss://api.hyperliquid.xyz/ws";
export const HL_IS_TESTNET = HL_API_URL.includes("testnet");

export class HlNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HlNetworkError";
  }
}

export async function hlPost<T>(path: "/info" | "/exchange", body: unknown, timeoutMs = 10_000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${HL_API_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    if (!res.ok) throw new HlNetworkError(`Hyperliquid ${path} responded ${res.status}`);
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof HlNetworkError) throw e;
    if (e instanceof DOMException && e.name === "AbortError") throw new HlNetworkError("Hyperliquid API timed out");
    throw new HlNetworkError("Hyperliquid API unreachable");
  } finally {
    clearTimeout(timer);
  }
}

export const info = <T>(body: Record<string, unknown>) => hlPost<T>("/info", body);

export interface HlUniverseAsset {
  name: string;
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated?: boolean;
  isDelisted?: boolean;
  marginMode?: string;
}
export interface HlMeta {
  universe: HlUniverseAsset[];
}
export interface HlAssetCtx {
  funding: string;
  openInterest: string;
  prevDayPx: string;
  dayNtlVlm: string;
  premium: string | null;
  oraclePx: string;
  markPx: string;
  midPx: string | null;
  impactPxs: string[] | null;
}
export interface HlPerpDex {
  name: string;
  full_name?: string;
  deployer?: string;
}

/** A tradable perp market across the default dex and HIP-3 builder-deployed dexes. */
export interface HlMarket {
  coin: string;
  /** Underlying ticker without any HIP-3 dex prefix. */
  base: string;
  dex: string;
  assetId: number;
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated: boolean;
  ctx: HlAssetCtx;
}

export interface HlCandle {
  t: number;
  T: number;
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
  n: number;
}

export interface HlPosition {
  coin: string;
  szi: string;
  entryPx: string | null;
  positionValue: string;
  unrealizedPnl: string;
  returnOnEquity: string;
  liquidationPx: string | null;
  leverage: { type: "cross" | "isolated"; value: number; rawUsd?: string };
  marginUsed: string;
  maxLeverage: number;
}
export interface HlClearinghouseState {
  marginSummary: { accountValue: string; totalNtlPos: string; totalRawUsd: string; totalMarginUsed: string };
  crossMarginSummary: { accountValue: string; totalNtlPos: string; totalRawUsd: string; totalMarginUsed: string };
  crossMaintenanceMarginUsed: string;
  withdrawable: string;
  assetPositions: Array<{ type: string; position: HlPosition }>;
  time: number;
}
export interface HlOpenOrder {
  coin: string;
  side: "A" | "B";
  limitPx: string;
  sz: string;
  oid: number;
  timestamp: number;
  origSz: string;
  orderType?: string;
  triggerPx?: string;
  isTrigger?: boolean;
  reduceOnly?: boolean;
  tif?: string | null;
}
export interface HlFill {
  coin: string;
  px: string;
  sz: string;
  side: "A" | "B";
  time: number;
  dir: string;
  closedPnl: string;
  fee: string;
  oid: number;
  hash: string;
  builderFee?: string;
}
export interface HlUserFees {
  userCrossRate: string;
  userAddRate: string;
}
export interface HlExtraAgent {
  name: string;
  address: string;
  validUntil: number;
}

export async function fetchPerpDexs(): Promise<Array<HlPerpDex | null>> {
  return info<Array<HlPerpDex | null>>({ type: "perpDexs" });
}

export async function fetchMetaAndCtxs(dex?: string): Promise<[HlMeta, HlAssetCtx[]]> {
  return info<[HlMeta, HlAssetCtx[]]>(dex ? { type: "metaAndAssetCtxs", dex } : { type: "metaAndAssetCtxs" });
}

/**
 * Loads every live perp market: the default dex plus each HIP-3 dex listed by `perpDexs`.
 * Asset ids follow Hyperliquid's scheme: default dex = universe index; HIP-3 = 100000 + dexIndex * 10000 + index.
 */
export async function fetchAllMarkets(): Promise<{ markets: HlMarket[]; hip3Error: string | null }> {
  const [meta, ctxs] = await fetchMetaAndCtxs();
  const markets: HlMarket[] = [];
  meta.universe.forEach((u, i) => {
    const ctx = ctxs[i];
    if (!ctx || u.isDelisted) return;
    markets.push({ coin: u.name, base: u.name, dex: "", assetId: i, szDecimals: u.szDecimals, maxLeverage: u.maxLeverage, onlyIsolated: !!u.onlyIsolated, ctx });
  });
  let hip3Error: string | null = null;
  try {
    const dexs = await fetchPerpDexs();
    const results = await Promise.allSettled(
      dexs.map(async (d, dexIndex) => {
        if (!d || dexIndex === 0) return [] as HlMarket[];
        const [m, c] = await fetchMetaAndCtxs(d.name);
        const out: HlMarket[] = [];
        m.universe.forEach((u, i) => {
          const ctx = c[i];
          if (!ctx || u.isDelisted) return;
          const coin = u.name.includes(":") ? u.name : `${d.name}:${u.name}`;
          out.push({
            coin,
            base: coin.split(":")[1] ?? coin,
            dex: d.name,
            assetId: 100_000 + dexIndex * 10_000 + i,
            szDecimals: u.szDecimals,
            maxLeverage: u.maxLeverage,
            onlyIsolated: !!u.onlyIsolated || u.marginMode === "strictIsolated" || u.marginMode === "noCross",
            ctx,
          });
        });
        return out;
      }),
    );
    for (const r of results) if (r.status === "fulfilled") markets.push(...r.value);
    if (results.some((r) => r.status === "rejected")) hip3Error = "Some HIP-3 equity perp dexes failed to load.";
  } catch {
    hip3Error = "HIP-3 equity perp dexes unavailable.";
  }
  return { markets, hip3Error };
}

export const CANDLE_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type CandleInterval = (typeof CANDLE_INTERVALS)[number];
export const INTERVAL_MS: Record<CandleInterval, number> = { "1m": 60e3, "5m": 300e3, "15m": 900e3, "1h": 3600e3, "4h": 14400e3, "1d": 86400e3 };

export async function fetchCandles(coin: string, interval: CandleInterval, bars = 500): Promise<HlCandle[]> {
  const endTime = Date.now();
  const startTime = endTime - INTERVAL_MS[interval] * bars;
  return info<HlCandle[]>({ type: "candleSnapshot", req: { coin, interval, startTime, endTime } });
}

export function dexOfCoin(coin: string): string {
  return coin.includes(":") ? (coin.split(":")[0] ?? "") : "";
}

export const fetchClearinghouse = (user: string, dex = "") => info<HlClearinghouseState>(dex ? { type: "clearinghouseState", user, dex } : { type: "clearinghouseState", user });
export const fetchOpenOrders = (user: string, dex = "") => info<HlOpenOrder[]>(dex ? { type: "frontendOpenOrders", user, dex } : { type: "frontendOpenOrders", user });
export const fetchUserFills = (user: string) => info<HlFill[]>({ type: "userFills", user, aggregateByTime: true });
export const fetchUserFees = (user: string) => info<HlUserFees>({ type: "userFees", user });
export const fetchMaxBuilderFee = (user: string, builder: string) => info<number>({ type: "maxBuilderFee", user, builder });
export const fetchExtraAgents = (user: string) => info<HlExtraAgent[]>({ type: "extraAgents", user });

/** Hyperliquid funding is paid hourly; annualized APR % = hourly rate * 24 * 365 * 100 (display only). */
export function fundingAprPct(hourly: string): number {
  return Number(hourly) * 24 * 365 * 100;
}
