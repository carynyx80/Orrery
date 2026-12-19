import { DEPLOYMENTS, type OrreryContractName } from "@orrery/shared";

export type ContractMap = Partial<Record<OrreryContractName, `0x${string}`>>;

/**
 * Orrery contract addresses for a chain, lowercased. Addresses come exclusively from
 * packages/shared/deployments/<chainId>.json written by the Foundry deploy scripts.
 */
export function loadContractMap(chainId: number): ContractMap {
  const file = DEPLOYMENTS[chainId];
  const out: ContractMap = {};
  if (!file) return out;
  for (const [name, addr] of Object.entries(file.contracts)) {
    if (typeof addr === "string" && /^0x[0-9a-fA-F]{40}$/.test(addr)) {
      out[name as OrreryContractName] = addr.toLowerCase() as `0x${string}`;
    }
  }
  return out;
}
