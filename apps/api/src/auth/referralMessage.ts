/**
 * Deterministic EIP-191 messages for referral mutations. Dependency-free so the frontend can
 * import it (`@orrery/api/referral-message`) and build byte-identical messages to sign with
 * `personal_sign` / wagmi `signMessage`.
 *
 * Exact format (lines joined with "\n", no trailing newline):
 *
 *   Orrery Referral
 *   Action: create            <- "create" or "bind"
 *   Code: ORRY123             <- upper-cased, 3-16 chars [A-Z0-9]
 *   Address: 0xabc...         <- signer, lowercase 0x-hex
 *   Chain ID: 4663
 *   Nonce: 8f3k2j9d1m0q       <- 8-64 chars [A-Za-z0-9], single use
 *   Issued At: 2026-12-19T10:00:00.000Z   <- ISO-8601 UTC (Date#toISOString)
 *
 * The server accepts a message only if `Issued At` is within the last 5 minutes (and no more
 * than 60 seconds in the future), the nonce has not been used inside that window, every field
 * matches the request body, and the EIP-191 signature recovers to `Address`.
 */

export const REFERRAL_MESSAGE_HEADER = "Orrery Referral";
export const REFERRAL_CHAIN_ID = 4663;
export const REFERRAL_MAX_AGE_MS = 5 * 60_000;
export const REFERRAL_MAX_FUTURE_SKEW_MS = 60_000;
export const REFERRAL_CODE_RE = /^[A-Z0-9]{3,16}$/;
export const REFERRAL_NONCE_RE = /^[A-Za-z0-9]{8,64}$/;

export type ReferralAction = "create" | "bind";

export interface ReferralMessageFields {
  action: ReferralAction;
  code: string;
  address: string;
  nonce: string;
  issuedAt: string;
  chainId?: number;
}

export function normalizeReferralCode(code: string): string {
  return code.trim().toUpperCase();
}

export function buildReferralMessage(f: ReferralMessageFields): string {
  return [
    REFERRAL_MESSAGE_HEADER,
    `Action: ${f.action}`,
    `Code: ${normalizeReferralCode(f.code)}`,
    `Address: ${f.address.toLowerCase()}`,
    `Chain ID: ${f.chainId ?? REFERRAL_CHAIN_ID}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt}`,
  ].join("\n");
}

/** Generates a fresh alphanumeric nonce (browser or Node 22 `crypto.getRandomValues`). */
export function generateReferralNonce(length = 16): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
