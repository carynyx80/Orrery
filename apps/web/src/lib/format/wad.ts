/** bigint-only financial formatting. Never use floats for value math. */
export const WAD = 10n ** 18n;
export const RAY = 10n ** 27n;

function groupThousands(s: string): string {
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Formats a raw integer amount with up to `maxFrac` fractional digits (trailing zeros trimmed). */
export function formatUnitsFixed(raw: bigint, decimals: number, maxFrac = 2): string {
  const neg = raw < 0n;
  const v = neg ? 0n - raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const fracFull = (v % base).toString().padStart(decimals, "0");
  const frac = fracFull.slice(0, Math.max(0, maxFrac)).replace(/0+$/, "");
  return `${neg ? "-" : ""}${groupThousands(whole.toString())}${frac ? "." + frac : ""}`;
}

/** Always shows exactly `frac` decimals (e.g. "0.00"). */
export function formatFixed(raw: bigint, decimals: number, frac = 2): string {
  const s = formatUnitsFixed(raw, decimals, frac);
  const [w, f = ""] = s.split(".");
  return frac > 0 ? `${w}.${f.padEnd(frac, "0")}` : (w ?? "0");
}

export function formatUsdWad(wad: bigint, frac = 2): string {
  return `$${formatFixed(wad, 18, frac)}`;
}

export function formatBps(bps: number | bigint, frac = 2): string {
  return `${(Number(bps) / 100).toFixed(frac)}%`;
}

/** Parses a user-entered decimal string to raw units; returns null if invalid or too precise. */
export function parseUnitsSafe(value: string, decimals: number): bigint | null {
  const v = value.trim();
  if (v === "" || v === "." || !/^\d*\.?\d*$/.test(v)) return null;
  const [w = "0", f = ""] = v.split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, "0") || "0");
}
