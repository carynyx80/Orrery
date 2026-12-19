/**
 * Orrery company wallet on Robinhood Chain 4663, supplied by Carynyx.
 * Default role holder for: OwnerTimelock proposer/executor (SAFE_MULTISIG_ADDRESS),
 * PAUSE_GUARDIAN_ADDRESS, team vesting beneficiary, LP-locker fee recipient and
 * Hyperliquid builder address. Every role can be overridden via env at deploy time.
 * Verified 2026-12-19 via eth_getCode: EOA (no bytecode) on chain 4663.
 */
export const COMPANY_WALLET = "0x54d6a3c2ced47946cd7659c9adc28e6239370d16" as const;
