/**
 * Client-side referral capture. `?ref=CODE` on any page stores CODE (first touch wins: an existing stored code is
 * never overwritten). The stored code is only a suggestion: binding requires the wallet's explicit EIP-191 signature
 * and referrals never gate access.
 */
import { REFERRAL_CODE_RE, normalizeReferralCode } from "./referralMessage";

export const REF_CODE_KEY = "orrery_ref_code";
/** On-chain referrer address read by the swap router and OTC flows (SwapPanel, DealDetail). */
export const REFERRER_ADDRESS_KEY = "orrery_referrer";
/** Session-scoped "not now" for the apply prompt. */
export const REF_DISMISSED_KEY = "orrery_ref_dismissed";

export function parseRefParam(search: string): string | null {
  const raw = new URLSearchParams(search).get("ref");
  if (!raw) return null;
  const code = normalizeReferralCode(raw);
  return REFERRAL_CODE_RE.test(code) ? code : null;
}

export function getStoredRefCode(): string | null {
  try {
    const v = localStorage.getItem(REF_CODE_KEY);
    return v && REFERRAL_CODE_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Stores `code` unless a valid code is already stored. Returns the code now stored (if any). */
export function captureRefCode(code: string): string | null {
  const existing = getStoredRefCode();
  if (existing) return existing;
  try {
    localStorage.setItem(REF_CODE_KEY, code);
    return code;
  } catch {
    return null;
  }
}

export function clearStoredRefCode(): void {
  try {
    localStorage.removeItem(REF_CODE_KEY);
    sessionStorage.removeItem(REF_DISMISSED_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function storeReferrerAddress(address: string): void {
  try {
    localStorage.setItem(REFERRER_ADDRESS_KEY, address);
  } catch {
    /* storage unavailable */
  }
}
