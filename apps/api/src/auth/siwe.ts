import { verifyMessage } from "viem";
import { unauthorized } from "../lib/errors.js";
import {
  REFERRAL_MAX_AGE_MS,
  REFERRAL_MAX_FUTURE_SKEW_MS,
  buildReferralMessage,
  type ReferralAction,
} from "./referralMessage.js";

/** Remembers nonces for the freshness window so a signed message cannot be replayed. */
export class NonceStore {
  private readonly used = new Map<string, number>();

  constructor(private readonly ttlMs = REFERRAL_MAX_AGE_MS + REFERRAL_MAX_FUTURE_SKEW_MS) {}

  /** Returns false if the nonce was already consumed within the window. */
  consume(key: string, nowMs: number): boolean {
    for (const [k, exp] of this.used) if (exp <= nowMs) this.used.delete(k);
    if (this.used.has(key)) return false;
    this.used.set(key, nowMs + this.ttlMs);
    return true;
  }
}

export interface SignedReferralRequest {
  action: ReferralAction;
  code: string;
  address: `0x${string}`;
  nonce: string;
  issuedAt: string;
  message: string;
  signature: `0x${string}`;
}

/**
 * Verifies an EIP-191 referral signature: the message must equal the canonical message for
 * the request fields, be fresh, carry an unused nonce, and recover to `address`.
 */
export async function verifyReferralRequest(req: SignedReferralRequest, nonces: NonceStore, now: Date = new Date()): Promise<void> {
  const expected = buildReferralMessage({
    action: req.action,
    code: req.code,
    address: req.address,
    nonce: req.nonce,
    issuedAt: req.issuedAt,
  });
  if (req.message !== expected) {
    throw unauthorized("MESSAGE_MISMATCH", "Signed message does not match the canonical referral message for this request");
  }
  const issued = Date.parse(req.issuedAt);
  if (!Number.isFinite(issued) || new Date(issued).toISOString() !== req.issuedAt) {
    throw unauthorized("INVALID_ISSUED_AT", "issuedAt must be an ISO-8601 UTC timestamp (Date#toISOString)");
  }
  const age = now.getTime() - issued;
  if (age > REFERRAL_MAX_AGE_MS) throw unauthorized("MESSAGE_EXPIRED", "Signed message is older than 5 minutes");
  if (age < -REFERRAL_MAX_FUTURE_SKEW_MS) throw unauthorized("MESSAGE_FROM_FUTURE", "issuedAt is in the future");

  let valid = false;
  try {
    valid = await verifyMessage({ address: req.address, message: req.message, signature: req.signature });
  } catch {
    valid = false;
  }
  if (!valid) throw unauthorized("INVALID_SIGNATURE", "Signature does not recover to the given address");

  if (!nonces.consume(`${req.address}:${req.nonce}`, now.getTime())) {
    throw unauthorized("NONCE_REUSED", "Nonce has already been used");
  }
}
