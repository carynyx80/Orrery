import { z } from "zod";

export const HL_INFO_URL = "https://api.hyperliquid.xyz/info";

/** `{"type":"referral","user":...}` — builder rewards accrued to a builder address (USDC, decimal string). */
export const ReferralResponseSchema = z.looseObject({
  builderRewards: z.string().regex(/^-?\d+(\.\d+)?$/),
});
export type ReferralResponse = z.infer<typeof ReferralResponseSchema>;

const HistoryPoint = z.tuple([z.number(), z.string()]);
export const PortfolioPeriodSchema = z.looseObject({
  accountValueHistory: z.array(HistoryPoint),
  pnlHistory: z.array(HistoryPoint),
  vlm: z.string(),
});
/** `{"type":"portfolio","user":...}` — [period, data] pairs (day/week/month/allTime and perp* variants). */
export const PortfolioResponseSchema = z.array(z.tuple([z.string(), PortfolioPeriodSchema]));
export type PortfolioResponse = z.infer<typeof PortfolioResponseSchema>;

export const FillSchema = z.looseObject({
  coin: z.string(),
  px: z.string(),
  sz: z.string(),
  side: z.string(),
  time: z.number(),
  /** Present when the order carried a builder code; USDC charged to the builder. */
  builderFee: z.string().optional(),
});
export const FillsResponseSchema = z.array(FillSchema);
export type HlFill = z.infer<typeof FillSchema>;

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export class HyperliquidError extends Error {}

/** Thin, validated client for the Hyperliquid Info API (POST JSON). */
export class HyperliquidInfoClient {
  constructor(
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
    private readonly url: string = HL_INFO_URL,
    private readonly timeoutMs = 10_000,
  ) {}

  async post<T>(body: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new HyperliquidError(`Hyperliquid info ${String(body.type)} returned HTTP ${res.status}`);
      const json = await res.json();
      const parsed = schema.safeParse(json);
      if (!parsed.success) {
        throw new HyperliquidError(`Hyperliquid info ${String(body.type)} response failed validation: ${parsed.error.issues[0]?.message ?? "invalid"}`);
      }
      return parsed.data;
    } catch (err) {
      if (err instanceof HyperliquidError) throw err;
      throw new HyperliquidError(`Hyperliquid info ${String(body.type)} request failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  referral(user: string): Promise<ReferralResponse> {
    return this.post({ type: "referral", user }, ReferralResponseSchema);
  }

  portfolio(user: string): Promise<PortfolioResponse> {
    return this.post({ type: "portfolio", user }, PortfolioResponseSchema);
  }

  userFillsByTime(user: string, startTime: number, endTime: number): Promise<HlFill[]> {
    return this.post({ type: "userFillsByTime", user, startTime, endTime, aggregateByTime: false }, FillsResponseSchema);
  }
}

/** Parses a non-negative USDC decimal string into 6-decimal integer units (truncating extra precision). */
export function parseUsdE6(v: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(v.trim());
  if (!m) throw new HyperliquidError(`Invalid non-negative decimal "${v}"`);
  const frac = (m[2] ?? "").slice(0, 6).padEnd(6, "0");
  return BigInt(m[1]!) * 1_000_000n + BigInt(frac);
}
