import { deployedAddress, type OrreryContractName } from "@orrery/shared";
import { ACTIVE_CHAIN_ID } from "@/config/chains";

/** Deployed Orrery contract address from packages/shared/deployments, or undefined before deployment. */
export function orreryAddress(name: OrreryContractName): `0x${string}` | undefined {
  return deployedAddress(ACTIVE_CHAIN_ID, name);
}
