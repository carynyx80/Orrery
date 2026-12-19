import { TOKENS, FEEDS, COLLATERAL_RISK, isHardDenied, hardDenyReason, type RbhToken } from "@orrery/shared";
import { isAddress } from "viem";

export type Addr = `0x${string}`;

export const STOCK_TOKENS = TOKENS.filter((t) => t.isStock);
export const feedFor = (symbol: string) => FEEDS.find((f) => f.asset === symbol);
export const riskFor = (symbol: string) => COLLATERAL_RISK.find((r) => r.symbol === symbol);

export type TokenLookup =
  | { kind: "verified"; token: RbhToken }
  | { kind: "denied"; address: Addr; reason: string }
  | { kind: "unknown"; address: Addr }
  | { kind: "invalid" };

/** Resolves user input (symbol or pasted address) against the verified list and the immutable hard-deny list. */
export function lookupToken(input: string): TokenLookup {
  const v = input.trim();
  if (isAddress(v, { strict: false })) {
    const a = v as Addr;
    if (isHardDenied(a)) return { kind: "denied", address: a, reason: hardDenyReason(a) ?? "Hard-denied address." };
    const t = TOKENS.find((x) => x.address.toLowerCase() === a.toLowerCase());
    return t ? { kind: "verified", token: t } : { kind: "unknown", address: a };
  }
  const t = TOKENS.find((x) => x.symbol.toLowerCase() === v.toLowerCase());
  return t ? { kind: "verified", token: t } : { kind: "invalid" };
}
