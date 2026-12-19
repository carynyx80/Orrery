/**
 * Immutable hard-deny list (§2.3). Mirrored in OrreryAssetRegistry.isHardDenied().
 * Governance can never allow-list these addresses.
 */
export const HARD_DENIED: ReadonlyArray<{ address: `0x${string}`; identity: string; reason: string }> = [
  { address: "0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101", identity: "Fake 18-decimal WBTC", reason: "Impostor WBTC (real WBTC has 8 decimals)." },
  { address: "0xd3FCec4E6C6bF5D7369A912Dd52AB810F9b266d1", identity: "Empty gateway-derived cbBTC", reason: "Empty bridge artifact confusable with live cbBTC 0xCEC1…0Be4." },
  { address: "0x3bde42a1da8f1d95564f2c4a51a0cf73a725674c", identity: "Legacy \"USDT0\" candidate", reason: "Zero bytecode on chain 4663." },
  { address: "0x1c8a973a8788C4A57371BEd1611830a83FD580F4", identity: "Unverified stock look-alike", reason: "Not Robinhood-issued." },
  { address: "0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e", identity: "Unverified stock look-alike", reason: "Not Robinhood-issued." },
  { address: "0xC7C2a1DbA2d58354F4DE66869D607BEC64Cfdff7", identity: "Unverified stock look-alike", reason: "Not Robinhood-issued." },
];

const DENIED_SET = new Set(HARD_DENIED.map((d) => d.address.toLowerCase()));

export function isHardDenied(address: string): boolean {
  return DENIED_SET.has(address.toLowerCase());
}

export function hardDenyReason(address: string): string | undefined {
  const a = address.toLowerCase();
  return HARD_DENIED.find((d) => d.address.toLowerCase() === a)?.reason;
}
