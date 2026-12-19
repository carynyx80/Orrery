import { Prisma } from "@prisma/client";

/** Raw on-chain integer quantities always leave the API as base-10 strings. */
export function rawToString(v: Prisma.Decimal | bigint | number | string | null | undefined): string {
  if (v === null || v === undefined) return "0";
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new Error(`Unsafe integer for raw amount: ${v}`);
    return v.toString();
  }
  if (typeof v === "string") return v;
  return v.toFixed(0);
}

export function decToBigInt(v: Prisma.Decimal | string | bigint): bigint {
  if (typeof v === "bigint") return v;
  return BigInt(typeof v === "string" ? v : v.toFixed(0));
}

export function bigIntToDec(v: bigint): Prisma.Decimal {
  return new Prisma.Decimal(v.toString());
}

/** Fixed-scale decimal (points, USD) as a string with exactly `dp` decimals. */
export function decToFixed(v: Prisma.Decimal | null | undefined, dp: number): string {
  if (v === null || v === undefined) return (0).toFixed(dp);
  return v.toFixed(dp);
}

/** Format a non-negative integer scaled by 10^scale as a decimal string, e.g. (123456n, 6) -> "0.123456". */
export function formatScaled(value: bigint, scale: number): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const base = 10n ** BigInt(scale);
  const whole = abs / base;
  const frac = abs % base;
  const s = scale === 0 ? whole.toString() : `${whole.toString()}.${frac.toString().padStart(scale, "0")}`;
  return neg ? `-${s}` : s;
}

/** Recursively converts bigint to string and lowercases 0x-addresses for JSON storage. */
export function toJsonSafe(value: unknown): Prisma.InputJsonValue {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return /^0x[0-9a-fA-F]{40}$/.test(value) ? value.toLowerCase() : value;
  if (Array.isArray(value)) return value.map((v) => toJsonSafe(v));
  if (value !== null && typeof value === "object") {
    const out: Record<string, Prisma.InputJsonValue> = {};
    for (const [k, v] of Object.entries(value)) out[k] = toJsonSafe(v);
    return out;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
}
