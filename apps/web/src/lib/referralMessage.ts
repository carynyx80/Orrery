/**
 * Referral signing message, byte-identical to the API's verifier.
 *
 * SOURCE OF TRUTH: apps/api/src/auth/referralMessage.ts (buildReferralMessage / generateReferralNonce).
 * This is a verbatim copy because the web Docker build context does not include apps/api. Any change there must be
 * mirrored here; `node apps/web/scripts/check-referral-message.mjs` imports both files and fails if their output
 * differs for a fixed set of inputs (run in CI next to the build-hygiene check).
 *
 * Exact format (lines joined with "\n", no trailing newline):
 *   Orrery Referral
 *   Action: create | bind
 *   Code: <UPPER-CASED CODE>
 *   Address: <lowercase 0x address>
 *   Chain ID: 4663
 *   Nonce: <8-64 chars [A-Za-z0-9]>
 *   Issued At: <Date#toISOString()>
 * The server accepts it for 5 minutes, nonce single-use.
 */

export const REFERRAL_MESSAGE_HEADER = "Orrery Referral";
export const REFERRAL_CHAIN_ID = 4663;
export const REFERRAL_CODE_RE = /^[A-Z0-9]{3,16}$/;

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
