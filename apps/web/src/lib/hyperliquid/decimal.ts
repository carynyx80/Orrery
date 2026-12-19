/**
 * Fixed-point decimal strings for Hyperliquid prices/sizes, backed by bigint (18-digit scale).
 * Hyperliquid wire format: prices <= 5 significant figures and <= (6 - szDecimals) decimals (integers always allowed);
 * sizes rounded to szDecimals; no trailing zeros.
 */
export const SCALE = 18;
const ONE = 10n ** BigInt(SCALE);

export function dec(s: string | number | null | undefined): bigint | null {
  if (s === null || s === undefined) return null;
  const str = typeof s === "number" ? (Number.isFinite(s) ? s.toFixed(SCALE) : "") : s.trim();
  const m = /^(-)?(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(str);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) return null;
  const neg = m[1] === "-";
  let whole = m[2] || "0";
  let frac = m[3] ?? "";
  const exp = m[4] ? parseInt(m[4], 10) : 0;
  if (exp > 0) {
    frac = frac.padEnd(exp, "0");
    whole += frac.slice(0, exp);
    frac = frac.slice(exp);
  } else if (exp < 0) {
    whole = whole.padStart(-exp + 1, "0");
    frac = whole.slice(whole.length + exp) + frac;
    whole = whole.slice(0, whole.length + exp);
  }
  const v = BigInt(whole || "0") * ONE + BigInt((frac.slice(0, SCALE) || "0").padEnd(SCALE, "0"));
  return neg ? -v : v;
}

export function mul(a: bigint, b: bigint): bigint {
  return (a * b) / ONE;
}
export function div(a: bigint, b: bigint): bigint {
  return b === 0n ? 0n : (a * ONE) / b;
}
export function fromInt(n: number | bigint): bigint {
  return BigInt(n) * ONE;
}
export function bpsOf(x: bigint, bps: number): bigint {
  return (x * BigInt(Math.round(bps * 1000))) / 10_000_000n;
}
export function abs(x: bigint): bigint {
  return x < 0n ? -x : x;
}

type Rounding = "down" | "up" | "nearest";

function roundTo(v: bigint, decimals: number, mode: Rounding): bigint {
  const unit = 10n ** BigInt(SCALE - Math.max(0, Math.min(SCALE, decimals)));
  const neg = v < 0n;
  const a = neg ? -v : v;
  let q = a / unit;
  const r = a % unit;
  if (r !== 0n && (mode === "up" || (mode === "nearest" && r * 2n >= unit))) q += 1n;
  const out = q * unit;
  return neg ? -out : out;
}

/** Renders without trailing zeros (Hyperliquid's canonical float-string form). */
export function toStr(v: bigint, maxDecimals = SCALE): string {
  const r = roundTo(v, maxDecimals, "nearest");
  const neg = r < 0n;
  const a = neg ? -r : r;
  const whole = a / ONE;
  const frac = (a % ONE).toString().padStart(SCALE, "0").slice(0, maxDecimals).replace(/0+$/, "");
  return `${neg && (whole > 0n || frac) ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/** Fixed number of decimals with thousands separators for display. */
export function fmt(v: bigint | null | undefined, decimals = 2): string {
  if (v === null || v === undefined) return "—";
  const r = roundTo(v, decimals, "nearest");
  const neg = r < 0n;
  const a = neg ? -r : r;
  const whole = (a / ONE).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (a % ONE).toString().padStart(SCALE, "0").slice(0, decimals);
  return `${neg ? "-" : ""}${whole}${decimals > 0 ? "." + frac : ""}`;
}

function intDigits(a: bigint): number {
  const w = a / ONE;
  return w === 0n ? 0 : w.toString().length;
}

/** Rounds a price to Hyperliquid's tick rules. */
export function roundPx(px: bigint, szDecimals: number, mode: Rounding = "nearest", isSpot = false): bigint {
  const maxDecimals = (isSpot ? 8 : 6) - szDecimals;
  const a = px < 0n ? -px : px;
  if (a === 0n) return 0n;
  const ints = intDigits(a);
  let sigDecimals: number;
  if (ints >= 5) sigDecimals = 0;
  else if (ints > 0) sigDecimals = 5 - ints;
  else {
    const fracStr = (a % ONE).toString().padStart(SCALE, "0");
    const leadingZeros = fracStr.length - fracStr.replace(/^0+/, "").length;
    sigDecimals = leadingZeros + 5;
  }
  return roundTo(px, Math.max(0, Math.min(maxDecimals, sigDecimals)), mode);
}

export function roundSz(sz: bigint, szDecimals: number): bigint {
  return roundTo(sz, szDecimals, "down");
}

export function pxDecimals(px: bigint, szDecimals: number): number {
  const s = toStr(roundPx(px, szDecimals));
  const i = s.indexOf(".");
  return i < 0 ? 0 : s.length - i - 1;
}
